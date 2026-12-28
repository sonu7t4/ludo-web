import { RULE_MODE_LABEL, TEAMS, type Color, type Difficulty, type GameMode, type TeamId } from '@ludo/shared';

export { RULE_MODE_LABEL };

export const MODE_LABEL: Record<GameMode, string> = {
  online: 'Online 2v2',
  private: 'Private Room',
  ai: 'Vs Computer',
  local: 'Pass & Play',
  practice: 'Practice',
};

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

export const DIFFICULTY_DESCRIPTION: Record<Difficulty, string> = {
  easy: 'Relaxed bots that make looser choices — great for learning.',
  medium: 'Balanced bots that capture, advance and defend sensibly.',
  hard: 'Sharp bots that punish exposed tokens and chase every advantage.',
};

export const COLOR_LABEL: Record<Color, string> = {
  red: 'Red',
  green: 'Green',
  yellow: 'Yellow',
  blue: 'Blue',
};

export const COLOR_HEX: Record<Color, string> = {
  red: '#ff4d6d',
  green: '#18c47c',
  yellow: '#ffc531',
  blue: '#3d8bff',
};

export const COLOR_DARK_HEX: Record<Color, string> = {
  red: '#c9184a',
  green: '#0b8a56',
  yellow: '#d18b00',
  blue: '#1f5fd6',
};

export const COLOR_SOFT_HEX: Record<Color, string> = {
  red: '#ffe1e7',
  green: '#d9f8ea',
  yellow: '#fff3cc',
  blue: '#dfeaff',
};

/** Player-facing label for an internal team: the two individual colors, e.g. "Red + Yellow". */
export function teamColorLabel(team: TeamId): string {
  const entry = TEAMS[team];
  return entry ? entry.colors.map((color) => COLOR_LABEL[color]).join(' + ') : '';
}

/** The teammate of a color in the fixed 2v2 team structure. */
export function teammateColor(color: Color): Color {
  const team = color === 'red' || color === 'yellow' ? 1 : 2;
  const colors = TEAMS[team].colors;
  return colors[0] === color ? colors[1] : colors[0];
}

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Math.max(0, Date.now() - t);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(iso);
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}
