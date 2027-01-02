import { describe, expect, it } from 'vitest';
import { ARROW_SHORTCUTS, type RoomSnapshot } from '@ludo/shared';
import {
  connectClient,
  expectError,
  expectOk,
  sleep,
  startPrivateMatch,
  startTestServer,
  waitFor,
  type TestClient,
} from './helpers';

function cleanup(clients: TestClient[]): void {
  for (const client of clients) client.disconnect();
}

/** Deterministic server die that returns each value in order. */
function scriptedDie(values: number[]): () => number {
  let index = 0;
  return () => {
    if (index >= values.length) throw new Error(`scripted die exhausted after ${values.length} rolls`);
    const value = values[index];
    index += 1;
    return value;
  };
}

/**
 * Red, Green and Yellow pass with a 1 (all tokens in base); Blue rolls eight
 * sixes to reach relative position 42, rolls 5 to reach 47, waits out the other
 * three passes, then rolls 1 to land exactly on Blue's curved arrow (48 -> 51).
 * The following 2 is Blue's arrow bonus roll.
 */
function arrowBonusDice(): number[] {
  return [1, 1, 1, ...Array.from({ length: 8 }, () => 6), 5, 1, 1, 1, 1, 2];
}

/**
 * Performs one roll from the known authoritative `before` sequence number,
 * follows it with the token move when the roll created a move phase, and
 * returns the resulting snapshot plus its sequence number.
 */
async function rollOnce(
  client: TestClient,
  tokenId: string | undefined,
  before: number,
): Promise<{ room: RoomSnapshot; seq: number }> {
  expectOk(await client.emitAck('match:roll'));
  let seq = before + 1;
  let room = await client.waitForRoom(
    (r) => r.state?.actionSeq === seq && r.state.lastAction?.type === 'roll',
    3000,
  );
  if (room.state?.phase === 'awaiting_move') {
    if (!tokenId) throw new Error('Test expected a legal move token id.');
    expectOk(await client.emitAck('match:move', { tokenId }));
    seq += 1;
    room = await client.waitForRoom(
      (r) => r.state?.actionSeq === seq && r.state.lastAction?.type === 'move',
      3000,
    );
  }
  return { room, seq };
}

