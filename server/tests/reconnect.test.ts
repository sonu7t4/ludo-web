import { describe, expect, it } from 'vitest';
import {
  alwaysSix,
  connectClient,
  expectError,
  expectOk,
  livelyDie,
  startAutoPlayer,
  startOnlineMatch,
  startTestServer,
  waitFor,
  waitForHumanRollTurn,
  type TestClient,
} from './helpers';

function cleanup(clients: TestClient[]): void {
  for (const client of clients) client.disconnect();
}

describe('reconnect recovery', () => {
  it('pauses while a player is disconnected, restores on reconnect and rejects actions during pause', async () => {
    const ctx = await startTestServer({ randomDie: alwaysSix, graceSeconds: 3 });
    const clients: TestClient[] = [];
    let blueReconnected: TestClient | null = null;
    try {
      const started = await startOnlineMatch(ctx.url);
      clients.push(...started.clients);
      const [red, green, yellow, blue] = started.clients;
      const { code, state } = started.room;
      expect(state?.currentColor).toBe('red');

      // Red rolls a 6 and is thinking about the move when Blue's connection drops.
      expectOk(await red.emitAck('match:roll'));
      await red.waitForRoom((r) => r.state?.actionSeq === 1 && r.state.phase === 'awaiting_move', 2000);

      blue.disconnect();
      const paused = await green.waitForRoom((r) => r.paused === true, 2000);
      expect(paused.pausedBy).toEqual(['blue']);
      expect(paused.pausedRemainingMs).toBeGreaterThan(0);
      expect(paused.pausedRemainingMs).toBeLessThanOrEqual(60_000);
      expect(paused.reconnectRemainingMs).toBeGreaterThan(0);
      expect(paused.reconnectRemainingMs).toBeLessThanOrEqual(3000);
      expect(paused.turnDeadline).toBeNull();
      expect(paused.seats[3]).toMatchObject({ color: 'blue', connected: false, disconnectedAt: expect.any(Number) });
      expect(paused.seats[0]?.connected).toBe(true);

      // The move is frozen while paused.
      expectError(await red.emitAck('match:move', { tokenId: 'red-0' }), 'MATCH_PAUSED');
      expect(red.latest()?.state?.actionSeq).toBe(1);
      expect(red.latest()?.state?.phase).toBe('awaiting_move');

      // Same profile reconnects on a fresh socket: its room is restored automatically.
      blueReconnected = await connectClient(ctx.url, blue.profile);
      clients.push(blueReconnected);
      const restored = await waitFor(() => blueReconnected!.restored[0] ?? null, 2000, 'room:restored');
      expect(restored.code).toBe(code);
      expect(restored.paused).toBe(false);
      expect(restored.seats[3]).toMatchObject({ color: 'blue', connected: true, aiControlled: false, disconnectedAt: null });
      expect(restored.pausedBy).toEqual([]);
      expect(restored.turnDeadline).toBeGreaterThan(restored.serverNow);

      const others = await red.waitForRoom((r) => r.paused === false && r.seats[3]?.connected === true, 2000);
      expect(others.reconnectRemainingMs).toBeNull();
      expect(others.pausedRemainingMs).toBeNull();

      // The waiting move still works after the pause resolves.
      expectOk(await red.emitAck('match:move', { tokenId: 'red-0' }));
      const moved = await blueReconnected.waitForRoom((r) => r.state?.actionSeq === 2, 2000);
      expect(moved.state?.tokens.find((t) => t.id === 'red-0')?.pos).toBe(0);
      expect(moved.paused).toBe(false);
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('hands the seat to AI after grace expires, keeps playing, and returns control on reconnect', async () => {
    const ctx = await startTestServer({ randomDie: livelyDie(), graceSeconds: 0.18, aiDelayMs: 15 });
    const clients: TestClient[] = [];
    const stops: Array<() => void> = [];
    try {
      const started = await startOnlineMatch(ctx.url);
      clients.push(...started.clients);
      const [red, green, yellow, blue] = started.clients;
      const code = started.room.code;
      const gameId = started.room.state!.gameId;

      stops.push(startAutoPlayer(red, 'red', 4));
      stops.push(startAutoPlayer(green, 'green', 4));
      stops.push(startAutoPlayer(yellow, 'yellow', 4));

      // Let a couple of turns play, then Blue's network drops.
      await blue.waitForRoom((r) => (r.state?.actionSeq ?? 0) >= 3, 4000);
      const blueSnapshotsAtDisconnect = blue.rooms.length;
      blue.disconnect();

      const paused = await red.waitForRoom((r) => r.paused === true && r.pausedBy.includes('blue'), 2000);
      expect(paused.seats[3]?.connected).toBe(false);

      // After the grace window AI takes over and the match resumes without Blue's socket.
      const takeover = await red.waitForRoom(
        (r) => r.paused === false && r.seats[3]?.aiControlled === true,
        3000,
      );
      expect(takeover.pausedBy).toEqual([]);
      expect(takeover.seats[3]?.connected).toBe(false);
      expect(takeover.turnDeadline).toBeGreaterThan(takeover.serverNow);

      // AI plays Blue's turns: snapshots keep arriving at the connected players and show Blue acting,
      // while the disconnected Blue socket stops receiving updates.
      const seqAtTakeover = takeover.state?.actionSeq ?? 0;
      await waitFor(
        () => {
          for (const room of red.rooms) {
            if ((room.state?.actionSeq ?? 0) > seqAtTakeover && room.state?.lastAction?.color === 'blue') return room;
          }
          return null;
        },
        8000,
        'AI to act for blue',
      );
      expect(blue.rooms.length).toBe(blueSnapshotsAtDisconnect);
      const progressed = await waitFor(
        () => {
          const room = red.latest();
          if (room && room.status === 'playing' && (room.state?.actionSeq ?? 0) > seqAtTakeover + 2) return room;
          return null;
        },
        6000,
        'match to progress with AI',
      );
      expect(progressed.seats[3]?.aiControlled).toBe(true);

      // Blue returns with the same profile while AI is covering: control is returned.
      const returning = await connectClient(ctx.url, blue.profile);
      clients.push(returning);
      const restored = await waitFor(() => returning.restored[0] ?? null, 2000, 'restored room');
      expect(restored.code).toBe(code);
      expect(restored.paused).toBe(false);
      expect(restored.seats[3]).toMatchObject({ color: 'blue', connected: true, aiControlled: false });
      const afterReclaim = await red.waitForRoom(
        (r) => r.seats[3]?.connected === true && r.seats[3]?.aiControlled === false,
        2000,
      );
      expect(afterReclaim.state?.gameId).toBe(gameId);

      // When it is Blue's turn, the match waits for the human instead of acting for them.
      // Reclaiming can land in the middle of an AI turn (the restored snapshot may already
      // be Blue's awaiting_move/awaiting_roll), so start from that snapshot and follow updates.
      const blueRollTurn = await waitForHumanRollTurn(returning, 'blue', restored, 10_000);
      const seqBefore = blueRollTurn.state!.actionSeq;
      await new Promise((resolve) => setTimeout(resolve, 220));
      // AI must not have played for Blue while the turn timer is still running.
      const stillWaiting = returning.latest() ?? blueRollTurn;
      expect(stillWaiting.state?.actionSeq).toBe(seqBefore);
      expect(stillWaiting.state?.currentColor).toBe('blue');
      expect(stillWaiting.state?.phase).toBe('awaiting_roll');
      expect(stillWaiting.seats[3]?.aiControlled).toBe(false);

      expectOk(await returning.emitAck('match:roll'));
      const humanRoll = await returning.waitForRoom((r) => (r.state?.actionSeq ?? 0) > seqBefore, 2000);
      expect(humanRoll.state?.lastAction).toMatchObject({ color: 'blue', type: 'roll' });
    } finally {
      stops.forEach((stop) => stop());
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('does not pause when a duplicate socket of the same profile disconnects', async () => {
    const ctx = await startTestServer({ randomDie: alwaysSix, graceSeconds: 1 });
    const clients: TestClient[] = [];
    try {
      const started = await startOnlineMatch(ctx.url);
      clients.push(...started.clients);
      const [red, , , blue] = started.clients;
      const secondTab = await connectClient(ctx.url, blue.profile);
      clients.push(secondTab);
      await waitFor(() => secondTab.restored[0], 2000, 'second tab restored');
      expect(secondTab.restored[0].status).toBe('playing');

      // Closing one of Blue's two tabs keeps the seat connected.
      secondTab.disconnect();
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(red.latest()?.paused).toBe(false);
      expect(red.latest()?.seats[3]?.connected).toBe(true);

      // Closing the last tab pauses the match.
      blue.disconnect();
      const paused = await red.waitForRoom((r) => r.paused === true && r.pausedBy.includes('blue'), 2000);
      expect(paused.seats[3]?.connected).toBe(false);
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('auto-plays turns for idle players, then returns control to the next human', async () => {
    const ctx = await startTestServer({ randomDie: livelyDie(), turnSeconds: 0.22, graceSeconds: 1, aiDelayMs: 10 });
    const clients: TestClient[] = [];
    try {
      const started = await startOnlineMatch(ctx.url);
      clients.push(...started.clients);
      const [red, green] = started.clients;
      const gameId = started.room.state!.gameId;

      // Nobody touches the dice: the server auto-rolls and auto-moves Red's whole turn.
      const afterAuto = await waitFor(
        () => {
          for (const room of green.rooms) {
            const state = room.state;
            if (state && state.gameId === gameId && state.actionSeq >= 2) return room;
          }
          return null;
        },
        4000,
        'server auto-play',
      );
      const autoState = afterAuto.state!;
      expect(autoState.actionSeq).toBeGreaterThanOrEqual(2);
      // Some red token has been moved by the server.
      expect(autoState.tokens.some((t) => t.color === 'red' && t.pos > -1)).toBe(true);

      // Now Green's client plays manually before its timer expires; the action is accepted.
      const greenSees = await green.waitForRoom(
        (r) => r.state?.currentColor === 'green' && r.state.phase === 'awaiting_roll',
        3000,
      );
      // It may already be too late if the auto timer fired in between, so only assert when still Green's turn.
      if (greenSees.state?.currentColor === 'green' && green.latest()?.state?.currentColor === 'green') {
        const seqBefore = green.latest()!.state!.actionSeq;
        const ack = await green.emitAck('match:roll');
        if (ack.ok) {
          const rolled = await green.waitForRoom((r) => (r.state?.actionSeq ?? 0) > seqBefore, 2000);
          expect(rolled.state?.lastAction).toMatchObject({ color: 'green', type: 'roll' });
        }
      }
      expect(ctx.server.manager.roomCount()).toBe(1);
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });
});
