import { AVATARS, type Color, type Difficulty, type RuleMode, type RuleSet } from '@ludo/shared';

const KEYS = {
  profile: 'ludo-nova.profile.v1',
  settings: 'ludo-nova.settings.v1',
  offlineStats: 'ludo-nova.offline-stats.v1',
  sessionRoom: 'ludo-nova.session-room.v1',
} as const;

export interface LocalProfile {
  id: string;
  username: string;
  avatar: string;
}

export interface AppSettings {
  sound: boolean;
  music: boolean;
  theme: 'dark' | 'light';
  hints: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  sound: true,
  music: false,
  theme: 'dark',
  hints: true,
};

export interface OfflineHistoryEntry {
  id: string;
  mode: 'ai' | 'practice' | 'local';
  ruleMode?: RuleMode;
  difficulty?: Difficulty;
  won?: boolean;
  humanColor?: Color;
  teamScores: { team1: number; team2: number };
  durationSeconds: number;
  playedAt: string;
}

export interface OfflineStats {
  games: number;
  wins: number;
  losses: number;
  history: OfflineHistoryEntry[];
}

export const EMPTY_OFFLINE_STATS: OfflineStats = { games: 0, wins: 0, losses: 0, history: [] };

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as object) } as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be full or disabled; the game still works in memory */
  }
}

export function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

export function sanitizeUsername(input: string): string {
  return input.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim().slice(0, 18);
}

function randomDefaultProfile(): LocalProfile {
  const digits = Math.floor(1000 + Math.random() * 9000);
  const avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
  return { id: makeId(), username: `Nova${digits}`, avatar };
}

export function loadProfile(): LocalProfile {
  try {
    const raw = localStorage.getItem(KEYS.profile);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalProfile>;
      if (parsed && typeof parsed.id === 'string' && parsed.id.length >= 8) {
        return {
          id: parsed.id,
          username: sanitizeUsername(String(parsed.username ?? '')) || `Nova${Math.floor(1000 + Math.random() * 9000)}`,
          avatar: AVATARS.includes(parsed.avatar as (typeof AVATARS)[number]) ? String(parsed.avatar) : AVATARS[0],
        };
      }
    }
  } catch {
    /* create a fresh profile below */
  }
  const fresh = randomDefaultProfile();
  saveProfile(fresh);
  return fresh;
}

export function saveProfile(profile: LocalProfile): void {
  writeJson(KEYS.profile, profile);
}

export function loadSettings(): AppSettings {
  const raw = readJson<Partial<AppSettings>>(KEYS.settings, DEFAULT_SETTINGS);
  return {
    sound: typeof raw.sound === 'boolean' ? raw.sound : true,
    music: typeof raw.music === 'boolean' ? raw.music : false,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    hints: typeof raw.hints === 'boolean' ? raw.hints : true,
  };
}

export function saveSettings(settings: AppSettings): void {
  writeJson(KEYS.settings, settings);
}

export function loadOfflineStats(): OfflineStats {
  const raw = readJson<Partial<OfflineStats>>(KEYS.offlineStats, EMPTY_OFFLINE_STATS);
  return {
    games: Number.isFinite(raw.games) ? Number(raw.games) : 0,
    wins: Number.isFinite(raw.wins) ? Number(raw.wins) : 0,
    losses: Number.isFinite(raw.losses) ? Number(raw.losses) : 0,
    history: Array.isArray(raw.history) ? raw.history.slice(0, 30) : [],
  };
}

/** Records a completed offline Vs Computer match. */
export function recordOfflineResult(entry: Omit<OfflineHistoryEntry, 'id' | 'playedAt'>): OfflineStats {
  const current = loadOfflineStats();
  const next: OfflineStats = {
    games: current.games + 1,
    wins: current.wins + (entry.won ? 1 : 0),
    losses: current.losses + (entry.won ? 0 : 1),
    history: [
      { ...entry, id: makeId(), playedAt: new Date().toISOString() },
      ...current.history,
    ].slice(0, 30),
  };
  writeJson(KEYS.offlineStats, next);
  return next;
}

export function saveSessionRoom(code: string | null): void {
  try {
    if (code) sessionStorage.setItem(KEYS.sessionRoom, code);
    else sessionStorage.removeItem(KEYS.sessionRoom);
  } catch {
    /* ignore */
  }
}

export function loadSessionRoom(): string | null {
  try {
    return sessionStorage.getItem(KEYS.sessionRoom);
  } catch {
    return null;
  }
}

export function rulesToSummary(rules: RuleSet): string[] {
  const lines: string[] = [];
  lines.push(rules.sixToEnter ? 'A 6 releases a token from base' : 'Any roll can release a token');
  lines.push(rules.sixGrantsExtraTurn ? 'A 6 grants another roll' : 'A 6 does not grant another roll');
  lines.push(
    rules.maxConsecutiveSixes > 0
      ? `${rules.maxConsecutiveSixes} sixes in a row forfeit the turn`
      : 'Unlimited consecutive sixes allowed',
  );
  lines.push(rules.captureGrantsExtraTurn ? 'Captures grant a bonus roll' : 'Captures do not grant a bonus roll');
  lines.push(rules.exactRollToFinish ? 'Exact roll required to finish' : 'Overshooting is allowed to finish');
  lines.push(rules.safeCells ? 'Stars and colored starts are safe' : 'Only home lanes and base are safe');
  return lines;
}

export function ruleModeToSummary(ruleMode: RuleMode): string {
  return ruleMode === 'arrow'
    ? 'Arrow shortcuts into each player\'s home lane with an extra roll (4 curved arrows)'
    : 'Classic board — no arrow shortcuts';
}
