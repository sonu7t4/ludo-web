import { randomInt } from 'node:crypto';
import {
  AI_NAMES,
  COLORS,
  EMOTE_IDS,
  TEAM_OF,
  applyMove,
  applyRoll,
  chooseAIMove,
  countPlayerHome,
  countTeamHome,
  createGame,
  DEFAULT_RULE_MODE,
  normalizeRules,
  normalizeRuleMode,
  type Color,
  type EmoteEvent,
  type FinishedMatchRecord,
  type GameState,
  type ProfileIdentity,
  type QueueUpdate,
  type RoomMode,
  type RoomSnapshot,
  type RoomStatus,
  type RuleMode,
  type RuleSet,
  type SeatView,
} from '@ludo/shared';
import type { GameStore } from './store';

export const QUEUE_NEEDED = 4;
export const SEAT_COLORS: readonly Color[] = COLORS;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_AVATARS: Record<Color, string> = { red: '🦁', green: '🐵', yellow: '🐨', blue: '🦉' };
const TURN_ORDER_COLORS: readonly Color[] = ['red', 'green', 'yellow', 'blue'];
const EMOTE_COOLDOWN_MS = 450;

/** Error with a stable machine-readable code that is safe to return to clients. */
export class RoomError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'RoomError';
    this.code = code;
  }
}

export interface RoomSeat {
  color: Color;
  profileId: string;
  name: string;
  avatar: string;
  connected: boolean;
  aiControlled: boolean;
  disconnectedAt: number | null;
  isBot: boolean;
  /** True when the player explicitly used "Leave" mid-match: no auto-restore, only an explicit rejoin code reclaims it. */
  detached: boolean;
  captures: number;
  /** Set while the seat is in its reconnect grace window. */
  graceUntil: number | null;
  graceTimer: NodeJS.Timeout | null;
}

export interface Room {
  code: string;
  mode: RoomMode;
  ruleMode: RuleMode;
  status: RoomStatus;
  hostId: string;
  seats: Array<RoomSeat | null>;
  rules: RuleSet;
  turnSeconds: number;
  state: GameState | null;
  turnDeadline: number | null;
  pausedRemainingMs: number | null;
  pausedBy: Set<Color>;
  rematchVotes: Set<string>;
  createdAt: number;
  finishedAt: number | null;
  lastActivityAt: number;
  allAwaySince: number | null;
  turnTimer: NodeJS.Timeout | null;
  aiTimer: NodeJS.Timeout | null;
  pauseTicker: NodeJS.Timeout | null;
}

export interface RoomTransport {
  emitToProfile(profileId: string, event: string, payload: unknown): void;
  broadcastQueue(update: QueueUpdate): void;
}

export interface RoomManagerOptions {
  /** Seconds per turn (may be fractional in tests). Default 30. */
  turnSeconds?: number;
  /** Seconds a disconnected player has to reconnect before AI takes over. Default 30. */
  graceSeconds?: number;
  /** Delay before an AI-controlled seat rolls or moves. Default 900 ms. */
  aiDelayMs?: number;
  waitingTtlMs?: number;
  finishedTtlMs?: number;
  abandonedTtlMs?: number;
  cleanupIntervalMs?: number;
  randomDie?: () => number;
  log?: (message: string) => void;
}

export interface SeatMembership {
  room: Room;
  seat: RoomSeat;
  index: number;
}

function emptySeats(): Array<RoomSeat | null> {
  return [null, null, null, null];
}

/**
 * Authoritative room + matchmaking state machine.
 *
 * Transport agnostic: socket handlers call the public action methods and the manager
 * pushes room updates through the injected `RoomTransport`. All timers (turn auto-play,
 * AI turns, reconnect grace, pause countdowns, cleanup) live here.
 */
export class RoomManager {
  private readonly store: GameStore;
  private readonly turnSeconds: number;
  private readonly turnMs: number;
  private readonly graceMs: number;
  private readonly aiDelayMs: number;
  private readonly waitingTtlMs: number;
  private readonly finishedTtlMs: number;
  private readonly abandonedTtlMs: number;
  private readonly randomDie: () => number;
  private readonly log: (message: string) => void;

  private readonly rooms = new Map<string, Room>();
  private queue: ProfileIdentity[] = [];
  private readonly lastEmoteAt = new Map<string, number>();
  private transport: RoomTransport = {
    emitToProfile: () => undefined,
    broadcastQueue: () => undefined,
  };
  private cleanupTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(store: GameStore, options: RoomManagerOptions = {}) {
    this.store = store;
    this.turnSeconds = Math.max(0.05, options.turnSeconds ?? 30);
    this.turnMs = Math.round(this.turnSeconds * 1000);
    this.graceMs = Math.max(50, Math.round((options.graceSeconds ?? 30) * 1000));
    this.aiDelayMs = Math.max(10, options.aiDelayMs ?? 900);
    this.waitingTtlMs = options.waitingTtlMs ?? 30 * 60_000;
    this.finishedTtlMs = options.finishedTtlMs ?? 10 * 60_000;
    this.abandonedTtlMs = options.abandonedTtlMs ?? 3 * 60_000;
    this.randomDie = options.randomDie ?? (() => 1 + Math.floor(Math.random() * 6));
    this.log = options.log ?? (() => undefined);

    const cleanupIntervalMs = options.cleanupIntervalMs ?? 60_000;
    if (cleanupIntervalMs > 0) {
      this.cleanupTimer = setInterval(() => this.cleanup(), cleanupIntervalMs);
      this.cleanupTimer.unref?.();
    }
  }

  setTransport(transport: RoomTransport): void {
    this.transport = transport;
  }

