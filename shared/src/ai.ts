import { SAFE_TRACK_INDICES, START_INDEX, applyArrowShortcuts, trackIndexFor } from './board';
import { LudoRuleError, getPlayer } from './engine';
import { TEAM_OF, type Color, type Difficulty, type GameState, type LegalMove, type RuleMode } from './types';

interface AIWeights {
  finish: number;
  captureBase: number;
  capturedProgress: number;
  enter: number;
  safe: number;
  homeLane: number;
  threat: number;
  escape: number;
  progress: number;
  noise: number;
}

const WEIGHTS: Record<Difficulty, AIWeights> = {
  easy: {
    finish: 540,
    captureBase: 215,
    capturedProgress: 1.0,
    enter: 78,
    safe: 18,
    homeLane: 36,
    threat: 5,
    escape: 8,
    progress: 1.7,
    noise: 55,
  },
  medium: {
    finish: 780,
    captureBase: 280,
    capturedProgress: 2.2,
    enter: 112,
    safe: 42,
    homeLane: 68,
    threat: 20,
    escape: 26,
    progress: 2.4,
    noise: 12,
  },
  hard: {
    finish: 1020,
    captureBase: 340,
    capturedProgress: 3.4,
    enter: 136,
    safe: 58,
    homeLane: 92,
    threat: 46,
    escape: 52,
    progress: 2.8,
    noise: 0,
  },
};

/**
 * How dangerous is a main-track cell for `color`?
 * Looks at every opponent token already on the board and whether a 1–6 roll
 * could land it on `targetTrack`. Safe cells are immune.
 */
export function threatAtTrack(
  state: Pick<GameState, 'tokens' | 'rules'> & { ruleMode?: RuleMode },
  color: Color,
  targetTrack: number,
): number {
  if (state.rules.safeCells && SAFE_TRACK_INDICES.has(targetTrack)) return 0;
  const myTeam = TEAM_OF[color];
  const ruleMode: RuleMode = state.ruleMode ?? 'classic';
  let danger = 0;

  for (const token of state.tokens) {
    if (TEAM_OF[token.color] === myTeam) continue;
    if (token.pos < 0) {
      // A token still in base can only enter on its own start square with a six.
      // Start squares are arrows in no mode (arrows never sit on starts).
      if (targetTrack === START_INDEX[token.color]) danger += 1;
      continue;
    }
    if (token.pos > 50) continue;
    const opponentTrack = trackIndexFor(token.color, token.pos)!;
    // Distance the opponent needs to reach targetTrack moving forward.
    const distance = (targetTrack - opponentTrack + 52) % 52;
    // Once the opponent passes pos 50 it turns into its own home lane and can no
    // longer land on a shared-track cell, so wrapped distances are not threats.
    if (distance >= 1 && distance <= 6 && token.pos + distance <= 50) {
      // In Arrow Mode the opponent's token may follow a shortcut and reach a
      // different final cell than the one its dice roll first lands on.
      const finalPos = applyArrowShortcuts(token.color, token.pos + distance, ruleMode).to;
      const finalTrack = trackIndexFor(token.color, finalPos);
      if (finalTrack === targetTrack) {
        if (state.rules.safeCells && SAFE_TRACK_INDICES.has(finalTrack!)) continue;
        danger += 7 - distance;
      }
    } else if (ruleMode === 'arrow' && token.pos <= 50) {
      // A shortcut can bridge a gap larger than 6, so also check every dice face
      // whose raw landing cell is an arrow that jumps onto the target track.
      for (let dice = 1; dice <= 6; dice += 1) {
        const rawTarget = token.pos + dice;
        if (rawTarget > 50) break;
        const resolved = applyArrowShortcuts(token.color, rawTarget, ruleMode);
        if (resolved.shortcuts.length === 0) continue;
        const finalTrack = trackIndexFor(token.color, resolved.to);
        if (finalTrack !== targetTrack) continue;
        if (state.rules.safeCells && SAFE_TRACK_INDICES.has(finalTrack!)) continue;
        danger += 7 - dice;
      }
    }
  }
  return Math.min(danger, 14);
}

function threatAtPosition(
  state: Pick<GameState, 'tokens' | 'rules'> & { ruleMode?: RuleMode },
  color: Color,
  pos: number,
): number {
  if (pos < 0 || pos > 50) return 0;
  const track = trackIndexFor(color, pos);
  if (track === null) return 0;
  return threatAtTrack(state, color, track);
}

