import { io, type Socket } from 'socket.io-client';
import {
  AVATARS,
  chooseAIMove,
  type AckResponse,
  type Color,
  type EmoteEvent,
  type ProfileIdentity,
  type QueueUpdate,
  type RoomSnapshot,
} from '@ludo/shared';
import { createGameServer, type GameServer, type GameServerOptions } from '../src/server';
import { MemoryStore } from '../src/store';

export interface TestServer {
  server: GameServer;
  url: string;
  store: MemoryStore;
}

export interface TestClient {
  profile: ProfileIdentity;
  socket: Socket;
  rooms: RoomSnapshot[];
  restored: RoomSnapshot[];
  emotes: EmoteEvent[];
  queueUpdates: QueueUpdate[];
  closed: Array<{ reason: string }>;
  latest(): RoomSnapshot | null;
  emitAck<T = unknown>(event: string, payload?: unknown): Promise<AckResponse<T>>;
  waitForRoom(
    predicate: (room: RoomSnapshot) => boolean,
    timeoutMs?: number,
  ): Promise<RoomSnapshot>;
  disconnect(): void;
}

let serverSeq = 0;
let profileSeq = 0;

export async function startTestServer(options: Partial<GameServerOptions> = {}): Promise<TestServer> {
  const store = new MemoryStore();
  await store.init();
  const server = createGameServer({
    store,
    serveClient: false,
    turnSeconds: 60,
    graceSeconds: 1,
    aiDelayMs: 40,
    cleanupIntervalMs: 0,
    log: () => undefined,
    ...options,
  });
  serverSeq += 1;
  const { url } = await server.listen(0, '127.0.0.1');
  return { server, url, store };
}

export function makeProfile(name?: string, avatar?: string): ProfileIdentity {
  profileSeq += 1;
  const suffix = Math.random().toString(36).slice(2, 8);
  return {
    id: `player-${profileSeq}-${suffix}`,
    username: name ?? `Player ${profileSeq}`,
    avatar: avatar ?? AVATARS[profileSeq % AVATARS.length],
  };
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until `read` returns a truthy value (or rejects after the timeout). */
export async function waitFor<T>(
  read: () => T | null | undefined | false,
  timeoutMs = 5000,
  label = 'condition',
): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
    }
    await sleep(10);
  }
}