  /* ------------------------------------------------------------------ */
  /* Introspection                                                       */
  /* ------------------------------------------------------------------ */

  queueSnapshot(): QueueUpdate {
    return { count: this.queue.length, needed: QUEUE_NEEDED };
  }

  roomCount(): number {
    return this.rooms.size;
  }

  getRoom(code: string): Room | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  getRoomSnapshot(code: string): RoomSnapshot | null {
    const room = this.rooms.get(code.toUpperCase());
    return room ? this.toSnapshot(room) : null;
  }

  /* ------------------------------------------------------------------ */
  /* Queue (online 2v2 matchmaking)                                      */
  /* ------------------------------------------------------------------ */

  joinQueue(profile: ProfileIdentity): { started: boolean; code: string | null } {
    this.assertNotBlockedByActiveRoom(profile.id);
    this.leaveWaitingRooms(profile.id);
    this.detachReservedSeats(profile.id);

    if (this.queue.some((entry) => entry.id === profile.id)) {
      return { started: false, code: null };
    }

    this.queue.push({ ...profile });
    if (this.queue.length < QUEUE_NEEDED) {
      this.broadcastQueue();
      return { started: false, code: null };
    }

    const players = this.queue.splice(0, QUEUE_NEEDED);
    const code = this.makeRoomCode();
    const room: Room = {
      code,
      mode: 'online',
      ruleMode: DEFAULT_RULE_MODE,
      status: 'waiting',
      hostId: players[0].id,
      seats: SEAT_COLORS.map((color, index) => this.makeHumanSeat(color, players[index])),
      rules: normalizeRules(undefined),
      turnSeconds: this.turnSeconds,
      state: null,
      turnDeadline: null,
      pausedRemainingMs: null,
      pausedBy: new Set(),
      rematchVotes: new Set(),
      createdAt: Date.now(),
      finishedAt: null,
      lastActivityAt: Date.now(),
      allAwaySince: null,
      turnTimer: null,
      aiTimer: null,
      pauseTicker: null,
    };
    this.rooms.set(code, room);
    this.beginGame(room);
    this.broadcastQueue();
    this.emitRoomUpdate(room);
    return { started: true, code };
  }

  leaveQueue(profileId: string): void {
    const before = this.queue.length;
    this.queue = this.queue.filter((entry) => entry.id !== profileId);
    if (this.queue.length !== before) this.broadcastQueue();
  }

  private broadcastQueue(): void {
    this.transport.broadcastQueue(this.queueSnapshot());
  }

  /* ------------------------------------------------------------------ */
  /* Private rooms                                                       */
  /* ------------------------------------------------------------------ */

  createRoom(
    profile: ProfileIdentity,
    rulesInput?: Partial<RuleSet> | null,
    ruleModeInput?: RuleMode | string | null,
  ): RoomSnapshot {
    this.assertNotBlockedByActiveRoom(profile.id);
    this.leaveWaitingRooms(profile.id);
    this.detachReservedSeats(profile.id);
    this.leaveQueue(profile.id);
    this.lastEmoteAt.delete(profile.id);

    const code = this.makeRoomCode();
    const rules = normalizeRules(rulesInput);
    const ruleMode = normalizeRuleMode(ruleModeInput);
    const now = Date.now();
    const hostSeat = this.makeHumanSeat('red', profile);
    const room: Room = {
      code,
      mode: 'private',
      ruleMode,
      status: 'waiting',
      hostId: profile.id,
      seats: [hostSeat, null, null, null],
      rules,
      turnSeconds: this.turnSeconds,
      state: null,
      turnDeadline: null,
      pausedRemainingMs: null,
      pausedBy: new Set(),
      rematchVotes: new Set(),
      createdAt: now,
      finishedAt: null,
      lastActivityAt: now,
      allAwaySince: null,
      turnTimer: null,
      aiTimer: null,
      pauseTicker: null,
    };
    this.rooms.set(code, room);
    return this.toSnapshot(room);
  }

  joinRoom(profile: ProfileIdentity, rawCode: string): RoomSnapshot {
    const code = String(rawCode ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      throw new RoomError('INVALID_CODE', 'Enter a valid 6-character room code.');
    }
    const room = this.rooms.get(code);
    if (!room) {
      throw new RoomError('ROOM_NOT_FOUND', 'No room found with that code. Check the code and try again.');
    }

    const existingSeat = room.seats.find((seat) => seat && !seat.isBot && seat.profileId === profile.id) ?? null;
    if (existingSeat) {
      this.leaveQueue(profile.id);
      this.leaveWaitingRooms(profile.id, room.code);
      this.detachReservedSeats(profile.id, room.code);
      this.reclaimSeat(room, existingSeat, true);
      room.lastActivityAt = Date.now();
      if (room.status === 'finished') {
        if (!this.maybeStartRematch(room)) this.emitRoomUpdate(room, profile.id);
      } else {
        this.emitRoomUpdate(room, profile.id);
      }
      return this.toSnapshot(room);
    }

    if (room.status === 'finished') {
      throw new RoomError('ROOM_FINISHED', "That room's match has already finished.");
    }
    if (room.status === 'playing') {
      throw new RoomError('ROOM_IN_PROGRESS', 'That match is already in progress.');
    }
    if (room.seats.every((seat) => seat !== null)) {
      throw new RoomError('ROOM_FULL', 'That room is already full.');
    }

    this.assertNotBlockedByActiveRoom(profile.id, room.code);
    this.leaveWaitingRooms(profile.id, room.code);
    this.detachReservedSeats(profile.id, room.code);
    this.leaveQueue(profile.id);

    const openIndex = room.seats.findIndex((seat) => seat === null);
    room.seats[openIndex] = this.makeHumanSeat(SEAT_COLORS[openIndex], profile);
    room.lastActivityAt = Date.now();
    this.emitRoomUpdate(room, profile.id);
    return this.toSnapshot(room);
  }

