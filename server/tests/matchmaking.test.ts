import { describe, expect, it } from 'vitest';
import type { GameState, MatchHistoryEntry, ProfileResponse, RoomSnapshot } from '@ludo/shared';
import {
  alwaysSix,
  connectClient,
  connectFour,
  expectError,
  expectOk,
  livelyDie,
  makeProfile,
  sleep,
  startAutoPlayer,
  startOnlineMatch,
  startPrivateMatch,
  startTestServer,
  waitFor,
  type TestClient,
} from './helpers';

function cleanup(clients: TestClient[]): void {
  for (const client of clients) client.disconnect();
}

describe('online 2v2 matchmaking + authoritative match flow', () => {
  it('queue broadcasts, dedupes, handles leaves and seats four players in order', async () => {
    const ctx = await startTestServer();
    const clients = await connectFour(ctx.url);
    const [a, b, c, d] = clients;
    try {
      expectOk(await a.emitAck('queue:join', { profile: a.profile }));
      await waitFor(() => a.queueUpdates.at(-1)?.count === 1, 2000, 'queue count 1');

      expectOk(await b.emitAck('queue:join', { profile: b.profile }));
      await waitFor(() => b.queueUpdates.at(-1)?.count === 2, 2000, 'queue count 2');
      // Every connected client receives queue updates, even before joining. Deliveries to
      // different sockets are independent, so wait for this client's own copy of the broadcast.
      await waitFor(
        () => c.queueUpdates.at(-1)?.count === 2,
        2000,
        'queue count 2 broadcast to waiting client',
      );
      expect(c.queueUpdates.at(-1)).toEqual({ count: 2, needed: 4 });

      // Duplicate queue:join for the same profile must not add a second seat.
      expectOk(await a.emitAck('queue:join', { profile: a.profile }));
      await sleep(60);
      expect(a.queueUpdates.at(-1)?.count).toBe(2);

      expectOk(await b.emitAck('queue:leave'));
      await waitFor(() => a.queueUpdates.at(-1)?.count === 1, 2000, 'queue count back to 1');
      expectOk(await b.emitAck('queue:join', { profile: b.profile }));
      await waitFor(() => a.queueUpdates.at(-1)?.count === 2, 2000, 'queue count 2 again');

      expectOk(await c.emitAck('queue:join', { profile: c.profile }));
      await waitFor(() => a.queueUpdates.at(-1)?.count === 3, 2000, 'queue count 3');

      expectOk(await d.emitAck('queue:join', { profile: d.profile }));
      const room = await a.waitForRoom((r) => r.status === 'playing' && r.state !== null, 3000);
      await waitFor(() => a.queueUpdates.at(-1)?.count === 0, 2000, 'queue drained');

      expect(room.mode).toBe('online');
      expect(room.ruleMode).toBe('classic');
      expect(room.code).toMatch(/^[A-Z0-9]{6}$/);
      expect(room.seats.map((seat) => seat?.profileId)).toEqual([a, b, c, d].map((x) => x.profile.id));
      expect(room.seats.map((seat) => seat?.color)).toEqual(['red', 'green', 'yellow', 'blue']);
      expect(room.hostId).toBe(a.profile.id);
      expect(room.seats[0]?.isHost).toBe(true);
      expect(room.seats[1]?.isHost).toBe(false);
      expect(room.rules).toMatchObject({ sixToEnter: true, maxConsecutiveSixes: 3, safeCells: true });

      const state = room.state as GameState;
      expect(state.mode).toBe('online');
      expect(state.ruleMode).toBe('classic');
      expect(state.currentColor).toBe('red');
      expect(state.phase).toBe('awaiting_roll');
      expect(state.tokens).toHaveLength(16);
      expect(state.tokens.every((token) => token.pos === -1)).toBe(true);
      expect(state.players.map((p) => p.profileId)).toEqual([a, b, c, d].map((x) => x.profile.id));
      expect(state.players.every((p) => !p.isAI)).toBe(true);
      expect(room.turnDeadline).toBeGreaterThan(room.serverNow);
      expect(room.paused).toBe(false);

      for (const client of [b, c, d]) {
        const seen = await client.waitForRoom((r) => r.state?.gameId === state.gameId, 2000);
        expect(seen.code).toBe(room.code);
      }
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('rejects invalid actions, off-turn moves, illegal tokens and duplicate rolls', async () => {
    const ctx = await startTestServer({ randomDie: alwaysSix });
    const extra: TestClient[] = [];
    let clients: TestClient[] = [];
    try {
      const started = await startPrivateMatch(ctx.url);
      clients = started.clients; // [red, green, yellow, blue]
      const [red, green, yellow, blue] = clients;
      const outsider = await connectClient(ctx.url, makeProfile('Outsider'));
      extra.push(outsider);

      // Not this player's turn yet.
      expectError(await green.emitAck('match:roll'), 'NOT_YOUR_TURN');
      expectError(await green.emitAck('match:move', { tokenId: 'green-0' }), 'NOT_YOUR_TURN');
      expectError(await outsider.emitAck('match:roll'), 'NOT_IN_MATCH');
      expectError(await outsider.emitAck('match:move', { tokenId: 'red-0' }), 'NOT_IN_MATCH');
      expectError(await outsider.emitAck('match:emote', { id: 'fire' }), 'NOT_IN_ROOM');

      // Can't roll+move in one shot: a move before rolling is rejected.
      expectError(await red.emitAck('match:move', { tokenId: 'red-0' }), 'ROLL_FIRST');

      // Emotes: valid ids broadcast with colour + name, invalid and spammy ones rejected.
      expectOk(await red.emitAck('match:emote', { id: 'fire' }));
      const emote = await waitFor(() => green.emotes[0], 2000, 'emote broadcast');
      expect(emote.id).toBe('fire');
      expect(emote.color).toBe('red');
      expect(emote.name).toBe(red.profile.username);
      expect(blue.emotes.some((e) => e.id === 'fire')).toBe(true);
      expect(outsider.emotes).toHaveLength(0);
      expectError(await red.emitAck('match:emote', { id: 'fire' }), 'RATE_LIMITED');
      expectError(await green.emitAck('match:emote', { id: 'not-an-emote' }), 'INVALID_EMOTE');
      expectError(await green.emitAck('match:emote', { id: 7 }), 'INVALID_EMOTE');

      // First roll (deterministic 6): four base tokens can enter at position 0.
      expectOk(await red.emitAck('match:roll'));
      const afterRoll = await red.waitForRoom((r) => r.state?.actionSeq === 1, 2000);
      expect(afterRoll.state?.phase).toBe('awaiting_move');
      expect(afterRoll.state?.dice).toBe(6);
      expect(afterRoll.state?.legalMoves).toHaveLength(4);
      expect(afterRoll.state?.legalMoves.every((m) => m.from === -1 && m.to === 0)).toBe(true);

      // Duplicate roll, bogus moves and moves by other players are rejected without changing state.
      expectError(await red.emitAck('match:roll'), 'ALREADY_ROLLED');
      expectError(await red.emitAck('match:move'), 'ILLEGAL_MOVE');
      expectError(await red.emitAck('match:move', { tokenId: 'green-0' }), 'ILLEGAL_MOVE');
      expectError(await red.emitAck('match:move', { tokenId: 'red-0-missing' }), 'ILLEGAL_MOVE');
      expectError(await green.emitAck('match:move', { tokenId: 'red-0' }), 'NOT_YOUR_TURN');
      await sleep(50);
      expect(red.latest()?.state?.actionSeq).toBe(1);
      expect(red.latest()?.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(-1);

      // Legal move: red-0 enters on its start square, a 6 grants a bonus roll.
      expectOk(await red.emitAck('match:move', { tokenId: 'red-0' }));
      const afterMove1 = await green.waitForRoom((r) => r.state?.actionSeq === 2, 2000);
      expect(afterMove1.state?.phase).toBe('awaiting_roll');
      expect(afterMove1.state?.currentColor).toBe('red');
      expect(afterMove1.state?.turnNumber).toBe(1);
      expect(afterMove1.state?.consecutiveSixes).toBe(1);
      expect(afterMove1.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(0);

      // Second six + move.
      expectOk(await red.emitAck('match:roll'));
      await red.waitForRoom((r) => r.state?.actionSeq === 3, 2000);
      expect(red.latest()?.state?.phase).toBe('awaiting_move');
      expectOk(await red.emitAck('match:move', { tokenId: 'red-0' }));
      const afterMove2 = await blue.waitForRoom((r) => r.state?.actionSeq === 4, 2000);
      expect(afterMove2.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(6);
      expect(afterMove2.state?.currentColor).toBe('red');
      expect(afterMove2.state?.consecutiveSixes).toBe(2);

      // Third consecutive six forfeits the whole turn before any move is made.
      expectOk(await red.emitAck('match:roll'));
      const afterForfeit = await yellow.waitForRoom((r) => r.state?.actionSeq === 5, 2000);
      expect(afterForfeit.state?.currentColor).toBe('green');
      expect(afterForfeit.state?.phase).toBe('awaiting_roll');
      expect(afterForfeit.state?.consecutiveSixes).toBe(0);
      expect(afterForfeit.state?.dice).toBeNull();
      expect(afterForfeit.state?.turnNumber).toBe(2);
      expect(afterForfeit.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(6);

      // Green can now act; yellow/blue still can't.
      expectError(await yellow.emitAck('match:roll'), 'NOT_YOUR_TURN');
      expectOk(await green.emitAck('match:roll'));
      const greenRoll = await green.waitForRoom((r) => r.state?.actionSeq === 6, 2000);
      expect(greenRoll.state?.currentColor).toBe('green');
      expect(greenRoll.state?.phase).toBe('awaiting_move');
      expectOk(await green.emitAck('match:move', { tokenId: 'green-0' }));
      const greenMove = await green.waitForRoom((r) => r.state?.actionSeq === 7, 2000);
      expect(greenMove.state?.tokens.find((t) => t.id === 'green-0')?.pos).toBe(0);
      expect(greenMove.state?.currentColor).toBe('green');
      expect(greenMove.state?.turnNumber).toBe(2);

      // While in an active match, this profile cannot queue or create another room.
      expectError(await red.emitAck('queue:join', { profile: red.profile }), 'ALREADY_IN_ROOM');
      expectError(await red.emitAck('room:create', { profile: red.profile }), 'ALREADY_IN_ROOM');
      expectError(
        await outsider.emitAck('room:join', { code: started.room.code, profile: outsider.profile }),
        'ROOM_IN_PROGRESS',
      );
    } finally {
      cleanup([...clients, ...extra]);
      await ctx.server.close();
    }
  });

  it('plays a complete online 2v2 match, records stats/history and supports rematch', async () => {
    const ctx = await startTestServer({ randomDie: livelyDie(), aiDelayMs: 15, turnSeconds: 30 });
    let clients: TestClient[] = [];
    const stops: Array<() => void> = [];
    try {
      const started = await startOnlineMatch(ctx.url);
      clients = started.clients;
      const initial = started.room;
      const colors = ['red', 'green', 'yellow', 'blue'] as const;
      clients.forEach((client, index) => stops.push(startAutoPlayer(client, colors[index], 3)));

      const finished = await clients[0].waitForRoom(
        (r) => r.status === 'finished' && r.state?.phase === 'finished',
        25_000,
      );
      stops.forEach((stop) => stop());

      const state = finished.state as GameState;
      expect(state.winnerTeam === 1 || state.winnerTeam === 2).toBe(true);
      expect(typeof state.finishedAt).toBe('number');
      expect(finished.finishedAt).toBe(state.finishedAt);
      expect(state.actionSeq).toBeGreaterThan(20);
      expect(finished.turnDeadline).toBeNull();

      const winner = state.winnerTeam as 1 | 2;
      const winningColors = winner === 1 ? ['red', 'yellow'] : ['green', 'blue'];
      const team1Home = state.tokens.filter((t) => t.pos === 56 && (t.color === 'red' || t.color === 'yellow')).length;
      const team2Home = state.tokens.filter((t) => t.pos === 56 && (t.color === 'green' || t.color === 'blue')).length;
      expect(winner === 1 ? team1Home : team2Home).toBe(8);
      expect(winner === 1 ? team2Home : team1Home).toBeLessThan(8);
      for (const color of winningColors) {
        expect(state.tokens.filter((t) => t.color === color && t.pos === 56)).toHaveLength(4);
      }

      // Every client received the finished snapshot.
      for (const client of clients) {
        const last = await client.waitForRoom((r) => r.status === 'finished' && r.state?.phase === 'finished', 3000);
        expect(last.state?.gameId).toBe(initial.state?.gameId);
      }

      // Profile stats + history are persisted before the finish broadcast goes out.
      const profiles: ProfileResponse[] = [];
      for (const client of clients) {
        const response = await fetch(`${ctx.url}/api/profiles/${client.profile.id}`);
        expect(response.status).toBe(200);
        profiles.push((await response.json()) as ProfileResponse);
      }
      let wins = 0;
      let losses = 0;
      clients.forEach((client, index) => {
        const profile = profiles[index];
        const team = index === 0 || index === 2 ? 1 : 2;
        const won = team === winner;
        expect(profile.stats.games).toBe(1);
        expect(profile.stats.wins).toBe(won ? 1 : 0);
        expect(profile.stats.losses).toBe(won ? 0 : 1);
        expect(profile.stats.winRate).toBe(won ? 100 : 0);
        expect(profile.stats.tokensHome).toBeGreaterThanOrEqual(0);
        expect(profile.history).toHaveLength(1);
        const entry: MatchHistoryEntry = profile.history[0];
        expect(entry.id).toBe(state.gameId);
        expect(entry.mode).toBe('online');
        expect(entry.ruleMode).toBe('classic');
        expect(entry.roomCode).toBe(initial.code);
        expect(entry.team).toBe(team);
        expect(entry.won).toBe(won);
        expect(entry.teamScores).toEqual({
          team1: team1Home,
          team2: team2Home,
        });
        expect(entry.players).toHaveLength(4);
        expect(entry.players.filter((p) => p.isYou)).toHaveLength(1);
        expect(entry.players.find((p) => p.isYou)?.color).toBe(['red', 'green', 'yellow', 'blue'][index]);
        wins += profile.stats.wins;
        losses += profile.stats.losses;
      });
      expect(wins).toBe(2);
      expect(losses).toBe(2);

      // Rematch requires every connected player (and rejects double votes).
      const [a, b, c, d] = clients;
      for (const client of [a, b, c]) {
        expectOk(await client.emitAck('match:rematch'));
      }
      const pending = await a.waitForRoom((r) => r.status === 'finished' && r.rematchVotes.length === 3, 2000);
      expect(pending.rematchVotes.sort()).toEqual([a, b, c].map((x) => x.profile.id).sort());
      expectError(await a.emitAck('match:rematch'), 'ALREADY_VOTED');

      expectOk(await d.emitAck('match:rematch'));
      const rematch = await a.waitForRoom(
        (r) => r.status === 'playing' && r.state !== null && r.state.gameId !== state.gameId,
        3000,
      );
      await b.waitForRoom((r) => r.state?.gameId === rematch.state?.gameId && r.status === 'playing', 2000);
      expect(rematch.rematchVotes).toEqual([]);
      expect(rematch.finishedAt).toBeNull();
      expect(rematch.state?.phase).toBe('awaiting_roll');
      expect(rematch.state?.actionSeq).toBe(0);
      expect(rematch.state?.tokens.every((t) => t.pos === -1)).toBe(true);
      expect(rematch.state?.currentColor).toBe('red');
      expect(rematch.seats.map((s) => s?.profileId)).toEqual(clients.map((x) => x.profile.id));
      expect(rematch.paused).toBe(false);

      // Rematch is rejected while a match is still running.
      expectError(await a.emitAck('match:rematch'), 'REMATCH_NOT_AVAILABLE');
    } finally {
      stops.forEach((stop) => stop());
      cleanup(clients);
      await ctx.server.close();
    }
  });
});
