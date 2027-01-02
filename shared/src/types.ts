/** Shared domain types used by the engine, server and browser client. */

export type Color = 'red' | 'green' | 'yellow' | 'blue';
export type TeamId = 1 | 2;
export type Difficulty = 'easy' | 'medium' | 'hard';
export type GameMode = 'online' | 'private' | 'ai' | 'local' | 'practice';
export type RuleMode = 'classic' | 'arrow';
export type GamePhase = 'awaiting_roll' | 'awaiting_move' | 'finished';

/**
 * Explicit reasons an action can grant an extra roll. Keeping reasons separate
 * lets rules, state sync and UI copy distinguish a six bonus from an Arrow Mode
 * shortcut bonus (or multiple reasons occurring on the same action).
 * `finish` is reserved for a finishing bonus rule; no RuleSet flag enables one today.
 */
export type BonusReason = 'six' | 'capture' | 'finish' | 'arrow';

export const RULE_MODES: readonly RuleMode[] = ['classic', 'arrow'] as const;
export const DEFAULT_RULE_MODE: RuleMode = 'classic';

/** Player-facing names for the two rule sets (orthogonal to the play mode). */
export const RULE_MODE_LABEL: Record<RuleMode, string> = {
  classic: 'Classic',
  arrow: 'Arrow',
};

export const COLORS: readonly Color[] = ['red', 'green', 'yellow', 'blue'] as const;

/** Turn order around the board: Red → Green → Yellow → Blue. */
export const TURN_ORDER: readonly Color[] = COLORS;

/** Teammates sit opposite each other. */
export const TEAM_OF: Record<Color, TeamId> = {
  red: 1,
  yellow: 1,
  green: 2,
  blue: 2,
};

/** Internal team structure: Red + Yellow (team 1) and Green + Blue (team 2). */
export const TEAMS: Record<TeamId, { colors: [Color, Color] }> = {
  1: { colors: ['red', 'yellow'] },
  2: { colors: ['green', 'blue'] },
};

export const COLOR_LABEL: Record<Color, string> = {
  red: 'Red',
  green: 'Green',
  yellow: 'Yellow',
  blue: 'Blue',
};

export function getTeamForColor(color: Color): TeamId {
  return TEAM_OF[color];
}

export function getTeammate(color: Color): Color {
  return color === 'red' ? 'yellow' : color === 'yellow' ? 'red' : color === 'green' ? 'blue' : 'green';
}

export function getOpponents(color: Color): Color[] {
  const team = TEAM_OF[color];
  return COLORS.filter((c) => TEAM_OF[c] !== team);
}

/** Configurable house rules. The engine reads every one of these. */
export interface RuleSet {
  /** A token needs a six to leave the base. */
  sixToEnter: boolean;
  /** Rolling a six grants another roll. */
  sixGrantsExtraTurn: boolean;
  /** Consecutive sixes that forfeit the turn. 0 disables the limit. */
  maxConsecutiveSixes: number;
  /** Capturing at least one opponent token grants another roll. */
  captureGrantsExtraTurn: boolean;
  /** A token must land exactly on home; otherwise overshooting is illegal. */
  exactRollToFinish: boolean;
  /** Colored start squares and star squares protect tokens from capture. */
  safeCells: boolean;
}

export const DEFAULT_RULES: RuleSet = {
  sixToEnter: true,
  sixGrantsExtraTurn: true,
  maxConsecutiveSixes: 3,
  captureGrantsExtraTurn: true,
  exactRollToFinish: true,
  safeCells: true,
};

export const RULE_FIELD_LIMITS = {
  maxConsecutiveSixes: [0, 2, 3, 4] as readonly number[],
};

export const AVATARS = [
  '🦊',
  '🐼',
  '🐯',
  '🐸',
  '🦉',
  '🐙',
  '🦄',
  '🐝',
  '🦁',
  '🐨',
  '🐵',
  '🐳',
  '🦖',
  '🐺',
  '🐰',
  '🦋',
] as const;