/** Heuristic value of one legal move. Higher is better. */
export function scoreMove(
  state: GameState,
  color: Color,
  move: LegalMove,
  difficulty: Difficulty,
): number {
  const w = WEIGHTS[difficulty];
  const movingToken = state.tokens.find((t) => t.id === move.tokenId);
  if (!movingToken) return -Infinity;

  let score = 0;

  // 1. Bring tokens home — the primary objective.
  if (move.finishes) {
    score += w.finish;
  }
  score += move.to * w.progress;

  // Arrow Mode: shortcut hops are free progress, so give them a small explicit
  // bonus on top of the extra distance they already add through `move.to`.
  // Danger at the shortcut destination is still subtracted in step 5 below.
  if (move.shortcuts.length > 0) {
    const jumped = move.shortcuts.reduce((sum, hop) => sum + (hop.toPos - hop.fromPos), 0);
    score += jumped * w.progress * 0.25 + 8 * move.shortcuts.length;
  }

  // 2. Entering the board activates a token and claims a protected start square.
  if (move.from < 0) {
    score += w.enter;
    const stillInBase = state.tokens.filter((t) => t.color === color && t.pos < 0).length;
    if (stillInBase >= 3) score += w.enter * 0.15;
  }

  // 3. Captures: value a capture by how far back the victim is sent.
  if (move.captures.length > 0) {
    score += w.captureBase;
    for (const id of move.captures) {
      const victim = state.tokens.find((t) => t.id === id);
      if (victim) {
        const victimProgress = Math.max(0, victim.pos);
        score += w.capturedProgress * victimProgress;
        // Hard AI strongly prefers knocking back a token that is close to home.
        if (difficulty === 'hard' && victimProgress >= 40) score += 65;
      }
    }
  }

  // 4. Prefer safe squares and the protected home lane.
  if (move.to >= 51) {
    score += w.homeLane;
    if (move.to === 51) score += w.safe * 0.4; // ducking into the lane
  } else {
    const landingTrack = trackIndexFor(color, move.to);
    if (landingTrack !== null) {
      if (state.rules.safeCells && SAFE_TRACK_INDICES.has(landingTrack)) {
        score += w.safe;
      } else {
        // 5. Avoid squares where an opponent can capture on their next roll.
        const danger = threatAtTrack(state, color, landingTrack);
        score -= danger * w.threat;
      }
    }
  }

  // 6. Reward escaping a currently threatened square.
  if (move.from >= 0 && move.from <= 50) {
    const currentDanger = threatAtPosition(state, color, move.from);
    if (currentDanger > 0) score += currentDanger * w.escape;
  }

  // 7. Hard AI: break ties by advancing the trailing token (spreads risk, speeds completion).
  if (difficulty === 'hard' && !move.finishes && move.from >= 0) {
    const colorTokens = state.tokens.filter((t) => t.color === color && t.pos >= 0 && t.pos < 56);
    const furthest = Math.max(...colorTokens.map((t) => t.pos));
    if (movingToken.pos < furthest) score += 6;
  }

  return score;
}

/**
 * Picks a legal move for the active player. Easy/Medium/Hard all reason about
 * finishing, capturing, safety and progress; the differences are noise,
 * how strongly threats are punished and positional weights.
 */
export function chooseAIMove(
  state: GameState,
  difficultyOverride?: Difficulty,
  random: () => number = Math.random,
): LegalMove {
  if (state.phase !== 'awaiting_move' || state.legalMoves.length === 0) {
    throw new LudoRuleError('NO_MOVE_TO_CHOOSE', 'The AI can only choose when a legal move is pending.');
  }
  const player = getPlayer(state, state.currentColor);
  const difficulty: Difficulty = difficultyOverride ?? player.difficulty ?? 'medium';
  const weights = WEIGHTS[difficulty];

  let best: LegalMove = state.legalMoves[0];
  let bestScore = -Infinity;

  for (const move of state.legalMoves) {
    // Deterministic base score here; inject noise using the supplied RNG for testability.
    let score = scoreMove(state, state.currentColor, move, difficulty);
    if (weights.noise > 0) {
      score += (random() * 2 - 1) * weights.noise;
    }
    // Tiny deterministic jitter avoids always picking the first token on exact ties.
    score += random() * 0.001;
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
  }

  return best;
}