async function driveToBlueArrowBonus(
  blue: TestClient,
  red: TestClient,
  green: TestClient,
  yellow: TestClient,
): Promise<RoomSnapshot> {
  let seq = 0;
  for (const passer of [red, green, yellow]) {
    const result = await rollOnce(passer, undefined, seq);
    seq = result.seq;
    expect(result.room.state?.phase).toBe('awaiting_roll');
  }
  for (let step = 0; step < 8; step += 1) {
    const result = await rollOnce(blue, 'blue-0', seq);
    seq = result.seq;
    const room = result.room;
    expect(room.state?.currentColor).toBe('blue');
    expect(room.state?.phase).toBe('awaiting_roll');
    expect(room.state?.bonusReasons).toEqual(['six']);
    expect(room.state?.consecutiveSixes).toBe(step + 1);
    expect(room.state?.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(step * 6);
  }
  const to47 = (await rollOnce(blue, 'blue-0', seq)).room;
  expect(to47.state?.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(47);
  expect(to47.state?.currentColor).toBe('red');
  expect(to47.state?.bonusReasons).toEqual([]);
  seq = to47.state!.actionSeq;
  for (const passer of [red, green, yellow]) {
    const result = await rollOnce(passer, undefined, seq);
    seq = result.seq;
    expect(result.room.state?.phase).toBe('awaiting_roll');
  }
  const arrow = (await rollOnce(blue, 'blue-0', seq)).room;
  expect(arrow.state?.currentColor).toBe('blue');
  expect(arrow.state?.phase).toBe('awaiting_roll');
  expect(arrow.state?.bonusReasons).toEqual(['arrow']);
  expect(arrow.state?.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(51);
  return arrow;
}

describe('server bonus-turn synchronization', () => {
  it('19. Multiplayer clients remain synchronized', async () => {
    const ctx = await startTestServer({ randomDie: scriptedDie(arrowBonusDice()), graceSeconds: 3 });
    const clients: TestClient[] = [];
    try {
      const started = await startPrivateMatch(ctx.url, { maxConsecutiveSixes: 0 }, undefined, 'arrow');
      clients.push(...started.clients);
      const [red, green, yellow, blue] = started.clients;
      expect(started.room.ruleMode).toBe('arrow');
      expect(started.room.state?.ruleMode).toBe('arrow');

      const arrowRoom = await driveToBlueArrowBonus(blue, red, green, yellow);
      const finalSeq = arrowRoom.state!.actionSeq;
      const blueArrow = ARROW_SHORTCUTS.find((s) => s.color === 'blue')!;
      expect(blueArrow).toBeDefined();

      // Every client sees the identical authoritative shortcut + pending arrow bonus.
      const snaps = await Promise.all(
        started.clients.map((c) => c.waitForRoom((r) => (r.state?.actionSeq ?? 0) === finalSeq, 4000)),
      );
      for (const snap of snaps) {
        expect(snap.state).toEqual(arrowRoom.state);
        expect(snap.ruleMode).toBe('arrow');
        expect(snap.state?.currentColor).toBe('blue');
        expect(snap.state?.phase).toBe('awaiting_roll');
        expect(snap.state?.bonusReasons).toEqual(['arrow']);
        expect(snap.state?.lastAction?.bonusReasons).toEqual(['arrow']);
        expect(snap.state?.consecutiveSixes).toBe(0);
        expect(snap.state?.turnNumber).toBe(8);
        expect(snap.state?.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(51);
        expect(snap.state?.lastAction).toMatchObject({
          type: 'move',
          color: 'blue',
          tokenId: 'blue-0',
          from: 47,
          to: 51,
          bonusReasons: ['arrow'],
          captured: [],
        });
        expect(snap.state?.lastAction?.shortcuts).toEqual([
          { fromTrack: blueArrow.fromTrack, toTrack: null, fromPos: 48, toPos: 51 },
        ]);
        expect(snap.state?.lastAction?.events).toContain('extra_roll');
        expect(snap.state?.lastAction?.events).not.toContain('capture');
      }

      // Pending bonus state never authorizes a move before the extra roll, and
      // non-active clients cannot roll or move.
      expectError(await blue.emitAck('match:move', { tokenId: 'blue-0' }), 'ROLL_FIRST');
      expectError(
        await blue.emitAck('match:move', {
          tokenId: 'blue-0',
          to: 56,
          bonusReasons: ['arrow'],
          shortcuts: [{ fromTrack: 0, toTrack: null, fromPos: 48, toPos: 51 }],
        }),
        'ROLL_FIRST',
      );
      expectError(await red.emitAck('match:roll'), 'NOT_YOUR_TURN');
      expectError(await red.emitAck('match:move', { tokenId: 'red-0' }), 'NOT_YOUR_TURN');

      // Blue takes the authorized bonus roll (die 2), then sends a spoofed move payload.
      // The server ignores claimed destinations/shortcuts/bonuses and resolves only the
      // legal engine move, consuming the bonus and passing the turn to Red.
      expectOk(await blue.emitAck('match:roll'));
      const rolled = await blue.waitForRoom((r) => (r.state?.actionSeq ?? 0) === finalSeq + 1, 3000);
      expect(rolled.state?.currentColor).toBe('blue');
      expect(rolled.state?.dice).toBe(2);
      expect(rolled.state?.phase).toBe('awaiting_move');
      expect(rolled.state?.bonusReasons).toEqual([]);
      expect(rolled.state?.legalMoves).toHaveLength(1);
      expect(rolled.state?.legalMoves[0]).toMatchObject({ tokenId: 'blue-0', from: 51, to: 53, shortcuts: [] });

      expectOk(
        await blue.emitAck('match:move', {
          tokenId: 'blue-0',
          to: 56,
          captured: ['red-0'],
          bonusReasons: ['arrow'],
          shortcuts: [{ fromTrack: 0, toTrack: null, fromPos: 48, toPos: 51 }],
        }),
      );
      const afterSpoof = await blue.waitForRoom((r) => (r.state?.actionSeq ?? 0) === finalSeq + 2, 3000);
      expect(afterSpoof.state?.currentColor).toBe('red');
      expect(afterSpoof.state?.phase).toBe('awaiting_roll');
      expect(afterSpoof.state?.bonusReasons).toEqual([]);
      expect(afterSpoof.state?.consecutiveSixes).toBe(0);
      expect(afterSpoof.state?.turnNumber).toBe(9);
      expect(afterSpoof.state?.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(53);
      expect(afterSpoof.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(-1);
      expect(afterSpoof.state?.lastAction).toMatchObject({
        type: 'move',
        color: 'blue',
        tokenId: 'blue-0',
        from: 51,
        to: 53,
        captured: [],
        bonusReasons: [],
      });
      expect(afterSpoof.state?.lastAction?.shortcuts).toEqual([]);
      expect(afterSpoof.state?.lastAction?.events).not.toContain('capture');
      expect(afterSpoof.state?.lastAction?.events).not.toContain('extra_roll');

      const synced = await Promise.all(
        started.clients.map((c) => c.waitForRoom((r) => (r.state?.actionSeq ?? 0) === finalSeq + 2, 4000)),
      );
      for (const snap of synced) expect(snap.state).toEqual(afterSpoof.state);
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('20. Reconnection preserves pending bonus rolls', async () => {
    const ctx = await startTestServer({ randomDie: scriptedDie(arrowBonusDice()), graceSeconds: 3 });
    const clients: TestClient[] = [];
    let blueReconnected: TestClient | null = null;
    try {
      const started = await startPrivateMatch(ctx.url, { maxConsecutiveSixes: 0 }, undefined, 'arrow');
      clients.push(...started.clients);
      const [red, green, yellow, blue] = started.clients;
      const code = started.room.code;

      const arrowRoom = await driveToBlueArrowBonus(blue, red, green, yellow);
      const pendingState = arrowRoom.state!;
      expect(pendingState.currentColor).toBe('blue');
      expect(pendingState.phase).toBe('awaiting_roll');
      expect(pendingState.dice).toBeNull();
      expect(pendingState.bonusReasons).toEqual(['arrow']);
      expect(pendingState.lastAction?.bonusReasons).toEqual(['arrow']);

      // Blue drops while the arrow bonus roll is pending: the match pauses and preserves state.
      blue.disconnect();
      const paused = await red.waitForRoom((r) => r.paused === true && r.pausedBy.includes('blue'), 2000);
      expect(paused.state?.bonusReasons).toEqual(['arrow']);
      expect(paused.state?.currentColor).toBe('blue');
      expect(paused.state?.phase).toBe('awaiting_roll');
      expect(paused.state?.actionSeq).toBe(pendingState.actionSeq);
      expectError(await red.emitAck('match:roll'), 'MATCH_PAUSED');

      // A fresh socket with Blue's profile restores the full pending-bonus state.
      blueReconnected = await connectClient(ctx.url, blue.profile);
      clients.push(blueReconnected);
      const restored = await waitFor(() => blueReconnected!.restored[0] ?? null, 2000, 'restored room');
      expect(restored.code).toBe(code);
      expect(restored.paused).toBe(false);
      expect(restored.ruleMode).toBe('arrow');
      expect(restored.state).toEqual(pendingState);
      expect(restored.state?.bonusReasons).toEqual(['arrow']);
      expect(restored.state?.lastAction?.bonusReasons).toEqual(['arrow']);
      expect(restored.state?.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(51);

      const unpaused = await red.waitForRoom(
        (r) => r.paused === false && r.seats[3]?.connected === true,
        2000,
      );
      expect(unpaused.state).toEqual(pendingState);

      // The reconnected player can immediately spend the preserved bonus roll (die 2).
      const seqBefore = pendingState.actionSeq;
      expectOk(await blueReconnected.emitAck('match:roll'));
      const bonusRoll = await blueReconnected.waitForRoom(
        (r) => (r.state?.actionSeq ?? 0) === seqBefore + 1,
        3000,
      );
      expect(bonusRoll.state?.currentColor).toBe('blue');
      expect(bonusRoll.state?.dice).toBe(2);
      expect(bonusRoll.state?.phase).toBe('awaiting_move');
      expect(bonusRoll.state?.bonusReasons).toEqual([]);

      expectOk(await blueReconnected.emitAck('match:move', { tokenId: 'blue-0' }));
      const bonusMove = await blueReconnected.waitForRoom(
        (r) => (r.state?.actionSeq ?? 0) === seqBefore + 2,
        3000,
      );
      expect(bonusMove.state?.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(53);
      expect(bonusMove.state?.currentColor).toBe('red');
      expect(bonusMove.state?.bonusReasons).toEqual([]);
      expect(bonusMove.state?.consecutiveSixes).toBe(0);

      const others = await Promise.all(
        [red, green, yellow].map((c) =>
          c.waitForRoom((r) => (r.state?.actionSeq ?? 0) === seqBefore + 2, 3000),
        ),
      );
      for (const snap of [bonusMove, ...others]) expect(snap.state).toEqual(bonusMove.state);
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('keeps consecutive-six counters independent per player and synced across clients', async () => {
    const ctx = await startTestServer({ randomDie: scriptedDie([6, 1, 6]) });
    const clients: TestClient[] = [];
    try {
      const started = await startPrivateMatch(ctx.url);
      clients.push(...started.clients);
      const [red, green, yellow, blue] = started.clients;

      // Red: six unlock + bonus roll, then 1 moves and passes the turn.
      const redFirst = (await rollOnce(red, 'red-0', 0)).room;
      expect(redFirst.state?.currentColor).toBe('red');
      expect(redFirst.state?.consecutiveSixes).toBe(1);
      expect(redFirst.state?.bonusReasons).toEqual(['six']);
      const redTurnEnd = (await rollOnce(red, 'red-0', redFirst.state!.actionSeq)).room;
      expect(redTurnEnd.state?.currentColor).toBe('green');
      expect(redTurnEnd.state?.consecutiveSixes).toBe(0);
      expect(redTurnEnd.state?.bonusReasons).toEqual([]);
      expect(redTurnEnd.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(1);

      // Green's own streak starts at 1 (not 2 from Red), with a pending bonus synced everywhere.
      const greenSix = (await rollOnce(green, 'green-0', redTurnEnd.state!.actionSeq)).room;
      expect(greenSix.state?.currentColor).toBe('green');
      expect(greenSix.state?.consecutiveSixes).toBe(1);
      expect(greenSix.state?.bonusReasons).toEqual(['six']);
      expect(greenSix.state?.turnNumber).toBe(2);
      expect(greenSix.state?.tokens.find((t) => t.id === 'green-0')?.pos).toBe(0);

      const seq = greenSix.state!.actionSeq;
      const all = await Promise.all(
        started.clients.map((c) => c.waitForRoom((r) => (r.state?.actionSeq ?? 0) === seq, 3000)),
      );
      for (const snap of all) {
        expect(snap.state).toEqual(greenSix.state);
        expect(snap.state?.consecutiveSixes).toBe(1);
        expect(snap.state?.bonusReasons).toEqual(['six']);
      }
      expectError(await red.emitAck('match:roll'), 'NOT_YOUR_TURN');
      expectError(await blue.emitAck('match:move', { tokenId: 'green-0' }), 'NOT_YOUR_TURN');
      await sleep(20);
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });
});