export const AI_NAMES: Record<Color, string> = {
  red: 'Rex',
  green: 'Mint',
  yellow: 'Zest',
  blue: 'Blu',
};

export interface PlayerConfig {
  color: Color;
  name: string;
  avatar: string;
  team: TeamId;
  isAI: boolean;
  difficulty?: Difficulty;
  /** Present only for online seats. */
  profileId?: string;
}

export interface TokenState {
  id: string;
  color: Color;
  index: number;
  /**
   * -1 = in base
   * 0..50 = steps along the 52-cell main track
   * 51..55 = the five colored home-lane cells
   * 56 = finished in the center home triangle
   */
  pos: number;
}

/** One shortcut jump applied after the dice steps (Arrow Mode only). */
export interface ShortcutHop {
  /** Main-track index of the arrow cell the token landed on. */
  fromTrack: number;
  /** Main-track destination index, or null when the arrow drops the token into the owner's home lane. */
  toTrack: number | null;
  /** Token position (relative to the mover's start) before the jump. */
  fromPos: number;
  /** Token position after the jump. */
  toPos: number;
}

export interface LegalMove {
  tokenId: string;
  from: number;
  /** Final resting position after the dice steps and any Arrow Mode shortcuts. */
  to: number;
  captures: string[];
  finishes: boolean;
  /**
   * Positions visited in order for animation: each dice step, followed by the
   * destination of every shortcut hop. Never empty.
   */
  path: number[];
  /** Shortcut hops triggered after the dice steps; empty in Classic mode. */
  shortcuts: ShortcutHop[];
}

export interface GameConfig {
  mode: GameMode;
  /** Rule set to play: Classic (default) or Arrow Mode. */
  ruleMode?: RuleMode;
  rules?: Partial<RuleSet>;
  players: PlayerConfig[];
  startingColor?: Color;
  startedAt?: number;
  gameId?: string;
}

export type GameEventType =
  | 'move_required'
  | 'no_moves'
  | 'extra_roll'
  | 'turn_changed'
  | 'three_sixes'
  | 'capture'
  | 'home'
  | 'all_home'
  | 'win';

export interface ActionLog {
  seq: number;
  type: 'roll' | 'move';
  color: Color;
  dice?: number;
  tokenId?: string;
  from?: number;
  to?: number;
  /** Positions visited in order (dice steps then shortcut hops), when a move was applied. */
  path?: number[];
  /** Shortcut hops used by this move (Arrow Mode). */
  shortcuts?: ShortcutHop[];
  captured?: string[];
  legalCount?: number;
  /** Extra-roll reasons granted by this action (empty when the turn passed). */
  bonusReasons?: BonusReason[];
  events: GameEventType[];
}

export interface GameState {
  version: 1;
  gameId: string;
  mode: GameMode;
  ruleMode: RuleMode;
  rules: RuleSet;
  players: PlayerConfig[];
  tokens: TokenState[];
  currentColor: Color;
  phase: GamePhase;
  dice: number | null;
  legalMoves: LegalMove[];
  consecutiveSixes: number;
  /**
   * Reasons the active player currently has a pending bonus roll (non-empty while
   * awaiting_roll after a bonus was earned). Empty for a fresh turn, while moving,
   * after the bonus roll has been taken, and when the game is finished.
   */
  bonusReasons: BonusReason[];
  /** Increments each time the active player changes (extra rolls keep the same turn number). */
  turnNumber: number;
  winnerTeam: TeamId | null;
  winnerColor: Color | null;
  actionSeq: number;
  lastAction: ActionLog | null;
  startedAt: number;
  finishedAt: number | null;
}

export const FINISHED_POS = 56;
export const LAST_TRACK_POS = 50;
export const FIRST_HOME_LANE_POS = 51;
export const BASE_POS = -1;

