import { describe, expect, it } from 'vitest';
import {
  alwaysSix,
  expectOk,
  sleep,
  startOnlineMatch,
  startPrivateMatch,
  startTestServer,
  waitFor,
  type TestClient,
} from './helpers';

function cleanup(clients: TestClient[]): void {
  for (const client of clients) client.disconnect();
}

describe('server turn timers', () => {
  it('auto-rolls and auto-moves an idle player when six is not required to enter', async () => {
    const ctx = await startTestServer({ randomDie: () => 1, turnSeconds: 0.14, graceSeconds: 5 });
    const clients: TestClient[] = [];
    try {
      const started = await startPrivateMatch(ctx.url, { sixToEnter: false });
      clients.push(...started.clients);
      const [red, green] = started.clients;

      const moved = await waitFor(
        () => {
          for (const room of red.rooms) {
            const state = room.state;
            if (state && state.actionSeq >= 2 && state.currentColor === 'green') return room;
          }
          return null;
        },
        3000,
        'auto-played first turn',
      );
      const state = moved.state!;
      expect(state.actionSeq).toBe(2);
      expect(state.currentColor).toBe('green');
      expect(state.phase).toBe('awaiting_roll');
      expect(state.turnNumber).toBe(2);
      // With sixToEnter off, a 1 released a token onto the start square.
      expect(state.tokens.filter((t) => t.color === 'red' && t.pos === 0)).toHaveLength(1);
      expect(state.tokens.filter((t) => t.color === 'red' && t.pos > 0)).toHaveLength(0);
      // The roll snapshot was broadcast before the move snapshot.
      const rollSnapshot = red.rooms.find((room) => room.state?.actionSeq === 1);
      expect(rollSnapshot?.state?.phase).toBe('awaiting_move');
      expect(rollSnapshot?.state?.dice).toBe(1);
      expect(green.latest()).not.toBeNull();
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('plays a whole auto turn (six, move, six, move, third six forfeit) in one timeout', async () => {
    const ctx = await startTestServer({ randomDie: alwaysSix, turnSeconds: 0.14, graceSeconds: 5 });
    const clients: TestClient[] = [];
    try {
      const { clients: four } = await startPrivateMatch(ctx.url);
      clients.push(...four);
      const [red] = four;

      const forfeit = await waitFor(
        () => {
          for (const room of red.rooms) {
            const state = room.state;
            if (state && state.actionSeq === 5) return room;
          }
          return null;
        },
        3000,
        'auto-played triple six turn',
      );
      const state = forfeit.state!;
      expect(state.currentColor).toBe('green');
      expect(state.phase).toBe('awaiting_roll');
      expect(state.turnNumber).toBe(2);
      expect(state.consecutiveSixes).toBe(0);
      expect(state.lastAction).toMatchObject({ seq: 5, type: 'roll', color: 'red', dice: 6 });
      expect(state.lastAction?.events).toContain('three_sixes');
      // Two sixes were used: either two tokens entered or one token advanced.
      const progressed = state.tokens.filter((t) => t.color === 'red' && t.pos > -1);
      expect(progressed.length).toBeGreaterThanOrEqual(1);
      expect(state.tokens.filter((t) => t.color === 'red' && t.pos === 56)).toHaveLength(0);

      // Every intermediate snapshot was broadcast in order.
      for (let seq = 1; seq <= 5; seq += 1) {
        expect(red.rooms.some((room) => room.state?.actionSeq === seq)).toBe(true);
      }
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });

  it('resets the turn deadline after a human action and then auto-plays the move phase', async () => {
    const ctx = await startTestServer({ randomDie: alwaysSix, turnSeconds: 0.4, graceSeconds: 5 });
    const clients: TestClient[] = [];
    try {
      const started = await startOnlineMatch(ctx.url);
      clients.push(...started.clients);
      const [red, green] = started.clients;
      const initial = started.room;
      const firstDeadline = initial.turnDeadline!;

      // Roll manually well before the deadline.
      const ack = await red.emitAck('match:roll');
      expect(ack.ok).toBe(true);
      const rolled = await red.waitForRoom((r) => r.state?.actionSeq === 1, 1000);
      expect(rolled.state?.phase).toBe('awaiting_move');
      expect(rolled.turnDeadline).not.toBeNull();
      expect(rolled.turnDeadline!).toBeGreaterThan(firstDeadline);
      expect(rolled.turnDeadline! - rolled.serverNow).toBeGreaterThan(250);

      // The pending move must not be auto-played before the fresh deadline (0.25s < 0.4s).
      await sleep(240);
      expect(green.latest()?.state?.actionSeq).toBe(1);
      expect(green.latest()?.state?.phase).toBe('awaiting_move');

      // After the deadline the server completes the turn automatically.
      const advanced = await waitFor(
        () => {
          for (let index = red.rooms.length - 1; index >= 0; index -= 1) {
            const room = red.rooms[index];
            const state = room.state;
            if (state && state.actionSeq === 5 && state.currentColor === 'green' && state.phase === 'awaiting_roll') {
              return room;
            }
          }
          return null;
        },
        3000,
        'auto-move after deadline',
      );
      const state = advanced.state!;
      // Red rolled 6 (entered), kept the bonus roll, rolled 6 again, moved, then the third six forfeited.
      expect(state.actionSeq).toBe(5);
      expect(state.tokens.some((t) => t.color === 'red' && t.pos > -1)).toBe(true);
      expect(state.consecutiveSixes).toBe(0);
      expect(state.currentColor).toBe('green');
      expect(state.turnNumber).toBe(2);
    } finally {
      cleanup(clients);
      await ctx.server.close();
    }
  });
});
