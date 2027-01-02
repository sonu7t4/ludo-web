import { describe, expect, it } from 'vitest';
import {
  AI_NAMES,
  DEFAULT_RULES,
  START_INDEX,
  type GameState,
  type ProfileResponse,
  type RoomSnapshot,
} from '@ludo/shared';
import {
  alwaysSix,
  connectClient,
  expectError,
  expectOk,
  livelyDie,
  makeProfile,
  sleep,
  startAutoPlayer,
  startPrivateMatch,
  startTestServer,
  waitFor,
  waitForHumanRollTurn,
  type TestClient,
} from './helpers';

function cleanup(clients: TestClient[]): void {
  for (const client of clients) client.disconnect();
}

describe('private rooms', () => {
  it('creates a unique code, seats joiners in order, transfers host and starts with custom rules', async () => {
    const ctx = await startTestServer();
    const clients: TestClient[] = [];
    try {
      const hostA = await connectClient(ctx.url, makeProfile('Host A'));
      clients.push(hostA);
      const customRules = {
        sixToEnter: false,
        sixGrantsExtraTurn: false,
        maxConsecutiveSixes: 4,
        captureGrantsExtraTurn: false,
        exactRollToFinish: false,
        safeCells: false,
      };
      const created = expectOk(
        await hostA.emitAck<{ room: RoomSnapshot }>('room:create', { profile: hostA.profile, rules: customRules }),
      );
      const waiting = created.room;
      expect(waiting.code).toMatch(/^[A-Z0-9]{6}$/);
      expect(waiting.mode).toBe('private');
      expect(waiting.status).toBe('waiting');
      expect(waiting.hostId).toBe(hostA.profile.id);
      expect(waiting.seats).toHaveLength(4);
      expect(waiting.seats[0]).toMatchObject({
        color: 'red',
        profileId: hostA.profile.id,
        name: 'Host A',
        connected: true,
        aiControlled: false,
        isHost: true,
      });
      expect(waiting.seats.slice(1)).toEqual([null, null, null]);
      expect(waiting.rules).toEqual(customRules);
      expect(waiting.state).toBeNull();
      expect(typeof waiting.serverNow).toBe('number');

      // Invalid rule values fall back to sane defaults.
      const otherHost = await connectClient(ctx.url, makeProfile('Rule Tester'));
      clients.push(otherHost);
      const loose = expectOk(
        await otherHost.emitAck<{ room: RoomSnapshot }>('room:create', {
          profile: otherHost.profile,
          rules: { maxConsecutiveSixes: 99 },
        }),
      );
      expect(loose.room.code).not.toBe(waiting.code);
      expect(loose.room.rules).toEqual({ ...DEFAULT_RULES, maxConsecutiveSixes: DEFAULT_RULES.maxConsecutiveSixes });

      // Join errors: malformed code, unknown code, and a profile can't join via an unknown room.
      const stray = await connectClient(ctx.url, makeProfile('Stray'));
      clients.push(stray);
      expectError(await stray.emitAck('room:join', { code: 'ABC', profile: stray.profile }), 'INVALID_CODE');
      expectError(await stray.emitAck('room:join', { code: 'ZZZZZZ', profile: stray.profile }), 'ROOM_NOT_FOUND');

      // Joiners take colours green, yellow, blue regardless of code casing / whitespace.
      const b = await connectClient(ctx.url, makeProfile('Bea'));
      clients.push(b);
      const joinedB = expectOk(
        await b.emitAck<{ room: RoomSnapshot }>('room:join', {
          code: `  ${waiting.code.toLowerCase()} `,
          profile: b.profile,
        }),
      );
      expect(joinedB.room.seats[1]).toMatchObject({ color: 'green', profileId: b.profile.id, isHost: false });
      expect(joinedB.room.seats[0]?.isHost).toBe(true);
      const seenByHost = await hostA.waitForRoom((r) => r.seats[1]?.profileId === b.profile.id, 2000);
      expect(seenByHost.hostId).toBe(hostA.profile.id);

      // The same profile rejoining its own waiting room is idempotent and keeps its seat.
      const rejoinB = expectOk(await b.emitAck<{ room: RoomSnapshot }>('room:join', { code: waiting.code, profile: b.profile }));
      expect(rejoinB.room.seats.filter((s) => s?.profileId === b.profile.id)).toHaveLength(1);
      expect(rejoinB.room.seats[1]?.color).toBe('green');

      // Host leaves the waiting room: host transfers to the remaining connected player.
      expectOk(await hostA.emitAck('room:leave'));
      const afterLeave = await b.waitForRoom((r) => r.hostId === b.profile.id, 2000);
      expect(afterLeave.seats[0]).toBeNull();
      expect(afterLeave.seats[1]).toMatchObject({ color: 'green', isHost: true });
      expect(afterLeave.status).toBe('waiting');

      // Open seats are filled in colour order: red, then yellow, then blue.
      const c = await connectClient(ctx.url, makeProfile('Cora'));
      const d = await connectClient(ctx.url, makeProfile('Dax'));
      const e = await connectClient(ctx.url, makeProfile('Eli'));
      clients.push(c, d, e);
      const joinedC = expectOk(await c.emitAck<{ room: RoomSnapshot }>('room:join', { code: waiting.code, profile: c.profile }));
      expect(joinedC.room.seats[0]).toMatchObject({ color: 'red', profileId: c.profile.id });
      const joinedD = expectOk(await d.emitAck<{ room: RoomSnapshot }>('room:join', { code: waiting.code, profile: d.profile }));
      expect(joinedD.room.seats[2]).toMatchObject({ color: 'yellow', profileId: d.profile.id });
      expectError(await b.emitAck('room:start'), 'NOT_ENOUGH_PLAYERS');
      const joinedE = expectOk(await e.emitAck<{ room: RoomSnapshot }>('room:join', { code: waiting.code, profile: e.profile }));
      expect(joinedE.room.seats[3]).toMatchObject({ color: 'blue', profileId: e.profile.id });

      // Full room rejects a fifth player, and only the host can start.
      const f = await connectClient(ctx.url, makeProfile('Fay'));
      clients.push(f);
      expectError(await f.emitAck('room:join', { code: waiting.code, profile: f.profile }), 'ROOM_FULL');
      expectError(await c.emitAck('room:start'), 'NOT_HOST');

      const started = expectOk(await b.emitAck<{ room: RoomSnapshot }>('room:start'));
      expect(started.room.status).toBe('playing');
      expect(started.room.hostId).toBe(b.profile.id);
      expect(started.room.rules).toEqual(customRules);
      expect(started.room.state?.rules).toEqual(customRules);
      expect(started.room.state?.mode).toBe('private');
      expect(started.room.state?.players.map((p) => p.color)).toEqual(['red', 'green', 'yellow', 'blue']);
      expect(started.room.turnDeadline).toBeGreaterThan(started.room.serverNow);

      for (const client of [c, d, e]) {
        await client.waitForRoom((r) => r.status === 'playing' && r.state?.gameId === started.room.state?.gameId, 2000);
      }
      // Starting again (or joining a running room as a newcomer) is rejected.
      expectError(await b.emitAck('room:start'), 'ALREADY_STARTED');
      expectError(await hostA.emitAck('room:join', { code: waiting.code, profile: hostA.profile }), 'ROOM_IN_PROGRESS');
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('keeps multiple rooms completely isolated', async () => {
    const ctx = await startTestServer({ randomDie: alwaysSix });
    const first: TestClient[] = [];
    const second: TestClient[] = [];
    try {
      const roomA = await startPrivateMatch(ctx.url, { maxConsecutiveSixes: 0 });
      first.push(...roomA.clients);
      const roomB = await startPrivateMatch(ctx.url, { maxConsecutiveSixes: 2 });
      second.push(...roomB.clients);
      expect(roomA.room.code).not.toBe(roomB.room.code);
      expect(roomA.room.rules.maxConsecutiveSixes).toBe(0);
      expect(roomB.room.rules.maxConsecutiveSixes).toBe(2);
      expect(ctx.server.manager.roomCount()).toBe(2);

      // A roll in room A must never leak to room B.
      expectOk(await first[0].emitAck('match:roll'));
      await first[1].waitForRoom((r) => r.state?.actionSeq === 1, 2000);
      await sleep(80);
      expect(second.every((client) => client.rooms.every((room) => room.code === roomB.room.code))).toBe(true);
      expect(second.every((client) => client.latest()?.state?.actionSeq === 0)).toBe(true);

      // Room B is unaffected and can act independently.
      expectOk(await second[0].emitAck('match:roll'));
      await second[2].waitForRoom((r) => r.state?.actionSeq === 1, 2000);
      await sleep(80);
      expect(first.every((client) => client.latest()?.state?.actionSeq === 1)).toBe(true);

      // Emotes are scoped to the room as well.
      expectOk(await first[1].emitAck('match:emote', { id: 'gg' }));
      await waitFor(() => first[0].emotes.some((e) => e.id === 'gg' && e.color === 'green'), 2000, 'room A emote');
      await sleep(60);
      expect(second.every((client) => client.emotes.length === 0)).toBe(true);

      // A player from room B cannot act on room A's turn (they aren't even in the room).
      expectOk(await first[0].emitAck('match:move', { tokenId: 'red-0' }));
      await second[0].waitForRoom((r) => r.state?.actionSeq === 1, 1000).catch(() => null);
      expect(second[0].latest()?.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(-1);
      expect(second[0].latest()?.state?.currentColor).toBe('red');
    } finally {
      cleanup([...first, ...second]);
      await ctx.server.close();
    }
  });

  it('pauses on a mid-match leave, hands the seat to AI after grace, and reclaims on explicit rejoin', async () => {
    const ctx = await startTestServer({ randomDie: alwaysSix, graceSeconds: 0.2, aiDelayMs: 15 });
    const clients: TestClient[] = [];
    const stops: Array<() => void> = [];
    let blueReconnected: TestClient | null = null;
    try {
      const started = await startPrivateMatch(ctx.url);
      clients.push(...started.clients);
      const [red, green, yellow, blue] = started.clients;
      const code = started.room.code;

      // Blue explicitly leaves mid-match: the match pauses during the reconnect grace window.
      expectOk(await blue.emitAck('room:leave'));
      // Idempotent: a second leave is harmless.
      expectOk(await blue.emitAck('room:leave'));
      const paused = await red.waitForRoom((r) => r.paused === true, 1500);
      expect(paused.pausedBy).toEqual(['blue']);
      expect(paused.turnDeadline).toBeNull();
      expect(paused.pausedRemainingMs).toBeGreaterThan(0);
      expect(paused.reconnectRemainingMs).toBeGreaterThan(0);
      expect(paused.seats[3]).toMatchObject({ color: 'blue', connected: false, aiControlled: false });
      expect(paused.status).toBe('playing');

      // The leaver no longer receives room updates, and cannot act while paused.
      const blueUpdates = blue.rooms.length;
      expectError(await red.emitAck('match:roll'), 'MATCH_PAUSED');
      expect(paused.state?.actionSeq).toBe(0);
      await sleep(40);
      expect(blue.rooms.length).toBe(blueUpdates);

      // A page reload (new socket) must not auto-restore a seat that was explicitly left.
      blue.disconnect();
      blueReconnected = await connectClient(ctx.url, blue.profile);
      clients.push(blueReconnected);
      await sleep(100);
      expect(blueReconnected.restored).toHaveLength(0);
      expect(blueReconnected.latest()).toBeNull();

      // Connected players play their turns automatically; after grace, AI covers blue.
      stops.push(startAutoPlayer(red, 'red', 4));
      stops.push(startAutoPlayer(green, 'green', 4));
      stops.push(startAutoPlayer(yellow, 'yellow', 4));

      const takeover = await red.waitForRoom(
        (r) => r.paused === false && r.seats[3]?.aiControlled === true,
        2500,
      );
      expect(takeover.pausedBy).toEqual([]);
      expect(takeover.seats[3]?.connected).toBe(false);
      expect(takeover.turnDeadline).not.toBeNull();

      // AI actually plays blue's turns: a recorded snapshot shows blue's move and moved token.
      // (Blue's roll snapshot arrives first, before any token has moved, so wait for the move.)
      const blueActed = await waitFor(
        () => {
          for (const room of red.rooms) {
            const state = room.state;
            if (
              state?.lastAction?.color === 'blue' &&
              state.lastAction.type === 'move' &&
              state.tokens.some((t) => t.color === 'blue' && t.pos > -1)
            ) {
              return room;
            }
          }
          return null;
        },
        8000,
        'AI to play a blue turn and move a token',
      );
      expect(
        blueActed.state!.tokens.some((t) => t.color === 'blue' && t.pos > -1),
      ).toBe(true);

      // Explicitly rejoining with the code reclaims the seat from AI.
      const rejoined = expectOk(await blueReconnected.emitAck<{ room: RoomSnapshot }>('room:join', { code, profile: blue.profile }));
      expect(rejoined.room.seats[3]).toMatchObject({ color: 'blue', connected: true, aiControlled: false });
      expect(rejoined.room.paused).toBe(false);
      const snapshot = rejoined.room;
      await red.waitForRoom(
        (r) => r.state?.gameId === snapshot.state?.gameId && r.seats[3]?.connected === true && r.seats[3]?.aiControlled === false,
        2000,
      );

      // Keep playing until it is blue's turn to roll, then verify the human has control.
      // The reclaim may itself interrupt an AI turn of Blue's, so the join snapshot is the
      // starting point and any pending Blue move is finished by the test as the human would.
      const blueTurn = await waitForHumanRollTurn(blueReconnected!, 'blue', snapshot, 8000);
      stops.forEach((stop) => stop());
      expect(blueTurn.state?.currentColor).toBe('blue');
      const seqBefore = blueTurn.state!.actionSeq;
      expectOk(await blueReconnected.emitAck('match:roll'));
      const afterRoll = await blueReconnected.waitForRoom((r) => (r.state?.actionSeq ?? 0) > seqBefore, 2000);
      expect(afterRoll.state?.lastAction?.color).toBe('blue');
      expect(afterRoll.state?.lastAction?.type).toBe('roll');
    } finally {
      stops.forEach((stop) => stop());
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('leaving a finished room frees the seat and rematch fills it with an AI teammate', async () => {
    const ctx = await startTestServer({ randomDie: livelyDie(), aiDelayMs: 15, turnSeconds: 30 });
    const clients: TestClient[] = [];
    const stops: Array<() => void> = [];
    try {
      const started = await startPrivateMatch(ctx.url);
      clients.push(...started.clients);
      const [host, green, yellow, blue] = started.clients;
      const code = started.room.code;
      const colors = ['red', 'green', 'yellow', 'blue'] as const;
      started.clients.forEach((client, index) => stops.push(startAutoPlayer(client, colors[index], 3)));

      const finished = await host.waitForRoom((r) => r.status === 'finished' && r.state?.phase === 'finished', 25_000);
      stops.forEach((stop) => stop());
      const oldGameId = finished.state!.gameId;

      // Green leaves the finished room; the remaining clients see the seat removed.
      expectOk(await green.emitAck('room:leave'));
      const afterLeave = await host.waitForRoom((r) => r.seats[1] === null, 2000);
      expect(afterLeave.seats.map((s) => s?.color ?? null)).toEqual(['red', null, 'yellow', 'blue']);

      // A departed player can't re-enter the finished room by code.
      expectError(await green.emitAck('room:join', { code, profile: green.profile }), 'ROOM_FINISHED');

      // Remaining three players vote; two votes are not enough.
      expectOk(await host.emitAck('match:rematch'));
      expectOk(await yellow.emitAck('match:rematch'));
      await host.waitForRoom((r) => r.rematchVotes.length === 2, 2000);
      await sleep(60);
      expect(host.latest()?.status).toBe('finished');

      // Third vote starts a fresh match; the empty green seat becomes an AI teammate.
      expectOk(await blue.emitAck('match:rematch'));
      const rematch = await host.waitForRoom(
        (r) => r.status === 'playing' && r.state !== null && r.state.gameId !== oldGameId,
        3000,
      );
      await yellow.waitForRoom((r) => r.state?.gameId === rematch.state?.gameId && r.status === 'playing', 2000);
      expect(rematch.rematchVotes).toEqual([]);
      expect(rematch.seats[1]).toMatchObject({
        color: 'green',
        name: AI_NAMES.green,
        connected: true,
        aiControlled: true,
        isHost: false,
      });
      expect(rematch.seats[1]?.profileId).toMatch(/^bot:/);
      expect(rematch.seats[0]?.profileId).toBe(host.profile.id);
      expect(rematch.seats[2]?.profileId).toBe(yellow.profile.id);
      expect(rematch.seats[3]?.profileId).toBe(blue.profile.id);
      const state = rematch.state as GameState;
      expect(state.players[1]).toMatchObject({ color: 'green', name: AI_NAMES.green, isAI: true });
      expect(state.tokens.every((token) => token.pos === -1)).toBe(true);
      expect(state.actionSeq).toBe(0);

      // The departed player cannot rejoin a room that is now playing.
      expectError(await green.emitAck('room:join', { code, profile: green.profile }), 'ROOM_IN_PROGRESS');
    } finally {
      stops.forEach((stop) => stop());
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('validates and propagates ruleMode for private rooms', async () => {
    const ctx = await startTestServer();
    const clients: TestClient[] = [];
    try {
      const hostA = await connectClient(ctx.url, makeProfile('Arrow Host'));
      clients.push(hostA);
      const arrow = expectOk(
        await hostA.emitAck<{ room: RoomSnapshot }>('room:create', {
          profile: hostA.profile,
          rules: DEFAULT_RULES,
          ruleMode: 'arrow',
        }),
      );
      expect(arrow.room.ruleMode).toBe('arrow');
      expect(arrow.room.state).toBeNull();

      // Unknown / malformed values from the client always fall back to Classic.
      const badHost = await connectClient(ctx.url, makeProfile('Bad Mode Host'));
      const defaultHost = await connectClient(ctx.url, makeProfile('Default Mode Host'));
      clients.push(badHost, defaultHost);
      for (const [client, payload] of [
        [badHost, { ruleMode: 'ARROW' }],
        [badHost, { ruleMode: 'bogus' }],
        [badHost, { ruleMode: 42 }],
        [badHost, { ruleMode: null }],
        [defaultHost, {}],
      ] as const) {
        const created = expectOk(
          await client.emitAck<{ room: RoomSnapshot }>('room:create', { profile: client.profile, ...payload }),
        );
        expect(created.room.ruleMode).toBe('classic');
      }

      // Joiners + host all receive the Arrow rule mode once the room starts.
      const joiners: TestClient[] = [];
      for (let i = 0; i < 3; i += 1) {
        const joiner = await connectClient(ctx.url, makeProfile(`Arrow Guest ${i + 1}`));
        clients.push(joiner);
        joiners.push(joiner);
        const joined = expectOk(
          await joiner.emitAck<{ room: RoomSnapshot }>('room:join', { code: arrow.room.code, profile: joiner.profile }),
        );
        expect(joined.room.ruleMode).toBe('arrow');
      }
      const started = expectOk(await hostA.emitAck<{ room: RoomSnapshot }>('room:start'));
      expect(started.room.status).toBe('playing');
      expect(started.room.ruleMode).toBe('arrow');
      expect(started.room.state?.ruleMode).toBe('arrow');
      for (const client of [...joiners, hostA]) {
        const playing = await client.waitForRoom(
          (r) => r.status === 'playing' && r.state?.gameId === started.room.state?.gameId,
          2000,
        );
        expect(playing.ruleMode).toBe('arrow');
        expect(playing.state?.ruleMode).toBe('arrow');
      }
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('plays a complete Arrow Mode match over sockets with authoritative shortcuts and keeps Arrow on rematch', async () => {
    const ctx = await startTestServer({ randomDie: livelyDie(), aiDelayMs: 1, turnSeconds: 30 });
    const clients: TestClient[] = [];
    const stops: Array<() => void> = [];
    try {
      const started = await startPrivateMatch(ctx.url, { maxConsecutiveSixes: 0 }, undefined, 'arrow');
      clients.push(...started.clients);
      expect(started.room.ruleMode).toBe('arrow');
      expect(started.room.state?.ruleMode).toBe('arrow');
      const colors = ['red', 'green', 'yellow', 'blue'] as const;
      started.clients.forEach((client, index) => stops.push(startAutoPlayer(client, colors[index], 2)));

      const finished = await started.host.waitForRoom(
        (r) => r.status === 'finished' && r.state?.phase === 'finished',
        30_000,
      );
      stops.forEach((stop) => stop());
      const finalState = finished.state as GameState;

      // Every client receives the same authoritative final result.
      for (const client of started.clients) {
        const final = await client.waitForRoom(
          (r) => r.status === 'finished' && r.state?.gameId === finalState.gameId && r.state?.phase === 'finished',
          3000,
        );
        expect(final.ruleMode).toBe('arrow');
        expect(final.state?.ruleMode).toBe('arrow');
        expect(final.state?.tokens).toEqual(finalState.tokens);
        expect(final.state?.winnerTeam).toBe(finalState.winnerTeam);
        expect(final.state?.actionSeq).toBe(finalState.actionSeq);
      }

      // Server snapshots confirm genuine curved-arrow shortcut hops were executed as
      // authoritative moves (owner-only, exact pos 48 -> first home-lane cell 51).
      const shortcutMoves = started.host.rooms.flatMap((room) => {
        const action = room.state?.lastAction;
        return action && action.type === 'move' && (action.shortcuts?.length ?? 0) > 0 ? [action] : [];
      });
      expect(shortcutMoves.length).toBeGreaterThan(0);
      for (const action of shortcutMoves) {
        expect(action.shortcuts!.length).toBe(1);
        const hop = action.shortcuts![0];
        expect(hop.fromPos).toBe(48);
        expect(hop.toPos).toBe(51);
        expect(hop.toTrack).toBeNull();
        expect(hop.fromTrack).toBe((START_INDEX[action.color] + 48) % 52);
        expect(action.to).toBe(51);
        if ((action.from ?? -1) >= 0) {
          expect(action.path?.length).toBe((action.dice ?? 0) + (action.shortcuts?.length ?? 0));
        }
        expect(action.path?.at(-1)).toBe(action.to);
        // Skipped cells 49-50 are never walked through.
        expect(action.path).not.toContain(49);
        expect(action.path).not.toContain(50);
        expect(action.captured ?? []).toEqual([]);
      }

      // The finished match is recorded with its rule mode in profile history.
      const profileResponse = await fetch(`${ctx.url}/api/profiles/${started.host.profile.id}`);
      expect(profileResponse.status).toBe(200);
      const profile = (await profileResponse.json()) as ProfileResponse;
      expect(profile.history).toHaveLength(1);
      expect(profile.history[0]).toMatchObject({ id: finalState.gameId, mode: 'private', ruleMode: 'arrow' });

      // A rematch keeps Arrow Mode for the new game in the same room.
      for (const client of started.clients) expectOk(await client.emitAck('match:rematch'));
      const rematch = await started.host.waitForRoom(
        (r) => r.status === 'playing' && r.state !== null && r.state.gameId !== finalState.gameId,
        5000,
      );
      expect(rematch.ruleMode).toBe('arrow');
      expect(rematch.state?.ruleMode).toBe('arrow');
      expect(rematch.state?.tokens.every((token) => token.pos === -1)).toBe(true);
      // A rematch resets every per-turn counter/bonus field and starts fresh.
      expect(rematch.state?.consecutiveSixes).toBe(0);
      expect(rematch.state?.bonusReasons).toEqual([]);
      expect(rematch.state?.actionSeq).toBe(0);
      expect(rematch.state?.turnNumber).toBe(1);
      expect(rematch.state?.currentColor).toBe('red');
      expect(rematch.state?.phase).toBe('awaiting_roll');
      expect(rematch.state?.dice).toBeNull();
      expect(rematch.state?.lastAction).toBeNull();
    } finally {
      stops.forEach((stop) => stop());
      cleanup(clients);
      await ctx.server.close();
    }
  });
});
