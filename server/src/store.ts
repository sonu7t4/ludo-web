import type {
  FinishedMatchRecord,
  MatchHistoryEntry,
  ProfileIdentity,
  ProfileResponse,
  ProfileStats,
} from '@ludo/shared';

export interface StoredProfile {
  id: string;
  username: string;
  avatar: string;
  createdAt: string;
  updatedAt: string;
}

/** Persistence boundary used by the HTTP API and RoomManager. */
export interface GameStore {
  readonly kind: 'postgres' | 'memory';
  init(): Promise<void>;
  upsertProfile(input: { id: string; username: string; avatar: string }): Promise<ProfileResponse>;
  getProfile(id: string): Promise<ProfileResponse | null>;
  /** Persists a finished match and its per-player rows. Must be idempotent by `record.id`. */
  recordMatch(record: FinishedMatchRecord): Promise<void>;
  close(): Promise<void>;
}

export const PROFILE_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;

export function isValidProfileId(value: unknown): value is string {
  return typeof value === 'string' && PROFILE_ID_PATTERN.test(value);
}

/** Strips markup/control characters and bounds the name to 18 visible characters. */
export function normalizeUsername(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const bounded = Array.from(cleaned).slice(0, 18).join('').trim();
  return bounded || 'Nova';
}

export function normalizeAvatar(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return '🦊';
  return Array.from(value).slice(0, 8).join('');
}

export function normalizeIdentity(input: unknown, fallbackId?: string): ProfileIdentity {
  const source = (input ?? {}) as Partial<ProfileIdentity>;
  const id = isValidProfileId(source.id) ? source.id : fallbackId;
  if (!isValidProfileId(id)) throw new Error('A valid profile id is required.');
  return {
    id,
    username: normalizeUsername(source.username),
    avatar: normalizeAvatar(source.avatar),
  };
}

/** Builds the public profile payload (stats + newest-first match history) from raw records. */
export function buildProfileResponse(profile: StoredProfile, allMatches: FinishedMatchRecord[]): ProfileResponse {
  const mine = allMatches
    .filter((match) => match.players.some((player) => player.profileId === profile.id))
    .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));

  let wins = 0;
  let captures = 0;
  let tokensHome = 0;
  for (const match of mine) {
    const player = match.players.find((p) => p.profileId === profile.id);
    if (!player) continue;
    if (player.won) wins += 1;
    captures += player.captures;
    tokensHome += player.tokensHome;
  }
  const games = mine.length;
  const stats: ProfileStats = {
    games,
    wins,
    losses: games - wins,
    winRate: games > 0 ? Math.round((wins / games) * 100) : 0,
    captures,
    tokensHome,
  };

  const history: MatchHistoryEntry[] = mine.slice(0, 20).map((match) => {
    const player = match.players.find((p) => p.profileId === profile.id)!;
    return {
      id: match.id,
      mode: match.mode,
      ...(match.ruleMode ? { ruleMode: match.ruleMode } : {}),
      roomCode: match.roomCode,
      team: player.team,
      won: player.won,
      teamScores: match.teamScores,
      durationSeconds: match.durationSeconds,
      playedAt: match.endedAt,
      players: match.players.map((p) => ({
        color: p.color,
        name: p.username,
        avatar: p.avatar,
        tokensHome: p.tokensHome,
        isYou: p.profileId === profile.id,
      })),
    };
  });

  return {
    id: profile.id,
    username: profile.username,
    avatar: profile.avatar,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
    stats,
    history,
  };
}

/** In-memory store used for tests, local development without PostgreSQL and as a fallback. */
export class MemoryStore implements GameStore {
  readonly kind = 'memory' as const;
  private profiles = new Map<string, StoredProfile>();
  private matches = new Map<string, FinishedMatchRecord>();

  async init(): Promise<void> {
    /* nothing to initialise */
  }

  async upsertProfile(input: { id: string; username: string; avatar: string }): Promise<ProfileResponse> {
    const now = new Date().toISOString();
    const existing = this.profiles.get(input.id);
    const profile: StoredProfile = {
      id: input.id,
      username: normalizeUsername(input.username),
      avatar: normalizeAvatar(input.avatar),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.profiles.set(input.id, profile);
    return buildProfileResponse(profile, [...this.matches.values()]);
  }

  async getProfile(id: string): Promise<ProfileResponse | null> {
    const profile = this.profiles.get(id);
    if (!profile) return null;
    return buildProfileResponse(profile, [...this.matches.values()]);
  }

  async recordMatch(record: FinishedMatchRecord): Promise<void> {
    if (this.matches.has(record.id)) return;
    this.matches.set(record.id, JSON.parse(JSON.stringify(record)) as FinishedMatchRecord);
  }

  async close(): Promise<void> {
    /* nothing to close */
  }
}
