import { Pool } from 'pg';
import type { Color, FinishedMatchRecord, ProfileResponse, RoomMode, RuleSet, TeamId } from '@ludo/shared';
import {
  buildProfileResponse,
  normalizeAvatar,
  normalizeUsername,
  type GameStore,
  type StoredProfile,
} from './store';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  avatar TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('online', 'private')),
  room_code TEXT NOT NULL,
  rules JSONB NOT NULL,
  winning_team INTEGER NOT NULL,
  team1_score INTEGER NOT NULL,
  team2_score INTEGER NOT NULL,
  duration_seconds INTEGER NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL,
  seat INTEGER NOT NULL,
  color TEXT NOT NULL,
  team INTEGER NOT NULL,
  username TEXT NOT NULL,
  avatar TEXT NOT NULL,
  won BOOLEAN NOT NULL,
  tokens_home INTEGER NOT NULL,
  captures INTEGER NOT NULL,
  disconnected BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (match_id, profile_id)
);

CREATE INDEX IF NOT EXISTS idx_match_players_profile ON match_players (profile_id);
CREATE INDEX IF NOT EXISTS idx_matches_ended_at ON matches (ended_at DESC);
`;

const UPSERT_PROFILE = `
INSERT INTO profiles (id, username, avatar)
VALUES ($1, $2, $3)
ON CONFLICT (id) DO UPDATE
  SET username = EXCLUDED.username,
      avatar = EXCLUDED.avatar,
      updated_at = now()
RETURNING id, username, avatar, created_at, updated_at
`;

const STATS_SQL = `
SELECT
  COUNT(*)::int AS games,
  COALESCE(SUM(CASE WHEN won THEN 1 ELSE 0 END), 0)::int AS wins,
  COALESCE(SUM(captures), 0)::int AS captures,
  COALESCE(SUM(tokens_home), 0)::int AS tokens_home
FROM match_players
WHERE profile_id = $1
`;

const HISTORY_SQL = `
SELECT m.id, m.mode, m.room_code, m.rules, m.winning_team, m.team1_score, m.team2_score,
       m.duration_seconds, m.started_at, m.ended_at
