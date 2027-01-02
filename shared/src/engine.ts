import {
  COLOR_LABEL,
  COLORS,
  DEFAULT_RULE_MODE,
  DEFAULT_RULES,
  FINISHED_POS,
  TEAM_OF,
  TEAMS,
  TURN_ORDER,
  type ActionLog,
  type BonusReason,
  type Color,
  type GameConfig,
  type GameEventType,
  type GameState,
  type LegalMove,
  type MoveResult,
  type PlayerConfig,
  type RollResult,
  type RuleMode,
  type RuleSet,
  type TeamId,
  type TokenState,
} from './types';
import { SAFE_TRACK_INDICES, applyArrowShortcuts, trackIndexFor } from './board';

export class LudoRuleError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'LudoRuleError';
    this.code = code;
  }
}

export function tokenIdFor(color: Color, index: number): string {
  return `${color}-${index}`;
}

export function makeGameId(): string {
  return `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Accepts untrusted input and returns 'arrow' only for that exact value, otherwise Classic. */
export function normalizeRuleMode(input: unknown): RuleMode {
  return input === 'arrow' ? 'arrow' : DEFAULT_RULE_MODE;
}

/** Accepts partial untrusted input and returns a complete, safe RuleSet. */
export function normalizeRules(input?: Partial<RuleSet> | null): RuleSet {
  const source = input && typeof input === 'object' ? input : {};
  const bool = (key: keyof RuleSet): boolean => {
    const value = (source as Record<string, unknown>)[key];
    return typeof value === 'boolean' ? value : (DEFAULT_RULES[key] as boolean);
  };
  const rawMax = (source as Record<string, unknown>).maxConsecutiveSixes;
  const maxConsecutiveSixes =
    typeof rawMax === 'number' && Number.isInteger(rawMax) && [0, 2, 3, 4].includes(rawMax)
      ? rawMax
      : DEFAULT_RULES.maxConsecutiveSixes;

  return {
    sixToEnter: bool('sixToEnter'),
    sixGrantsExtraTurn: bool('sixGrantsExtraTurn'),
    maxConsecutiveSixes,
    captureGrantsExtraTurn: bool('captureGrantsExtraTurn'),
    exactRollToFinish: bool('exactRollToFinish'),
    safeCells: bool('safeCells'),
  };
}

export function createGame(config: GameConfig): GameState {
  if (!config || !Array.isArray(config.players) || config.players.length !== 4) {
    throw new LudoRuleError('FOUR_PLAYERS_REQUIRED', 'A Ludo match requires exactly four players.');
  }
  const byColor = new Map<Color, PlayerConfig>();
  for (const player of config.players) {
    if (!COLORS.includes(player.color)) {
      throw new LudoRuleError('INVALID_COLOR', `Unknown player color: ${String(player.color)}`);
    }
    if (byColor.has(player.color)) {
      throw new LudoRuleError('DUPLICATE_COLOR', `Duplicate player color: ${player.color}`);
    }
    byColor.set(player.color, player);
  }
  if (byColor.size !== 4) {
    throw new LudoRuleError('FOUR_PLAYERS_REQUIRED', 'Each of the four colors needs exactly one player.');
  }

  const players: PlayerConfig[] = COLORS.map((color) => {
    const raw = byColor.get(color)!;
    const name = String(raw.name ?? '').trim().slice(0, 18) || COLOR_LABEL[color];
    return {
      color,
      name,
      avatar: typeof raw.avatar === 'string' && raw.avatar ? raw.avatar.slice(0, 8) : '🦊',
      team: TEAM_OF[color],
      isAI: Boolean(raw.isAI),
      ...(raw.isAI ? { difficulty: raw.difficulty ?? 'medium' } : {}),
      ...(raw.profileId ? { profileId: raw.profileId } : {}),
    };
  });

  const tokens: TokenState[] = [];
  for (const color of COLORS) {
    for (let i = 0; i < 4; i += 1) {
      tokens.push({ id: tokenIdFor(color, i), color, index: i, pos: -1 });
    }
  }

  const startingColor = config.startingColor && COLORS.includes(config.startingColor) ? config.startingColor : 'red';

  return {
    version: 1,
    gameId: config.gameId ?? makeGameId(),
    mode: config.mode,
    ruleMode: normalizeRuleMode(config.ruleMode),
    rules: normalizeRules(config.rules),
    players,
    tokens,
    currentColor: startingColor,
    phase: 'awaiting_roll',
    dice: null,
    legalMoves: [],
    consecutiveSixes: 0,
    bonusReasons: [],
    turnNumber: 1,
    winnerTeam: null,
    winnerColor: null,
    actionSeq: 0,
    lastAction: null,
    startedAt: config.startedAt ?? Date.now(),
    finishedAt: null,
  };
}

export function getPlayer(state: Pick<GameState, 'players'>, color: Color): PlayerConfig {
  const player = state.players.find((p) => p.color === color);
  if (!player) throw new LudoRuleError('PLAYER_NOT_FOUND', `No player for color ${color}`);
  return player;
}

export function getTokensForColor(tokens: TokenState[], color: Color): TokenState[] {
  return tokens.filter((t) => t.color === color);
}

export function countPlayerHome(tokens: TokenState[], color: Color): number {
  return tokens.reduce((count, token) => (token.color === color && token.pos === FINISHED_POS ? count + 1 : count), 0);
}

export function countTeamHome(tokens: TokenState[], team: TeamId): number {
  return tokens.reduce((count, token) => (TEAM_OF[token.color] === team && token.pos === FINISHED_POS ? count + 1 : count), 0);
}

export function isColorFinished(tokens: TokenState[], color: Color): boolean {
  return countPlayerHome(tokens, color) === 4;
}

export function getWinningTeam(tokens: TokenState[]): TeamId | null {
  for (const team of [1, 2] as const) {
    const colors = TEAMS[team].colors;
    const allHome = colors.every((color) => isColorFinished(tokens, color));
    if (allHome) return team;
  }
  return null;
}

export function getNextActiveColor(tokens: TokenState[], fromColor: Color): Color {
  const startIndex = TURN_ORDER.indexOf(fromColor);
  for (let step = 1; step <= TURN_ORDER.length; step += 1) {
    const candidate = TURN_ORDER[(startIndex + step) % TURN_ORDER.length];
    if (!isColorFinished(tokens, candidate)) return candidate;
  }
  return fromColor;
}

/**
 * Every legal move for `color` with `dice`, computed against a token snapshot.
 * Pure and exported so the AI and tests can reason about hypothetical rolls.
 */
export function computeLegalMoves(
  state: Pick<GameState, 'tokens' | 'rules'> & { ruleMode?: RuleMode },
  color: Color,
  dice: number,
  tokens: TokenState[] = state.tokens,
): LegalMove[] {
  if (!Number.isInteger(dice) || dice < 1 || dice > 6) {
    throw new LudoRuleError('INVALID_DICE', 'A dice roll must be an integer between 1 and 6.');
  }
  if (isColorFinished(tokens, color)) return [];

  const rules = state.rules;
  const myTeam = TEAM_OF[color];
  const moves: LegalMove[] = [];

  for (const token of tokens) {
    if (token.color !== color || token.pos === FINISHED_POS) continue;

    let rolledTarget: number;
    if (token.pos < 0) {
      if (rules.sixToEnter && dice !== 6) continue;
      rolledTarget = 0;
    } else {
      const rawTarget = token.pos + dice;
      if (rawTarget > FINISHED_POS) {
        if (rules.exactRollToFinish) continue;
        rolledTarget = FINISHED_POS;
      } else {
        rolledTarget = rawTarget;
      }
    }

    // Arrow Mode: a token that finishes its dice steps exactly on its own curved-arrow
    // triggers (owner position 48) jumps into its own home lane (position 51) before
    // captures are evaluated. Only the owner color triggers, and skipped positions 49
    // and 50 are never landed on. Home-lane / finish landings never trigger.
    const shortcut = applyArrowShortcuts(color, rolledTarget, state.ruleMode ?? 'classic');
    const target = shortcut.to;

    const path: number[] = [];
    if (token.pos < 0) path.push(rolledTarget);
    else for (let p = token.pos + 1; p <= rolledTarget; p += 1) path.push(p);
    path.push(...shortcut.path);

    // Captures are only evaluated on the final resting cell. Shortcut landings are in
    // the mover's own (protected) home lane, so skipped / passed-over cells are spared.
    const captures: string[] = [];
    const landingTrack = trackIndexFor(color, target);
    if (landingTrack !== null) {
      const protectedCell = rules.safeCells && SAFE_TRACK_INDICES.has(landingTrack);
      if (!protectedCell) {
        for (const other of tokens) {
          if (TEAM_OF[other.color] === myTeam) continue;
          if (other.pos < 0 || other.pos > 50) continue;
          if (trackIndexFor(other.color, other.pos) === landingTrack) {
            captures.push(other.id);
          }
        }
      }
    }

    moves.push({
      tokenId: token.id,
      from: token.pos,
      to: target,
      captures,
      finishes: target === FINISHED_POS,
      path,
      shortcuts: shortcut.shortcuts,
    });
  }

  return moves;
}

function cloneState(state: GameState): GameState {
  return {
    ...state,
    rules: { ...state.rules },
    players: state.players.map((p) => ({ ...p })),
    tokens: state.tokens.map((t) => ({ ...t })),
    legalMoves: [],
    bonusReasons: [...(state.bonusReasons ?? [])],
  };
}

function passTurn(next: GameState, fromColor: Color): void {
  next.currentColor = getNextActiveColor(next.tokens, fromColor);
  next.turnNumber += 1;
  next.consecutiveSixes = 0;
  next.bonusReasons = [];
  next.phase = 'awaiting_roll';
  next.dice = null;
  next.legalMoves = [];
}

/**
 * Applies a dice result to the game. The server generates and validates dice rolls;
 * this pure function only applies the rules.
 */
export function applyRoll(state: GameState, dice: number): RollResult {
  if (state.phase === 'finished') {
    throw new LudoRuleError('GAME_OVER', 'The match is already finished.');
  }
  if (state.phase !== 'awaiting_roll') {
    throw new LudoRuleError('NOT_EXPECTING_ROLL', 'A dice roll is not expected right now.');
  }
  if (!Number.isInteger(dice) || dice < 1 || dice > 6) {
    throw new LudoRuleError('INVALID_DICE', 'A dice roll must be an integer between 1 and 6.');
  }

  const color = state.currentColor;
  const next = cloneState(state);
  const seq = state.actionSeq + 1;
  const streak = dice === 6 ? state.consecutiveSixes + 1 : 0;
  const limit = next.rules.maxConsecutiveSixes;
  const forfeits = dice === 6 && next.rules.sixGrantsExtraTurn && limit >= 2 && streak >= limit;

  next.actionSeq = seq;
  next.dice = dice;
  next.consecutiveSixes = streak;
  // Taking a roll consumes any pending bonus roll.
  next.bonusReasons = [];

  if (forfeits) {
    const events: GameEventType[] = ['three_sixes', 'turn_changed'];
    passTurn(next, color);
    const log: ActionLog = { seq, type: 'roll', color, dice, legalCount: 0, bonusReasons: [], events };
    next.lastAction = log;
    return { state: next, legalMoves: [], forfeited: true, autoPassed: true, extraRoll: false, bonusReasons: [] };
  }

  const legalMoves = computeLegalMoves(next, color, dice, next.tokens);
  if (legalMoves.length > 0) {
    next.phase = 'awaiting_move';
    next.legalMoves = legalMoves;
    const events: GameEventType[] = ['move_required'];
    next.lastAction = { seq, type: 'roll', color, dice, legalCount: legalMoves.length, bonusReasons: [], events };
    return { state: next, legalMoves, forfeited: false, autoPassed: false, extraRoll: false, bonusReasons: [] };
  }

  // No legal move with this roll.
  const events: GameEventType[] = ['no_moves'];
  const reasons: BonusReason[] = dice === 6 && next.rules.sixGrantsExtraTurn ? ['six'] : [];
  const extraRoll = reasons.length > 0;
  next.phase = 'awaiting_roll';
  next.legalMoves = [];

  if (extraRoll) {
    // A six always earns another roll, even when it could not be used.
    next.dice = null;
    next.bonusReasons = [...reasons];
    events.push('extra_roll');
  } else {
    passTurn(next, color);
    events.push('turn_changed');
  }

  next.lastAction = {
    seq,
    type: 'roll',
    color,
    dice,
    legalCount: 0,
    bonusReasons: extraRoll ? [...reasons] : [],
    events,
  };
  return {
    state: next,
    legalMoves: [],
    forfeited: false,
    autoPassed: !extraRoll,
    extraRoll,
    bonusReasons: extraRoll ? reasons : [],
  };
}

/** Applies a legal token move. Throws LudoRuleError for any illegal or stale action. */
export function applyMove(state: GameState, tokenId: string): MoveResult {
  if (state.phase === 'finished') {
    throw new LudoRuleError('GAME_OVER', 'The match is already finished.');
  }
  if (state.phase !== 'awaiting_move') {
    throw new LudoRuleError('NOT_EXPECTING_MOVE', 'No move is expected right now.');
  }
  if (state.dice === null) {
    throw new LudoRuleError('INVALID_STATE', 'No dice value is available for this move.');
  }

  const move = state.legalMoves.find((m) => m.tokenId === tokenId);
  if (!move) {
    throw new LudoRuleError('ILLEGAL_MOVE', 'That token has no legal move for the current roll.');
  }

  const color = state.currentColor;
  const dice = state.dice;
  const next = cloneState(state);
  const seq = state.actionSeq + 1;

  const movingToken = next.tokens.find((t) => t.id === tokenId);
  if (!movingToken || movingToken.color !== color || movingToken.pos !== move.from) {
    throw new LudoRuleError('ILLEGAL_MOVE', 'The token state does not match the requested move.');
  }
  movingToken.pos = move.to;

  const capturedTokens: TokenState[] = [];
  for (const capturedId of move.captures) {
    const captured = next.tokens.find((t) => t.id === capturedId);
    if (captured) {
      captured.pos = -1;
      capturedTokens.push(captured);
    }
  }

  const events: GameEventType[] = [];
  if (move.captures.length > 0) events.push('capture');
  if (move.finishes) events.push('home');
  const playerFinishedAll = isColorFinished(next.tokens, color);
  if (playerFinishedAll) events.push('all_home');

  const winnerTeam = getWinningTeam(next.tokens);
  next.actionSeq = seq;
  const movePath = move.path ? [...move.path] : [];
  const moveShortcuts = move.shortcuts ? move.shortcuts.map((hop) => ({ ...hop })) : [];

  if (winnerTeam) {
    next.phase = 'finished';
    next.winnerTeam = winnerTeam;
    next.winnerColor = color;
    next.finishedAt = Date.now();
    next.dice = null;
    next.legalMoves = [];
    next.consecutiveSixes = 0;
    next.bonusReasons = [];
    events.push('win');
    next.lastAction = {
      seq,
      type: 'move',
      color,
      dice,
      tokenId,
      from: move.from,
      to: move.to,
      path: movePath,
      shortcuts: moveShortcuts,
      captured: [...move.captures],
      legalCount: state.legalMoves.length,
      bonusReasons: [],
      events,
    };
    return { state: next, move, capturedTokens, extraRoll: false, bonusReasons: [], playerFinishedAll };
  }

  // Collect every reason this move earns an extra roll, keeping them separate so
  // rules/UI/sync can distinguish a six bonus from a curved-arrow bonus. Multiple
  // reasons on one action still grant a single extra roll (no duplicate rolls).
  const reasons: BonusReason[] = [];
  if (dice === 6 && next.rules.sixGrantsExtraTurn) reasons.push('six');
  if (move.captures.length > 0 && next.rules.captureGrantsExtraTurn) reasons.push('capture');
  // Arrow Mode landing exactly on the owner's curved shortcut arrow. The shortcut
  // resolver only produces hops in Arrow Mode for the owner's exact pos-48 landing,
  // so diagonal indicators and Classic moves can never add this reason.
  if (next.ruleMode === 'arrow' && move.shortcuts.length > 0) reasons.push('arrow');
  // A player who has just brought their fourth token home is done and cannot use a bonus roll.
  const extraRoll = reasons.length > 0 && !playerFinishedAll;

  if (extraRoll) {
    next.phase = 'awaiting_roll';
    next.dice = null;
    next.legalMoves = [];
    // Preserve a live six streak on a bonus roll; a non-six roll resets it.
    // Taking a bonus roll never increments the streak by itself.
    next.consecutiveSixes = dice === 6 ? state.consecutiveSixes : 0;
    next.bonusReasons = [...reasons];
    events.push('extra_roll');
  } else {
    passTurn(next, color);
    events.push('turn_changed');
  }

  next.lastAction = {
    seq,
    type: 'move',
    color,
    dice,
    tokenId,
    from: move.from,
    to: move.to,
    path: movePath,
    shortcuts: moveShortcuts,
    captured: [...move.captures],
    legalCount: state.legalMoves.length,
    bonusReasons: extraRoll ? [...reasons] : [],
    events,
  };

  return {
    state: next,
    move,
    capturedTokens,
    extraRoll,
    bonusReasons: extraRoll ? reasons : [],
    playerFinishedAll,
  };
}

/** Convenience helper for tests and simulations: the colors that still have tokens to move. */
export function getActiveColors(tokens: TokenState[]): Color[] {
  return COLORS.filter((color) => !isColorFinished(tokens, color));
}

export function describeMove(state: Pick<GameState, 'tokens'>, move: LegalMove, dice: number): string {
  const token = state.tokens.find((t) => t.id === move.tokenId);
  if (!token) return `Move ${move.tokenId}`;
  const label = COLOR_LABEL[token.color];
  if (move.from < 0) return `${label} brings a token out with a ${dice}.`;
  if (move.finishes) return `${label} sends a token home!`;
  if (move.shortcuts && move.shortcuts.length > 0) {
    const suffix = move.captures.length > 0 ? ` and captures ${move.captures.length} token${move.captures.length > 1 ? 's' : ''}!` : '.';
    return `${label} takes its arrow shortcut into the home lane${suffix}`;
  }
  if (move.captures.length > 0) return `${label} captures ${move.captures.length} token${move.captures.length > 1 ? 's' : ''}!`;
  return `${label} advances a token ${dice} step${dice > 1 ? 's' : ''}.`;
}
