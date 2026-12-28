import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import type { FinishedMatchRecord, ProfileResponse } from '@ludo/shared';
import { PostgresStore } from '../src/postgres';

/**
 * Real PostgreSQL integration test. Runs only when TEST_DATABASE_URL is provided:
 *   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:55432/ludo_nova npm run test -w server
 */
const connectionString = process.env.TEST_DATABASE_URL;
const describePg = connectionString ? describe : describe.skip;

function makeRecord(
  id: string,
  roomCode: string,
  winnerTeam: 1 | 2,
  endedAt: string,
  players: Array<{ id: string; color: 'red' | 'green' | 'yellow' | 'blue'; team: 1 | 2; tokensHome: number; captures: number }>,
): FinishedMatchRecord {
  return {
    id,
    mode: 'online',
    roomCode,
    rules: {
      sixToEnter: true,
      sixGrantsExtraTurn: true,
      maxConsecutiveSixes: 3,
      captureGrantsExtraTurn: true,
      exactRollToFinish: true,
      safeCells: true,
    },
    winningTeam: winnerTeam,
    teamScores: { team1: winnerTeam === 1 ? 8 : 3, team2: winnerTeam === 2 ? 8 : 2 },
    durationSeconds: 321,
    startedAt: new Date(Date.parse(endedAt) - 321_000).toISOString(),
    endedAt,
    players: players.map((player, seat) => ({
      profileId: player.id,
      seat,
      color: player.color,
      team: player.team,
      username: `Name-${seat}`,
      avatar: '🦊',
      won: winnerTeam === player.team,
      tokensHome: player.tokensHome,
      captures: player.captures,
      disconnected: false,
    })),
  };
}

describePg('PostgresStore (live database)', () => {
  const run = Date.now().toString(36);
  const ids = [`pg-a-${run}`, `pg-b-${run}`, `pg-c-${run}`];
  const matchIds = [`pg-match-1-${run}`, `pg-match-2-${run}`];
  let store: PostgresStore;
  let pool: Pool;

  beforeAll(async () => {
    store = new PostgresStore(connectionString!);
    await store.init();
    // init() is idempotent and can be called twice safely.
    await store.init();
    pool = new Pool({ connectionString: connectionString! });
    await pool.query('DELETE FROM matches WHERE id = ANY($1::text[])', [matchIds]);
    await pool.query('DELETE FROM profiles WHERE id = ANY($1::text[])', [ids]);
  });

  afterAll(async () => {
    if (pool) {
      await pool.query('DELETE FROM matches WHERE id = ANY($1::text[])', [matchIds]);
      await pool.query('DELETE FROM profiles WHERE id = ANY($1::text[])', [ids]);
      await pool.end();
    }
    if (store) await store.close();
  });

  it('persists profiles, stats, history and is idempotent for repeated match writes', async () => {
    const [a, b, c] = ids;
    const initial = await store.upsertProfile({ id: a, username: '  Alpha  ', avatar: '🦊' });
    expect(initial).toMatchObject({ id: a, username: 'Alpha', avatar: '🦊' });
    expect(initial.stats.games).toBe(0);
    expect(await store.getProfile('pg-missing-profile')).toBeNull();

    await store.upsertProfile({ id: b, username: 'Bravo', avatar: '🐼' });
    await store.upsertProfile({ id: c, username: 'Charlie', avatar: '🦉' });

    const first = makeRecord(
      matchIds[0],
      'ABC123',
      1,
      '2026-01-01T12:00:00.000Z',
      [
        { id: a, color: 'red', team: 1, tokensHome: 4, captures: 2 },
        { id: b, color: 'green', team: 2, tokensHome: 2, captures: 1 },
        { id: c, color: 'yellow', team: 1, tokensHome: 4, captures: 3 },
      ],
    );
    const second = makeRecord(
      matchIds[1],
      'XYZ789',
      2,
      '2026-01-02T12:00:00.000Z',
      [
        { id: a, color: 'red', team: 1, tokensHome: 1, captures: 0 },
        { id: b, color: 'green', team: 2, tokensHome: 4, captures: 4 },
        { id: c, color: 'yellow', team: 1, tokensHome: 0, captures: 1 },
      ],
    );

    await store.recordMatch(first);
    await store.recordMatch(first); // duplicate must be ignored
    await store.recordMatch(second);

    const profileA = (await store.getProfile(a)) as ProfileResponse;
    expect(profileA.stats).toEqual({
      games: 2,
      wins: 1,
      losses: 1,
      winRate: 50,
      captures: 2,
      tokensHome: 5,
    });
    expect(profileA.history).toHaveLength(2);
    expect(profileA.history[0].id).toBe(matchIds[1]);
    expect(profileA.history[0]).toMatchObject({
      mode: 'online',
      roomCode: 'XYZ789',
      team: 1,
      won: false,
      teamScores: { team1: 3, team2: 8 },
      durationSeconds: 321,
      playedAt: '2026-01-02T12:00:00.000Z',
    });
    expect(profileA.history[0].players).toHaveLength(3);
    expect(profileA.history[0].players.filter((p) => p.isYou)).toHaveLength(1);
    expect(profileA.history[0].players.find((p) => p.isYou)).toMatchObject({
      color: 'red',
      name: 'Name-0',
      tokensHome: 1,
    });
    expect(profileA.history[1]).toMatchObject({ id: matchIds[0], won: true, roomCode: 'ABC123' });

    const profileB = (await store.getProfile(b)) as ProfileResponse;
    expect(profileB.stats).toMatchObject({ games: 2, wins: 1, losses: 1, winRate: 50, captures: 5, tokensHome: 6 });

    const updated = await store.upsertProfile({ id: a, username: 'Alpha Prime', avatar: '🐯' });
    expect(updated).toMatchObject({ id: a, username: 'Alpha Prime', avatar: '🐯' });
    expect(updated.createdAt).toBe(profileA.createdAt);
    expect(updated.stats).toEqual(profileA.stats);

    // Raw rows exist with the expected relational links.
    const matchRows = await pool.query<{ count: string }>('SELECT COUNT(*) FROM match_players WHERE match_id = ANY($1::text[])', [matchIds]);
    expect(Number(matchRows.rows[0].count)).toBe(6);
  });
});