FROM matches m
JOIN match_players mp ON mp.match_id = m.id
WHERE mp.profile_id = $1
ORDER BY m.ended_at DESC
LIMIT 20
`;

const PLAYERS_SQL = `
SELECT match_id, profile_id, seat, color, team, username, avatar, won, tokens_home, captures, disconnected
FROM match_players
WHERE match_id = ANY($1::text[])
ORDER BY match_id, seat ASC
`;

const INSERT_MATCH = `
INSERT INTO matches (id, mode, room_code, rules, winning_team, team1_score, team2_score, duration_seconds, started_at, ended_at)
VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10)
ON CONFLICT (id) DO NOTHING
RETURNING id
`;

const INSERT_PLAYER = `
INSERT INTO match_players (match_id, profile_id, seat, color, team, username, avatar, won, tokens_home, captures, disconnected)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
`;

interface ProfileRow {
  id: string;
  username: string;
  avatar: string;
  created_at: Date | string;
  updated_at: Date | string;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toStoredProfile(row: ProfileRow): StoredProfile {
  return {
    id: row.id,
    username: row.username,
    avatar: row.avatar,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** PostgreSQL-backed store. Creates its own tables on init (idempotent). */
export class PostgresStore implements GameStore {
  readonly kind = 'postgres' as const;
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
    });
    // Avoid crashing the process if an idle client encounters a network error.
    this.pool.on('error', () => {
      /* handled per-query */
    });
  }

  async init(): Promise<void> {
    await this.pool.query(SCHEMA);
  }

  async upsertProfile(input: { id: string; username: string; avatar: string }): Promise<ProfileResponse> {
    const username = normalizeUsername(input.username);
    const avatar = normalizeAvatar(input.avatar);
    const result = await this.pool.query<ProfileRow>(UPSERT_PROFILE, [input.id, username, avatar]);
    return this.hydrate(toStoredProfile(result.rows[0]));
  }

  async getProfile(id: string): Promise<ProfileResponse | null> {
    const result = await this.pool.query<ProfileRow>(
      `SELECT id, username, avatar, created_at, updated_at FROM profiles WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    if (!row) return null;
    return this.hydrate(toStoredProfile(row));
  }

  private async hydrate(profile: StoredProfile): Promise<ProfileResponse> {
    const [statsResult, historyResult] = await Promise.all([
      this.pool.query<{ games: number; wins: number; captures: number; tokens_home: number }>(STATS_SQL, [profile.id]),
      this.pool.query<{
        id: string;
        mode: RoomMode;
        room_code: string;
        rules: RuleSet;
        winning_team: TeamId;
        team1_score: number;
        team2_score: number;
        duration_seconds: number;
        started_at: Date | string;
        ended_at: Date | string;
      }>(HISTORY_SQL, [profile.id]),
    ]);

    const historyRows = historyResult.rows;
    const ids = historyRows.map((row) => row.id);
    const playersByMatch = new Map<string, FinishedMatchRecord['players']>();

    if (ids.length > 0) {
      const playersResult = await this.pool.query<{
        match_id: string;
        profile_id: string;
        seat: number;
        color: Color;
        team: TeamId;
        username: string;
        avatar: string;
        won: boolean;
        tokens_home: number;
        captures: number;
        disconnected: boolean;
      }>(PLAYERS_SQL, [ids]);
      for (const row of playersResult.rows) {
        const list = playersByMatch.get(row.match_id) ?? [];
        list.push({
          profileId: row.profile_id,
          seat: row.seat,
          color: row.color,
          team: row.team,
          username: row.username,
          avatar: row.avatar,
          won: row.won,
          tokensHome: row.tokens_home,
          captures: row.captures,
          disconnected: row.disconnected,
        });
        playersByMatch.set(row.match_id, list);
      }
    }

    const records: FinishedMatchRecord[] = historyRows.map((row) => ({
      id: row.id,
      mode: row.mode,
      roomCode: row.room_code,
      rules: row.rules,
      winningTeam: row.winning_team,
      teamScores: { team1: row.team1_score, team2: row.team2_score },
      durationSeconds: row.duration_seconds,
      startedAt: iso(row.started_at),
      endedAt: iso(row.ended_at),
      players: playersByMatch.get(row.id) ?? [],
    }));

    const response = buildProfileResponse(profile, records);
    const statsRow = statsResult.rows[0] ?? { games: 0, wins: 0, captures: 0, tokens_home: 0 };
    const games = statsRow.games;
    const wins = statsRow.wins;
    response.stats = {
      games,
      wins,
      losses: games - wins,
      winRate: games > 0 ? Math.round((wins / games) * 100) : 0,
      captures: statsRow.captures,
      tokensHome: statsRow.tokens_home,
    };
    return response;
  }

  async recordMatch(record: FinishedMatchRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(INSERT_MATCH, [
        record.id,
        record.mode,
        record.roomCode,
        JSON.stringify(record.rules),
        record.winningTeam,
        record.teamScores.team1,
        record.teamScores.team2,
        Math.max(0, Math.round(record.durationSeconds)),
        record.startedAt,
        record.endedAt,
      ]);
      if (inserted.rowCount === 0) {
        await client.query('ROLLBACK');
        return;
      }
      for (let index = 0; index < record.players.length; index += 1) {
        const player = record.players[index];
        await client.query(INSERT_PLAYER, [
          record.id,
          player.profileId,
          player.seat ?? index,
          player.color,
          player.team,
          normalizeUsername(player.username),
          normalizeAvatar(player.avatar),
          player.won,
          player.tokensHome,
          player.captures,
          player.disconnected,
        ]);
      }
      await client.query('COMMIT');
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore rollback failure */
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