export function connectClient(url: string, profile: ProfileIdentity): Promise<TestClient> {
  const socket = io(url, {
    autoConnect: false,
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    auth: { profileId: profile.id },
  });

  const client: TestClient = {
    profile,
    socket,
    rooms: [],
    restored: [],
    emotes: [],
    queueUpdates: [],
    closed: [],
    latest() {
      return client.rooms.length > 0 ? client.rooms[client.rooms.length - 1] : null;
    },
    emitAck<T = unknown>(event: string, payload: unknown = {}) {
      return new Promise<AckResponse<T>>((resolve) => {
        socket.timeout(3000).emit(event, payload, (error: Error | null, response: AckResponse<T>) => {
          if (error) {
            resolve({ ok: false, error: { code: 'TEST_TIMEOUT', message: `${event} timed out` } });
          } else {
            resolve(response);
          }
        });
      });
    },
    waitForRoom(predicate, timeoutMs = 5000) {
      return waitFor(
        () => {
          for (let index = client.rooms.length - 1; index >= 0; index -= 1) {
            const room = client.rooms[index];
            if (predicate(room)) return room;
          }
          return null;
        },
        timeoutMs,
        `room update for ${profile.username}`,
      );
    },
    disconnect() {
      socket.removeAllListeners();
      socket.disconnect();
    },
  };

  socket.on('room:update', (room: RoomSnapshot) => client.rooms.push(room));
  socket.on('room:restored', (room: RoomSnapshot) => client.restored.push(room));
  socket.on('match:emote', (emote: EmoteEvent) => client.emotes.push(emote));
  socket.on('queue:update', (update: QueueUpdate) => client.queueUpdates.push(update));
  socket.on('room:closed', (payload: { reason: string }) => client.closed.push(payload));

  return new Promise<TestClient>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`connect timed out for ${profile.id}`)), 4000);
    socket.once('connect', () => {
      clearTimeout(timer);
      // Mirror the real client, which syncs its local profile to the server on connect.
      // Without this the store has no profile row to attach match stats/history to.
      void fetch(`${url}/api/profiles/${encodeURIComponent(profile.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: profile.username, avatar: profile.avatar }),
      }).then(
        (response) => {
          if (!response.ok) {
            reject(new Error(`profile sync failed with ${response.status} for ${profile.id}`));
            return;
          }
          resolve(client);
        },
        (error) => reject(error),
      );
    });
    socket.once('connect_error', (error: Error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.connect();
  });
}

/** Creates four connected clients with unique profiles. */
export async function connectFour(url: string): Promise<TestClient[]> {
  const profiles = ['Red', 'Green', 'Yellow', 'Blue'].map((name) => makeProfile(`${name} Tester`));
  const clients: TestClient[] = [];
  for (const profile of profiles) clients.push(await connectClient(url, profile));
  return clients;
}

/** Queues all four clients; the 4th join starts an online match. */
export async function startOnlineMatch(url: string): Promise<{ clients: TestClient[]; room: RoomSnapshot }> {
  const clients = await connectFour(url);
  const acks = [];
  for (const client of clients) {
    acks.push(await client.emitAck('queue:join', { profile: client.profile }));
  }
  for (const ack of acks) expectOk(ack);
  const room = await clients[0].waitForRoom((r) => r.status === 'playing' && r.state !== null);
  for (const client of clients) await client.waitForRoom((r) => r.state?.gameId === room.state!.gameId);
  return { clients, room };
}

/** Creates a private room with the host + three joiners and starts it. */
export async function startPrivateMatch(
  url: string,
  rules: Record<string, unknown> | undefined = undefined,
  host?: TestClient,
  ruleMode?: string,
): Promise<{ clients: TestClient[]; room: RoomSnapshot; host: TestClient }> {
  const hostClient = host ?? (await connectClient(url, makeProfile('Host Player')));
  const created = await hostClient.emitAck<{ room: RoomSnapshot }>('room:create', {
    profile: hostClient.profile,
    rules,
    ...(ruleMode !== undefined ? { ruleMode } : {}),
  });
  expectOk(created);
  const code = (created as { ok: true; data: { room: RoomSnapshot } }).data.room.code;
  const joiners: TestClient[] = [];
  for (let i = 0; i < 3; i += 1) {
    const joiner = await connectClient(url, makeProfile(`Guest ${i + 1}`));
    const joined = await joiner.emitAck<{ room: RoomSnapshot }>('room:join', { code, profile: joiner.profile });
    expectOk(joined);
    joiners.push(joiner);
  }
  const started = await hostClient.emitAck<{ room: RoomSnapshot }>('room:start');
  expectOk(started);
  const clients = [hostClient, ...joiners];
  const room = await hostClient.waitForRoom((r) => r.status === 'playing' && r.state !== null);
  for (const client of clients) await client.waitForRoom((r) => r.state?.gameId === room.state!.gameId);
  return { clients, room, host: hostClient };
}

export function expectOk<T>(response: AckResponse<T>): T {
  if (!response.ok) {
    throw new Error(`Expected ok ack, received ${response.error.code}: ${response.error.message}`);
  }
  return response.data;
}

export function expectError<T>(response: AckResponse<T>, code?: string): { code: string; message: string } {
  if (response.ok) throw new Error('Expected the action to be rejected, but it succeeded.');
  if (code && response.error.code !== code) {
    throw new Error(`Expected error code ${code}, received ${response.error.code}: ${response.error.message}`);
  }
  return response.error;
}

/** A die that always returns 6 (handy for deterministic rule tests). */
export const alwaysSix = (): number => 6;

/** Cycles a weighted sequence containing plenty of sixes but never two in a row. */
export function livelyDie(): () => number {
  const sequence = [6, 1, 6, 2, 6, 3, 6, 4, 6, 5, 6, 4, 6, 2, 6, 3, 6, 1, 6, 5, 6, 3, 6, 2, 6, 4, 6, 5];
  let index = 0;
  return () => {
    const value = sequence[index % sequence.length];
    index += 1;
    return value;
  };
}

/**
 * Drives a client's actions automatically using the shared hard AI (used for full-match tests).
 * Returns a stop function.
 */
export function startAutoPlayer(client: TestClient, color: Color, intervalMs = 4): () => void {
  let busyKey = '';
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    const room = client.latest();
    const state = room?.state;
    if (!room || room.status !== 'playing' || room.paused || !state || state.phase === 'finished') return;
    if (state.currentColor !== color) return;

    const key = `${state.gameId}:${state.actionSeq}:${state.phase}`;
    // Only skip the action we already sent for this exact snapshot; a new snapshot has a new key.
    if (busyKey === key) return;
    busyKey = key;
    try {
      if (state.phase === 'awaiting_roll') {
        const ack = await client.emitAck('match:roll');
        if (!ack.ok) busyKey = '';
      } else if (state.phase === 'awaiting_move') {
        const move = chooseAIMove(state, 'hard');
        if (!move) {
          busyKey = '';
          return;
        }
        const ack = await client.emitAck('match:move', { tokenId: move.tokenId });
        if (!ack.ok) busyKey = '';
      }
    } catch {
      busyKey = '';
    }
  };

  const timer = setInterval(() => void tick(), intervalMs);
  void tick();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/** Waits until all rooms recorded by the client are quiescent; convenience for assertions. */
export async function waitForMatchFinished(
  clients: TestClient[],
  timeoutMs = 20000,
): Promise<RoomSnapshot> {
  return clients[0].waitForRoom((room) => room.status === 'finished' && room.state?.phase === 'finished', timeoutMs);
}

/**
 * Waits until it is `color`'s turn to roll with the human client in control.
 * `initial` is the snapshot the client already holds when it has not received a
 * room:update yet (join ack or room:restored). If reclaiming the seat interrupted an
 * AI turn after its roll, the test finishes that pending move as the human would.
 */
export async function waitForHumanRollTurn(
  client: TestClient,
  color: Color,
  initial: RoomSnapshot | null = null,
  timeoutMs = 10_000,
): Promise<RoomSnapshot> {
  const started = Date.now();
  let pendingMoveKey = '';
  for (;;) {
    const room = client.latest() ?? initial;
    const state = room?.state;
    if (room && state && room.status === 'playing' && !room.paused && state.currentColor === color) {
      if (state.phase === 'awaiting_roll') return room;
      if (state.phase === 'awaiting_move') {
        const key = `${state.gameId}:${state.actionSeq}`;
        if (pendingMoveKey !== key) {
          pendingMoveKey = key;
          const move = chooseAIMove(state, 'hard');
          if (move) {
            const ack = await client.emitAck('match:move', { tokenId: move.tokenId });
            if (!ack.ok) pendingMoveKey = '';
          }
        }
      }
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${color}'s human roll turn`);
    }
    await sleep(10);
  }
}