export interface MoveResult {
  state: GameState;
  move: LegalMove;
  capturedTokens: TokenState[];
  extraRoll: boolean;
  bonusReasons: BonusReason[];
  playerFinishedAll: boolean;
}

export interface RollResult {
  state: GameState;
  legalMoves: LegalMove[];
  forfeited: boolean;
  autoPassed: boolean;
  extraRoll: boolean;
  bonusReasons: BonusReason[];
}

export interface EmoteDefinition {
  id: string;
  emoji: string;
  label: string;
}

export const EMOTES: readonly EmoteDefinition[] = [
  { id: 'nice', emoji: '👏', label: 'Nice move!' },
  { id: 'fire', emoji: '🔥', label: 'On fire!' },
  { id: 'laugh', emoji: '😂', label: 'Haha!' },
  { id: 'wow', emoji: '😱', label: 'Wow!' },
  { id: 'cool', emoji: '😎', label: 'Too cool' },
  { id: 'gg', emoji: '🤝', label: 'Good game' },
  { id: 'oops', emoji: '🙈', label: 'Oops!' },
  { id: 'think', emoji: '🤔', label: 'Hmm...' },
] as const;

export const EMOTE_IDS = new Set(EMOTES.map((e) => e.id));

/* ------------------------------------------------------------------ */
/* Online room / profile contracts                                     */
/* ------------------------------------------------------------------ */

export interface ProfileIdentity {
  id: string;
  username: string;
  avatar: string;
}

export interface SeatView {
  color: Color;
  profileId: string;
  name: string;
  avatar: string;
  connected: boolean;
  aiControlled: boolean;
  isHost: boolean;
  disconnectedAt: number | null;
}

export type RoomMode = 'private' | 'online';
export type RoomStatus = 'waiting' | 'playing' | 'finished';

export interface RoomSnapshot {
  code: string;
  mode: RoomMode;
  ruleMode: RuleMode;
  status: RoomStatus;
  hostId: string;
  seats: Array<SeatView | null>;
  state: GameState | null;
  rules: RuleSet;
  turnSeconds: number;
  turnDeadline: number | null;
  paused: boolean;
  pausedRemainingMs: number | null;
  pausedBy: Color[];
  reconnectRemainingMs: number | null;
  rematchVotes: string[];
  serverNow: number;
  createdAt: number;
  /** Set once the match has ended; null while playing. */
  finishedAt: number | null;
}

export interface EmoteEvent {
  id: string;
  color: Color;
  name: string;
  ts: number;
}

export type AckResponse<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } };

export interface QueueUpdate {
  count: number;
  needed: number;
}

export interface ProfileStats {
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  captures: number;
  tokensHome: number;
}

export interface MatchHistoryPlayer {
  color: Color;
  name: string;
  avatar: string;
  tokensHome: number;
  isYou: boolean;
}

export interface MatchHistoryEntry {
  id: string;
  mode: RoomMode;
  ruleMode?: RuleMode;
  roomCode: string;
  team: TeamId;
  won: boolean;
  teamScores: { team1: number; team2: number };
  durationSeconds: number;
  playedAt: string;
  players: MatchHistoryPlayer[];
}

export interface ProfileResponse extends ProfileIdentity {
  createdAt: string;
  updatedAt: string;
  stats: ProfileStats;
  history: MatchHistoryEntry[];
}

export interface LeaderboardEntry {
  id: string;
  username: string;
  avatar: string;
  wins: number;
  games: number;
  winRate: number;
}

export interface FinishedMatchRecord {
  id: string;
  mode: RoomMode;
  ruleMode?: RuleMode;
  roomCode: string;
  rules: RuleSet;
  winningTeam: TeamId;
  teamScores: { team1: number; team2: number };
  durationSeconds: number;
  startedAt: string;
  endedAt: string;
  players: Array<{
    profileId: string;
    seat: number;
    color: Color;
    team: TeamId;
    username: string;
    avatar: string;
    won: boolean;
    tokensHome: number;
    captures: number;
    disconnected: boolean;
  }>;
}