  startRoom(profileId: string): RoomSnapshot {
    const membership = this.findSeat(profileId);
    if (!membership) throw new RoomError('NOT_IN_ROOM', 'You are not in a room.');
    const { room, seat } = membership;
    if (room.status === 'playing' || room.status === 'finished') {
      throw new RoomError('ALREADY_STARTED', 'The match has already started.');
    }
    if (room.hostId !== seat.profileId) {
      throw new RoomError('NOT_HOST', 'Only the room host can start the match.');
    }
    if (room.seats.some((s) => s === null)) {
      throw new RoomError('NOT_ENOUGH_PLAYERS', 'All four seats need to be filled before the match can start.');
    }
    this.beginGame(room);
    this.emitRoomUpdate(room);
    return this.toSnapshot(room);
  }

  leaveRoom(profileId: string): void {
    const membership = this.findSeat(profileId);
    if (!membership) return;
    const { room, seat, index } = membership;
    this.lastEmoteAt.delete(profileId);

    if (room.status === 'waiting') {
      this.clearGrace(seat);
      room.seats[index] = null;
      room.rematchVotes.delete(profileId);
      room.lastActivityAt = Date.now();
      const remainingHumans = room.seats.filter((s): s is RoomSeat => Boolean(s && !s.isBot));
      if (remainingHumans.length === 0) {
        this.closeRoom(room, 'The room was closed.', false);
        return;
      }
      this.transferHostIfNeeded(room);
      this.emitRoomUpdate(room);
      return;
    }

    if (room.status === 'finished') {
      this.clearGrace(seat);
      room.seats[index] = null;
      room.rematchVotes.delete(profileId);
      room.lastActivityAt = Date.now();
      const remainingHumans = room.seats.filter((s): s is RoomSeat => Boolean(s && !s.isBot));
      if (remainingHumans.length === 0) {
        this.closeRoom(room, 'The room was closed.', false);
        return;
      }
      this.transferHostIfNeeded(room);
      if (!this.maybeStartRematch(room)) this.emitRoomUpdate(room);
      return;
    }

    // Mid-match leave: the seat stays reserved for a reconnect during the grace window,
    // then AI covers it. No more room updates are pushed to the leaver while detached.
    if (!seat.connected) return; // already away/reserved — keep this idempotent
    seat.detached = true;
    this.beginSeatDisconnect(room, seat);
    room.lastActivityAt = Date.now();
    const anyConnectedHuman = room.seats.some((s) => s && !s.isBot && s.connected);
    if (!anyConnectedHuman) {
      // Nobody is watching this match anymore; release it immediately.
      this.closeRoom(room, 'All players left the match.', false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* In-match actions                                                    */
  /* ------------------------------------------------------------------ */

  async handleRoll(profileId: string): Promise<void> {
    const { room, seat } = this.requirePlayingSeat(profileId);
    const state = room.state!;
    this.assertCanAct(room, seat, state, 'awaiting_roll');
    try {
      const result = applyRoll(state, this.nextDie());
      room.state = result.state;
    } catch (error) {
      throw this.toRoomError(error);
    }
    room.lastActivityAt = Date.now();
    await this.afterAction(room);
  }

  async handleMove(profileId: string, tokenId: unknown): Promise<void> {
    const { room, seat } = this.requirePlayingSeat(profileId);
    const state = room.state!;
    this.assertCanAct(room, seat, state, 'awaiting_move');
    if (typeof tokenId !== 'string' || !tokenId) {
      throw new RoomError('ILLEGAL_MOVE', 'A token must be selected.');
    }
    try {
      const result = applyMove(state, tokenId);
      room.state = result.state;
      if (result.capturedTokens.length > 0) seat.captures += result.capturedTokens.length;
    } catch (error) {
      throw this.toRoomError(error);
    }
    room.lastActivityAt = Date.now();
    await this.afterAction(room);
  }

  handleEmote(profileId: string, emoteId: unknown): void {
    const membership = this.findSeat(profileId);
    if (!membership) throw new RoomError('NOT_IN_ROOM', 'You are not in a room.');
    const { room, seat } = membership;
    if (!seat.connected || room.status !== 'playing') {
      throw new RoomError('NOT_IN_MATCH', 'You can only send emotes during an active match.');
    }
    if (typeof emoteId !== 'string' || !EMOTE_IDS.has(emoteId)) {
      throw new RoomError('INVALID_EMOTE', 'That emote is not available.');
    }
    const now = Date.now();
    const last = this.lastEmoteAt.get(profileId) ?? 0;
    if (now - last < EMOTE_COOLDOWN_MS) {
      throw new RoomError('RATE_LIMITED', 'Easy there — give the emotes a moment.');
    }
    this.lastEmoteAt.set(profileId, now);
    const payload: EmoteEvent = { id: emoteId, color: seat.color, name: seat.name, ts: now };
    this.emitToRoom(room, 'match:emote', payload);
  }

  async handleRematch(profileId: string): Promise<void> {
    const membership = this.findSeat(profileId);
    if (!membership) throw new RoomError('NOT_IN_ROOM', 'You are not in a room.');
    const { room } = membership;
    if (room.status !== 'finished') {
      throw new RoomError('REMATCH_NOT_AVAILABLE', 'Finish the current match before calling a rematch.');
    }
    if (room.rematchVotes.has(profileId)) {
      throw new RoomError('ALREADY_VOTED', 'You already voted for a rematch.');
    }
    room.rematchVotes.add(profileId);
    room.lastActivityAt = Date.now();
    if (!this.maybeStartRematch(room)) this.emitRoomUpdate(room);
  }

  /* ------------------------------------------------------------------ */
  /* Profile / presence lifecycle                                        */
  /* ------------------------------------------------------------------ */

  /** Returns the profile's seat, or null. Bot seats never match. */
  findSeat(profileId: string): SeatMembership | null {
    for (const room of this.rooms.values()) {
      for (let index = 0; index < room.seats.length; index += 1) {
        const seat = room.seats[index];
        if (seat && !seat.isBot && seat.profileId === profileId) {
          return { room, seat, index };
        }
      }
    }
    return null;
  }

  /**
   * Called by the transport right after a socket authenticates. Any seat owned by the
   * profile is reclaimed (cancelling grace/AI control) and restored to this socket.
   */
  restoreForProfile(profileId: string, sendRestored: (room: RoomSnapshot) => void): void {
    for (const room of [...this.rooms.values()]) {
      const seat = room.seats.find((s) => s && !s.isBot && s.profileId === profileId && !s.detached);
      if (!seat) continue;
      let changed = false;
      if (!seat.connected) {
        this.reclaimSeat(room, seat, true);
        room.lastActivityAt = Date.now();
        changed = true;
      }
      sendRestored(this.toSnapshot(room));
      if (changed) {
        if (room.status === 'finished') {
          if (!this.maybeStartRematch(room)) {
            // Only notify the other players; this socket already received the restored snapshot.
            for (const other of room.seats) {
              if (other && !other.isBot && other.connected && other.profileId !== profileId) {
                this.transport.emitToProfile(other.profileId, 'room:update', this.toSnapshot(room));
              }
            }
          }
        } else {
          this.emitRoomUpdate(room, profileId);
        }
      }
    }
  }

  /** Called when the last socket of a profile disconnects. */
  handleProfileOffline(profileId: string): void {
    this.leaveQueue(profileId);
    this.lastEmoteAt.delete(profileId);

    const membership = this.findSeat(profileId);
    if (!membership) return;
    const { room, seat } = membership;
    // Already away (explicitly left / detached) — do not restart the grace clock.
    if (!seat.connected) return;
    const now = Date.now();
    room.lastActivityAt = now;

    if (room.status === 'waiting') {
      seat.connected = false;
      seat.disconnectedAt = now;
      this.emitRoomUpdate(room);
      return;
    }

    if (room.status === 'finished') {
      seat.connected = false;
      seat.disconnectedAt = now;
      this.clearGrace(seat);
      if (!this.maybeStartRematch(room)) this.emitRoomUpdate(room);
      return;
    }

    this.beginSeatDisconnect(room, seat);
  }

  async updateProfile(
    profileId: string,
    input: { username: string; avatar: string },
  ): Promise<ProfileIdentity> {
    const saved = await this.store.upsertProfile({ id: profileId, username: input.username, avatar: input.avatar });
    const identity: ProfileIdentity = { id: saved.id, username: saved.username, avatar: saved.avatar };

    for (const entry of this.queue) {
      if (entry.id === profileId) {
        entry.username = identity.username;
        entry.avatar = identity.avatar;
      }
    }

    for (const room of this.rooms.values()) {
      let changed = false;
      for (const seat of room.seats) {
        if (seat && !seat.isBot && seat.profileId === profileId) {
          seat.name = identity.username;
          seat.avatar = identity.avatar;
          changed = true;
        }
      }
      if (changed && room.state) {
        room.state = {
          ...room.state,
          players: room.state.players.map((player) =>
            player.profileId === profileId
              ? { ...player, name: identity.username, avatar: identity.avatar }
              : player,
          ),
        };
      }
      if (changed) this.emitRoomUpdate(room);
    }
    return identity;
  }

  /* ------------------------------------------------------------------ */
  /* Pause / grace / reconnect                                           */
  /* ------------------------------------------------------------------ */

  private beginSeatDisconnect(room: Room, seat: RoomSeat): void {
    if (room.status !== 'playing') return;
    const now = Date.now();
    seat.connected = false;
    seat.disconnectedAt = now;
    seat.aiControlled = false;

    // If this seat was about to act as AI, stop that; the match pauses during grace.
    if (room.pausedBy.size === 0) {
      const remaining = room.turnDeadline !== null ? Math.max(0, room.turnDeadline - now) : this.turnMs;
      room.pausedRemainingMs = remaining;
      room.turnDeadline = null;
      this.clearTurnTimers(room);
      this.startPauseTicker(room);
    }
    room.pausedBy.add(seat.color);

    seat.graceUntil = now + this.graceMs;
    if (seat.graceTimer) clearTimeout(seat.graceTimer);
    seat.graceTimer = setTimeout(() => {
      seat.graceTimer = null;
      this.aiTakeover(room, seat);
    }, this.graceMs);
    seat.graceTimer.unref?.();

    this.emitRoomUpdate(room);
  }

  private aiTakeover(room: Room, seat: RoomSeat): void {
    seat.graceUntil = null;
    if (room.status !== 'playing' || this.rooms.get(room.code) !== room) return;
    if (seat.connected) return;
    seat.aiControlled = true;
    const wasPaused = room.pausedBy.delete(seat.color);
    if (wasPaused && room.pausedBy.size === 0) {
      this.resumeFromPause(room);
    }
    this.emitRoomUpdate(room);
  }

  private reclaimSeat(room: Room, seat: RoomSeat, broadcast: boolean): void {
    seat.connected = true;
    seat.detached = false;
    seat.aiControlled = false;
    seat.disconnectedAt = null;
    this.clearGrace(seat);

    const wasPausedSeat = room.pausedBy.delete(seat.color);
    if (room.status !== 'playing' || !room.state || room.state.phase === 'finished') {
      if (!broadcast) this.emitRoomUpdate(room);
      return;
    }

    if (room.pausedBy.size > 0) {
      // Other seats are still in their grace window; stay paused.
      if (!broadcast) this.emitRoomUpdate(room);
      return;
    }

    if (wasPausedSeat) {
      this.resumeFromPause(room);
    } else {
      // Reclaimed from AI control (or a duplicate session): hand the clock back to humans.
      this.armFreshTurn(room);
    }
    if (!broadcast) this.emitRoomUpdate(room);
  }

  private resumeFromPause(room: Room): void {
    this.stopPauseTicker(room);
    const remaining = Math.max(0, room.pausedRemainingMs ?? this.turnMs);
    room.pausedRemainingMs = null;
    if (room.status !== 'playing' || !room.state) return;
    room.turnDeadline = Date.now() + remaining;
    this.scheduleTimers(room, remaining);
  }

  private startPauseTicker(room: Room): void {
    if (room.pauseTicker) return;
    room.pauseTicker = setInterval(() => {
      if (room.status !== 'playing' || room.pausedBy.size === 0) {
        this.stopPauseTicker(room);
        return;
      }
      this.emitRoomUpdate(room);
    }, 1000);
    room.pauseTicker.unref?.();
  }

  private stopPauseTicker(room: Room): void {
    if (room.pauseTicker) {
      clearInterval(room.pauseTicker);
      room.pauseTicker = null;
    }
  }

  private clearGrace(seat: RoomSeat): void {
    if (seat.graceTimer) {
      clearTimeout(seat.graceTimer);
      seat.graceTimer = null;
    }
    seat.graceUntil = null;
  }

  /* ------------------------------------------------------------------ */
  /* Game lifecycle                                                      */
  /* ------------------------------------------------------------------ */

  private beginGame(room: Room): void {
    this.clearTurnTimers(room);
    this.stopPauseTicker(room);
    const now = Date.now();

    room.seats.forEach((seat) => {
      if (!seat) return;
      this.clearGrace(seat);
      seat.captures = 0;
      if (seat.isBot) {
        seat.connected = true;
        seat.aiControlled = true;
        seat.disconnectedAt = null;
      } else if (!seat.connected) {
        seat.aiControlled = true;
        seat.disconnectedAt = seat.disconnectedAt ?? now;
      } else {
        seat.aiControlled = false;
        seat.disconnectedAt = null;
      }
    });

    room.status = 'playing';
    room.finishedAt = null;
    room.pausedBy.clear();
    room.pausedRemainingMs = null;
    room.rematchVotes.clear();
    room.allAwaySince = null;
    room.lastActivityAt = now;

    const players = SEAT_COLORS.map((color, index) => {
      const seat = room.seats[index]!;
      return {
        color,
        name: seat.name,
        avatar: seat.avatar,
        team: TEAM_OF[color],
        isAI: seat.aiControlled || seat.isBot,
        difficulty: 'medium' as const,
        ...(seat.isBot ? {} : { profileId: seat.profileId }),
      };
    });

    room.state = createGame({
      mode: room.mode,
      ruleMode: room.ruleMode,
      rules: room.rules,
      players,
      startingColor: 'red',
      startedAt: now,
    });
    room.turnDeadline = now + this.turnMs;
    this.scheduleTimers(room, this.turnMs);
  }

  private armFreshTurn(room: Room): void {
    this.clearTurnTimers(room);
    if (room.status !== 'playing' || !room.state || room.state.phase === 'finished') return;
    room.turnDeadline = Date.now() + this.turnMs;
    this.scheduleTimers(room, this.turnMs);
  }

  private scheduleTimers(room: Room, delayMs: number = this.turnMs): void {
    this.clearTurnTimers(room);
    if (
      this.closed ||
      room.status !== 'playing' ||
      !room.state ||
      room.state.phase === 'finished' ||
      room.pausedBy.size > 0
    ) {
      return;
    }
    const now = Date.now();
    if (room.turnDeadline === null) room.turnDeadline = now + delayMs;
    const delay = Math.max(10, room.turnDeadline - now);

    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      void this.handleTurnTimeout(room);
    }, delay);
    room.turnTimer.unref?.();

    const current = this.currentSeat(room);
    if (current && (current.aiControlled || current.isBot)) {
      const aiDelay = Math.max(10, Math.min(this.aiDelayMs, delay));
      room.aiTimer = setTimeout(() => {
        room.aiTimer = null;
        void this.handleAIStep(room);
      }, aiDelay);
      room.aiTimer.unref?.();
    }
  }

  private clearTurnTimers(room: Room): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.aiTimer) {
      clearTimeout(room.aiTimer);
      room.aiTimer = null;
    }
  }

  private currentSeat(room: Room): RoomSeat | null {
    if (!room.state) return null;
    const index = TURN_ORDER_COLORS.indexOf(room.state.currentColor);
    return index >= 0 ? room.seats[index] : null;
  }

  private async afterAction(room: Room): Promise<void> {
    if (!room.state) return;
    if (room.state.phase === 'finished') {
      await this.finishMatch(room);
      return;
    }
    this.armFreshTurn(room);
    this.emitRoomUpdate(room);
  }

  /** Plays dice + moves for a seat whose turn timer elapsed. */
  private async handleTurnTimeout(room: Room): Promise<void> {
    if (room.status !== 'playing' || !room.state || room.pausedBy.size > 0) return;
    const actor = room.state.currentColor;
    const seat = room.seats[TURN_ORDER_COLORS.indexOf(actor)];
    let acted = false;

    for (let guard = 0; guard < 32; guard += 1) {
      const state: GameState | null = room.state;
      if (!state || state.phase === 'finished' || state.currentColor !== actor) break;
      if (state.phase === 'awaiting_roll') {
        try {
          room.state = applyRoll(state, this.nextDie()).state;
        } catch (error) {
          this.log(`Auto-roll failed in room ${room.code}: ${String(error)}`);
          break;
        }
      } else if (state.phase === 'awaiting_move') {
        const move = chooseAIMove(state, 'hard');
        if (!move) break;
        try {
          const result = applyMove(state, move.tokenId);
          room.state = result.state;
          if (seat && result.capturedTokens.length > 0) seat.captures += result.capturedTokens.length;
        } catch (error) {
          this.log(`Auto-move failed in room ${room.code}: ${String(error)}`);
          break;
        }
      } else {
        break;
      }
      acted = true;
      room.lastActivityAt = Date.now();
      if (room.state.phase === 'finished') break;
      // Publish every roll and move so clients can animate the auto-played turn step by step.
      this.armFreshTurn(room);
      this.emitRoomUpdate(room);
    }

    room.lastActivityAt = Date.now();
    if (acted && room.state?.phase !== 'finished') return;
    await this.afterAction(room);
  }

  /** One AI step (roll or move) for an AI-controlled seat. */
  private async handleAIStep(room: Room): Promise<void> {
    if (room.status !== 'playing' || !room.state || room.pausedBy.size > 0) return;
    const seat = this.currentSeat(room);
    if (!seat || !(seat.aiControlled || seat.isBot) || room.state.currentColor !== seat.color) {
      this.armFreshTurn(room);
      this.emitRoomUpdate(room);
      return;
    }
    const state = room.state;
    if (state.phase === 'awaiting_roll') {
      try {
        room.state = applyRoll(state, this.nextDie()).state;
      } catch (error) {
        this.log(`AI roll failed in room ${room.code}: ${String(error)}`);
        return;
      }
    } else if (state.phase === 'awaiting_move') {
      const move = chooseAIMove(state, 'hard');
      if (!move) {
        this.armFreshTurn(room);
        this.emitRoomUpdate(room);
        return;
      }
      try {
        const result = applyMove(state, move.tokenId);
        room.state = result.state;
        if (result.capturedTokens.length > 0) seat.captures += result.capturedTokens.length;
      } catch (error) {
        this.log(`AI move failed in room ${room.code}: ${String(error)}`);
        return;
      }
    } else {
      return;
    }
    room.lastActivityAt = Date.now();
    await this.afterAction(room);
  }

  private async finishMatch(room: Room): Promise<void> {
    if (!room.state || room.state.phase !== 'finished') return;
    if (room.status === 'finished') return;

    const now = Date.now();
    const finishedAt = room.state.finishedAt ?? now;
    room.state = { ...room.state, finishedAt };
    room.status = 'finished';
    room.finishedAt = finishedAt;
    room.turnDeadline = null;
    room.pausedRemainingMs = null;
    room.pausedBy.clear();
    room.rematchVotes.clear();
    room.allAwaySince = null;
    room.lastActivityAt = now;
    this.clearTurnTimers(room);
    this.stopPauseTicker(room);
    for (const seat of room.seats) {
      if (seat) {
        this.clearGrace(seat);
        seat.aiControlled = seat.isBot ? true : seat.aiControlled;
      }
    }

    const record = this.buildMatchRecord(room, finishedAt);
    try {
      await this.store.recordMatch(record);
    } catch (error) {
      this.log(`Failed to persist match ${record.id}: ${String(error)}`);
    }
    this.emitRoomUpdate(room);
  }

  private buildMatchRecord(room: Room, finishedAt: number): FinishedMatchRecord {
    const state = room.state!;
    return {
      id: state.gameId,
      mode: room.mode,
      ruleMode: room.ruleMode,
      roomCode: room.code,
      rules: { ...room.rules },
      winningTeam: state.winnerTeam ?? 1,
      teamScores: {
        team1: countTeamHome(state.tokens, 1),
        team2: countTeamHome(state.tokens, 2),
      },
      durationSeconds: Math.max(0, Math.round((finishedAt - state.startedAt) / 1000)),
      startedAt: new Date(state.startedAt).toISOString(),
      endedAt: new Date(finishedAt).toISOString(),
      players: room.seats.map((seat, index) => {
        const color = SEAT_COLORS[index];
        const safeSeat = seat ?? this.makeBotSeat(room.code, color);
        return {
          profileId: safeSeat.isBot ? `bot:${room.code}:${color}` : safeSeat.profileId,
          seat: index,
          color,
          team: TEAM_OF[color],
          username: safeSeat.name,
          avatar: safeSeat.avatar,
          won: state.winnerTeam === TEAM_OF[color],
          tokensHome: countPlayerHome(state.tokens, color),
          captures: safeSeat.captures,
          disconnected: !safeSeat.isBot && !safeSeat.connected,
        };
      }),
    };
  }

  private maybeStartRematch(room: Room): boolean {
    if (room.status !== 'finished' || this.rooms.get(room.code) !== room) return false;
    const eligible = room.seats.filter((s): s is RoomSeat => Boolean(s && !s.isBot && s.connected));
    if (eligible.length === 0) return false;
    if (!eligible.every((seat) => room.rematchVotes.has(seat.profileId))) return false;

    room.seats = room.seats.map((seat, index) => seat ?? this.makeBotSeat(room.code, SEAT_COLORS[index]));
    this.beginGame(room);
    this.emitRoomUpdate(room);
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Cleanup / shutdown                                                  */
  /* ------------------------------------------------------------------ */

  private cleanup(): void {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      if (room.status === 'waiting') {
        const hasHumans = room.seats.some((seat) => seat && !seat.isBot);
        if (!hasHumans || now - room.lastActivityAt > this.waitingTtlMs) {
          this.closeRoom(room, 'This waiting room expired.', true);
        }
      } else if (room.status === 'finished') {
        if (now - (room.finishedAt ?? room.lastActivityAt) > this.finishedTtlMs) {
          this.closeRoom(room, 'The room has expired.', true);
        }
      } else if (room.status === 'playing') {
        const humans = room.seats.filter((seat): seat is RoomSeat => Boolean(seat && !seat.isBot));
        const anyConnected = humans.some((seat) => seat.connected);
        const allAi = humans.length > 0 && humans.every((seat) => seat.aiControlled);
        if (humans.length === 0 || (!anyConnected && allAi)) {
          if (room.allAwaySince === null) room.allAwaySince = now;
          else if (now - room.allAwaySince > this.abandonedTtlMs) {
            this.closeRoom(room, 'All players left the match. The room was closed.', true);
          }
        } else {
          room.allAwaySince = null;
        }
      }
    }
  }

  private closeRoom(room: Room, reason: string, notify: boolean): void {
    const existed = this.rooms.get(room.code) === room;
    this.clearRoomTimers(room);
    this.rooms.delete(room.code);
    room.pausedBy.clear();
    if (existed && notify) {
      this.emitToRoom(room, 'room:closed', { reason });
    }
  }

  private clearRoomTimers(room: Room): void {
    this.clearTurnTimers(room);
    this.stopPauseTicker(room);
    for (const seat of room.seats) {
      if (seat) this.clearGrace(seat);
    }
  }

  /** Stops all timers and drops every room. Called on server shutdown / test teardown. */
  close(): void {
    this.closed = true;
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const room of this.rooms.values()) this.clearRoomTimers(room);
    this.rooms.clear();
    this.queue = [];
    this.lastEmoteAt.clear();
  }

  /* ------------------------------------------------------------------ */
  /* Internal helpers                                                    */
  /* ------------------------------------------------------------------ */

  private makeHumanSeat(color: Color, identity: { id?: string; profileId?: string; username?: string; name?: string; avatar?: string } | null): RoomSeat {
    const profileId = String(identity?.id ?? identity?.profileId ?? '');
    return {
      color,
      profileId,
      name: String(identity?.username ?? identity?.name ?? 'Player'),
      avatar: identity?.avatar || '🦊',
      connected: true,
      aiControlled: false,
      disconnectedAt: null,
      isBot: false,
      detached: false,
      captures: 0,
      graceUntil: null,
      graceTimer: null,
    };
  }

  private makeBotSeat(code: string, color: Color): RoomSeat {
    return {
      color,
      profileId: `bot:${code}:${color}`,
      name: AI_NAMES[color],
      avatar: BOT_AVATARS[color],
      connected: true,
      aiControlled: true,
      disconnectedAt: null,
      isBot: true,
      detached: false,
      captures: 0,
      graceUntil: null,
      graceTimer: null,
    };
  }

  private makeRoomCode(): string {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    throw new RoomError('ROOM_CODE_FAILED', 'Could not allocate a room code. Please try again.');
  }

  private assertNotBlockedByActiveRoom(profileId: string, exceptCode?: string): void {
    const membership = this.findSeat(profileId);
    if (!membership) return;
    if (exceptCode && membership.room.code === exceptCode) return;
    if (membership.room.status !== 'waiting') {
      throw new RoomError('ALREADY_IN_ROOM', 'Leave your current room before starting or joining another one.');
    }
  }

  /** Removes a profile from any waiting room it is actively seated in (except `exceptCode`). */
  private leaveWaitingRooms(profileId: string, exceptCode?: string): void {
    const membership = this.findSeat(profileId);
    if (!membership) return;
    const { room, seat, index } = membership;
    if (room.code === exceptCode || room.status !== 'waiting') return;
    this.clearGrace(seat);
    room.seats[index] = null;
    room.lastActivityAt = Date.now();
    const remainingHumans = room.seats.filter((s): s is RoomSeat => Boolean(s && !s.isBot));
    if (remainingHumans.length === 0) {
      this.closeRoom(room, 'The host left the room.', false);
      return;
    }
    this.transferHostIfNeeded(room);
    this.emitRoomUpdate(room);
  }

  /**
   * Reserved seats (left mid-match / dropped and not yet back) are released when the
   * same profile starts something new elsewhere: AI takes over immediately.
   */
  private detachReservedSeats(profileId: string, exceptCode?: string): void {
    for (const room of [...this.rooms.values()]) {
      if (exceptCode && room.code === exceptCode) continue;
      const seat = room.seats.find((s) => s && !s.isBot && s.profileId === profileId);
      if (!seat || seat.connected) continue;
      const index = room.seats.indexOf(seat);
      if (room.status === 'waiting') {
        this.clearGrace(seat);
        room.seats[index] = null;
        const remainingHumans = room.seats.filter((s): s is RoomSeat => Boolean(s && !s.isBot));
        if (remainingHumans.length === 0) this.closeRoom(room, 'The room was closed.', false);
        else {
          this.transferHostIfNeeded(room);
          this.emitRoomUpdate(room);
        }
      } else if (room.status === 'playing') {
        if (seat.graceTimer) {
          clearTimeout(seat.graceTimer);
          seat.graceTimer = null;
        }
        seat.graceUntil = null;
        this.aiTakeover(room, seat);
      } else {
        room.seats[index] = null;
        room.rematchVotes.delete(profileId);
        const remainingHumans = room.seats.filter((s): s is RoomSeat => Boolean(s && !s.isBot));
        if (remainingHumans.length === 0) this.closeRoom(room, 'The room was closed.', false);
        else {
          this.transferHostIfNeeded(room);
          if (!this.maybeStartRematch(room)) this.emitRoomUpdate(room);
        }
      }
    }
  }

  private transferHostIfNeeded(room: Room): void {
    if (room.seats.some((seat) => seat && !seat.isBot && seat.profileId === room.hostId)) return;
    const nextHost =
      room.seats.find((seat): seat is RoomSeat => Boolean(seat && !seat.isBot && seat.connected)) ??
      room.seats.find((seat): seat is RoomSeat => Boolean(seat && !seat.isBot));
    if (nextHost) room.hostId = nextHost.profileId;
  }

  private requirePlayingSeat(profileId: string): SeatMembership {
    const membership = this.findSeat(profileId);
    if (!membership) throw new RoomError('NOT_IN_MATCH', 'You are not in an active match.');
    const { room, seat } = membership;
    if (room.status !== 'playing' || !room.state) {
      throw new RoomError('NOT_IN_MATCH', 'This match is not in progress.');
    }
    return { room, seat, index: membership.index };
  }

  private assertCanAct(
    room: Room,
    seat: RoomSeat,
    state: GameState,
    expectedPhase: 'awaiting_roll' | 'awaiting_move',
  ): void {
    if (room.pausedBy.size > 0) {
      throw new RoomError('MATCH_PAUSED', 'The match is paused while a player reconnects.');
    }
    if (room.status !== 'playing' || state.phase === 'finished') {
      throw new RoomError('NOT_IN_MATCH', 'This match is not in progress.');
    }
    if (seat.aiControlled) {
      throw new RoomError('AI_CONTROLLED', 'AI is currently covering this seat.');
    }
    if (!seat.connected) {
      throw new RoomError('NOT_CONNECTED_SEAT', 'Rejoin the room to control this seat.');
    }
    if (state.currentColor !== seat.color) {
      throw new RoomError('NOT_YOUR_TURN', "It's not your turn yet.");
    }
    if (state.phase !== expectedPhase) {
      if (expectedPhase === 'awaiting_move') {
        throw new RoomError(
          state.phase === 'awaiting_roll' ? 'ROLL_FIRST' : 'INVALID_PHASE',
          'Roll the dice before moving a token.',
        );
      }
      throw new RoomError('ALREADY_ROLLED', 'You already rolled — choose a token to move.');
    }
  }

  private toRoomError(error: unknown): RoomError {
    if (error instanceof RoomError) return error;
    if (error && typeof error === 'object' && 'message' in error) {
      return new RoomError('ILLEGAL_MOVE', String((error as { message?: unknown }).message ?? 'Illegal move.'));
    }
    return new RoomError('ILLEGAL_MOVE', 'That action is not allowed.');
  }

  private nextDie(): number {
    return this.randomDie();
  }

  private toSnapshot(room: Room): RoomSnapshot {
    const now = Date.now();
    const seats: Array<SeatView | null> = room.seats.map((seat) => {
      if (!seat) return null;
      return {
        color: seat.color,
        profileId: seat.profileId,
        name: seat.name,
        avatar: seat.avatar,
        connected: seat.isBot ? true : seat.connected,
        aiControlled: seat.aiControlled,
        isHost: seat.profileId === room.hostId,
        disconnectedAt: seat.disconnectedAt,
      };
    });

    let reconnectRemainingMs: number | null = null;
    if (room.status === 'playing' && room.pausedBy.size > 0) {
      const deadlines = room.seats
        .filter((seat): seat is RoomSeat => Boolean(seat && room.pausedBy.has(seat.color) && seat.graceUntil !== null))
        .map((seat) => seat.graceUntil as number);
      if (deadlines.length > 0) {
        reconnectRemainingMs = Math.max(0, Math.min(...deadlines) - now);
      } else {
        reconnectRemainingMs = 0;
      }
    }

    const paused = room.status === 'playing' && room.pausedBy.size > 0;
    return {
      code: room.code,
      mode: room.mode,
      ruleMode: room.ruleMode,
      status: room.status,
      hostId: room.hostId,
      seats,
      state: room.state,
      rules: { ...room.rules },
      turnSeconds: room.turnSeconds,
      turnDeadline: paused ? null : room.turnDeadline,
      paused,
      pausedRemainingMs: paused ? (room.pausedRemainingMs ?? 0) : null,
      pausedBy: paused ? [...room.pausedBy] : [],
      reconnectRemainingMs,
      rematchVotes: [...room.rematchVotes],
      serverNow: now,
      createdAt: room.createdAt,
      finishedAt: room.finishedAt,
    };
  }

  private emitRoomUpdate(room: Room, excludeProfileId?: string): void {
    const snapshot = this.toSnapshot(room);
    const recipients = new Set<string>();
    for (const seat of room.seats) {
      if (!seat || seat.isBot || !seat.connected) continue;
      if (excludeProfileId && seat.profileId === excludeProfileId) continue;
      recipients.add(seat.profileId);
    }
    for (const profileId of recipients) {
      this.transport.emitToProfile(profileId, 'room:update', snapshot);
    }
  }

  private emitToRoom(room: Room, event: string, payload: unknown): void {
    const recipients = new Set<string>();
    for (const seat of room.seats) {
      if (!seat || seat.isBot || !seat.connected) continue;
      recipients.add(seat.profileId);
    }
    for (const profileId of recipients) {
      this.transport.emitToProfile(profileId, event, payload);
    }
  }
}
