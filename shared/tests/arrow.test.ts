import { describe, expect, it } from 'vitest';
import {
  ARROW_SHORTCUTS,
  ARROW_SHORTCUT_BY_TRACK,
  BASE_POS,
  COLORS,
  FINISHED_POS,
  LAST_TRACK_POS,
  MAX_ARROW_HOPS,
  SAFE_TRACK_INDICES,
  START_INDEX,
  STAR_TRACK_INDICES,
  applyArrowShortcuts,
  applyMove,
  applyRoll,
  chooseAIMove,
  computeLegalMoves,
  countTeamHome,
  createGame,
  describeMove,
  normalizeRuleMode,
  threatAtTrack,
  trackIndexFor,
  type Color,
  type Difficulty,
  type GameConfig,
  type GameState,
  type PlayerConfig,
  type RuleMode,
  type RuleSet,
  type ShortcutHop,
} from '../src';

function player(color: Color, isAI = false, difficulty: Difficulty = 'medium'): PlayerConfig {
  return { color, name: `${color}`, avatar: '🦊', team: color === 'red' || color === 'yellow' ? 1 : 2, isAI, difficulty };
}

function makeGame(overrides: Partial<GameConfig> = {}): GameState {
  return createGame({
    mode: 'local',
    gameId: 'arrow-test',
    startedAt: 1000,
    players: COLORS.map((c) => player(c)),
    ...overrides,
  });
}

function arrowGame(overrides: Partial<GameConfig> = {}): GameState {
  return makeGame({ ruleMode: 'arrow', ...overrides });
}

/** Test helper: place tokens directly on the board. */
function place(state: GameState, positions: Record<string, number>): GameState {
  return {
    ...state,
    tokens: state.tokens.map((t) => (t.id in positions ? { ...t, pos: positions[t.id] } : { ...t })),
  };
}

/** Force a state where it's `color`'s turn and waiting for a roll. */
function turnOf(state: GameState, color: Color, consecutiveSixes = 0): GameState {
  return { ...state, currentColor: color, phase: 'awaiting_roll', dice: null, legalMoves: [], consecutiveSixes };
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Expected shortcut table, written out from the Arrow Mode spec:
 * per quadrant, relative to each color's start: +2→+5, +5→+8, +10→+12.
 */
const EXPECTED_RELATIVE_HOPS = [
  { fromRel: 2, steps: 3 },
  { fromRel: 5, steps: 3 },
  { fromRel: 10, steps: 2 },
] as const;

const EXPECTED_SHORTCUTS = COLORS.flatMap((color) =>
  EXPECTED_RELATIVE_HOPS.map(({ fromRel, steps }) => ({
    color,
    fromTrack: (START_INDEX[color] + fromRel) % 52,
    toTrack: (START_INDEX[color] + fromRel + steps) % 52,
    steps,
  })),
);

const key = (s: { fromTrack: number; toTrack: number; steps: number }) => `${s.fromTrack}>${s.toTrack}:${s.steps}`;

/**
 * Independent reference resolver used as an oracle: walks the expected shortcut table
 * using only the literal +2/+5/+10 rule, stopping before the home lane.
 */
function expectedResolution(color: Color, rawTarget: number): { to: number; hops: ShortcutHop[] } {
  if (rawTarget < 0 || rawTarget > LAST_TRACK_POS) return { to: rawTarget, hops: [] };
  let pos = rawTarget;
  const hops: ShortcutHop[] = [];
  const used = new Set<number>();
  while (pos <= LAST_TRACK_POS) {
    const rel = ((pos - 0) % 13 + 13) % 13; // arrow pattern repeats every 13 cells
    const rule = EXPECTED_RELATIVE_HOPS.find((h) => h.fromRel === rel);
    if (!rule) break;
    const next = pos + rule.steps;
    if (next > LAST_TRACK_POS) break;
    const fromTrack = trackIndexFor(color, pos)!;
    const toTrack = trackIndexFor(color, next)!;
    if (used.has(fromTrack) || hops.length >= MAX_ARROW_HOPS) break;
    used.add(fromTrack);
    hops.push({ fromTrack, toTrack, fromPos: pos, toPos: next });
    pos = next;
  }
  return { to: pos, hops };
}

/** All relative landing positions that sit on an arrow cell for any color. */
const ARROW_LANDING_POSITIONS = [2, 5, 10, 15, 18, 23, 28, 31, 36, 41, 44, 49];

describe('Arrow Mode board data', () => {
  it('defines exactly 12 symmetric shortcuts (3 per quadrant) on plain shared-track cells', () => {
    expect(ARROW_SHORTCUTS).toHaveLength(12);
    expect(ARROW_SHORTCUTS.map(key).sort()).toEqual(EXPECTED_SHORTCUTS.map(key).sort());
    expect(new Set(ARROW_SHORTCUTS.map((s) => s.fromTrack)).size).toBe(12);
    expect(ARROW_SHORTCUT_BY_TRACK.size).toBe(12);

    for (const shortcut of ARROW_SHORTCUTS) {
      // Never on a colored start or star cell.
      expect(STAR_TRACK_INDICES.has(shortcut.fromTrack)).toBe(false);
      expect(SAFE_TRACK_INDICES.has(shortcut.fromTrack)).toBe(false);
      // Never triggers on a cell the token cannot stand on or leaves the board.
      expect(shortcut.toTrack).toBe((shortcut.fromTrack + shortcut.steps) % 52);
      expect(shortcut.steps).toBeLessThanOrEqual(6);
      // Starts and home entries are not arrow cells.
      expect(Object.values(START_INDEX)).not.toContain(shortcut.fromTrack);
      expect([11, 24, 37, 50]).not.toContain(shortcut.fromTrack);
    }
  });

  it('returns raw targets unchanged in Classic mode and for off-board targets', () => {
    for (const color of COLORS) {
      for (let raw = -2; raw <= FINISHED_POS; raw += 1) {
        expect(applyArrowShortcuts(color, raw, 'classic')).toEqual({ to: raw, path: [], shortcuts: [] });
        expect(applyArrowShortcuts(color, raw)).toEqual({ to: raw, path: [], shortcuts: [] });
      }
      for (const raw of [-1, 51, 52, 56]) {
        expect(applyArrowShortcuts(color, raw, 'arrow')).toEqual({ to: raw, path: [], shortcuts: [] });
      }
    }
  });
});

describe('applyArrowShortcuts', () => {
  it('chains +2 → +5 → +8 onto the quadrant safe star for every color', () => {
    for (const color of COLORS) {
      const start = START_INDEX[color];
      const res = applyArrowShortcuts(color, 2, 'arrow');
      expect(res.to).toBe(8);
      expect(res.path).toEqual([5, 8]);
      expect(res.shortcuts).toEqual([
        { fromTrack: (start + 2) % 52, toTrack: (start + 5) % 52, fromPos: 2, toPos: 5 },
        { fromTrack: (start + 5) % 52, toTrack: (start + 8) % 52, fromPos: 5, toPos: 8 },
      ]);
      // The final resting cell is the colored star square 8 steps after the start.
      expect(SAFE_TRACK_INDICES.has(trackIndexFor(color, res.to)!)).toBe(true);
      expect(STAR_TRACK_INDICES.has(trackIndexFor(color, res.to)!)).toBe(true);
    }
  });

  it('maps +5 → +8 and +10 → +12 for every color', () => {
    for (const color of COLORS) {
      const start = START_INDEX[color];
      const fromFive = applyArrowShortcuts(color, 5, 'arrow');
      expect(fromFive.to).toBe(8);
      expect(fromFive.path).toEqual([8]);
      expect(fromFive.shortcuts).toEqual([
        { fromTrack: (start + 5) % 52, toTrack: (start + 8) % 52, fromPos: 5, toPos: 8 },
      ]);

      const fromTen = applyArrowShortcuts(color, 10, 'arrow');
      expect(fromTen.to).toBe(12);
      expect(fromTen.path).toEqual([12]);
      expect(fromTen.shortcuts).toEqual([
        { fromTrack: (start + 10) % 52, toTrack: (start + 12) % 52, fromPos: 10, toPos: 12 },
      ]);
    }
  });

  it('resolves every landing position for every color to the expected destination', () => {
    for (const color of COLORS) {
      for (let raw = 0; raw <= LAST_TRACK_POS; raw += 1) {
        const res = applyArrowShortcuts(color, raw, 'arrow');
        const expected = expectedResolution(color, raw);
        expect(res.to).toBe(expected.to);
        expect(res.shortcuts).toEqual(expected.hops);
        expect(res.path).toEqual(expected.hops.map((h) => h.toPos));
        if (raw === 49) {
          // Landing on the arrow just before the home lane never jumps into the lane.
          expect(res.to).toBe(49);
          expect(res.shortcuts).toEqual([]);
        }
      }
    }
  });

  it('stays within the hop cap, never repeats a trigger cell and always moves clockwise', () => {
    expect(MAX_ARROW_HOPS).toBe(8);
    for (const color of COLORS) {
      for (let raw = 0; raw <= LAST_TRACK_POS; raw += 1) {
        const res = applyArrowShortcuts(color, raw, 'arrow');
        expect(res.shortcuts.length).toBeLessThanOrEqual(MAX_ARROW_HOPS);
        const triggers = res.shortcuts.map((h) => h.fromTrack);
        expect(new Set(triggers).size).toBe(triggers.length);
        expect(res.to).toBeGreaterThanOrEqual(raw);
        expect(res.to).toBeLessThanOrEqual(LAST_TRACK_POS);
        let cursor = raw;
        for (const hop of res.shortcuts) {
          expect(hop.fromPos).toBe(cursor);
          expect(hop.toPos).toBeGreaterThan(hop.fromPos);
          expect(hop.toTrack).toBe(trackIndexFor(color, hop.toPos));
          cursor = hop.toPos;
        }
        expect(cursor).toBe(res.to);
      }
    }
  });
});

describe('Arrow Mode engine integration', () => {
  it('applies the shortcut when landing on each of the 12 arrow cells (all four colors)', () => {
    for (const color of COLORS) {
      for (const raw of ARROW_LANDING_POSITIONS) {
        const state = place(turnOf(arrowGame(), color), { [`${color}-0`]: raw - 1 });
        const rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(move).toBeDefined();
        const expected = expectedResolution(color, raw);
        expect(move.to).toBe(expected.to);
        expect(move.shortcuts).toEqual(expected.hops);
        expect(move.path).toEqual([raw, ...expected.hops.map((h) => h.toPos)]);
        if (raw === 49) {
          // The last arrow cell before the home lane is ignored when it would jump into the lane.
          expect(move.to).toBe(49);
          expect(move.shortcuts).toEqual([]);
        } else {
          expect(move.shortcuts.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('triggers shortcuts regardless of which dice face reaches the arrow cell', () => {
    // Red-0 at 9 + 6 = 15 (arrow) → 18 (arrow) → 21 (safe star).
    const state = place(turnOf(arrowGame(), 'red'), { 'red-0': 9 });
    const rolled = applyRoll(state, 6);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.to).toBe(21);
    expect(move.path).toEqual([10, 11, 12, 13, 14, 15, 18, 21]);
    expect(move.shortcuts.map((h) => [h.fromPos, h.toPos])).toEqual([
      [15, 18],
      [18, 21],
    ]);
    // Classic mode with the same roll stops at 15.
    const classic = applyRoll(place(turnOf(makeGame(), 'red'), { 'red-0': 9 }), 6);
    const classicMove = classic.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(classicMove.to).toBe(15);
    expect(classicMove.shortcuts).toEqual([]);
    expect(classicMove.path).toEqual([10, 11, 12, 13, 14, 15]);
  });

  it('never lets a shortcut jump into the home lane or overflow past the track', () => {
    // Green lands on track 49 (red's +10 → +12 arrow) at pos 49; jumping would be pos 51 (green lane).
    const greenState = place(turnOf(arrowGame(), 'green'), { 'green-0': 48 });
    const greenRolled = applyRoll(greenState, 1);
    const greenMove = greenRolled.legalMoves.find((m) => m.tokenId === 'green-0')!;
    expect(greenMove.to).toBe(49);
    expect(greenMove.shortcuts).toEqual([]);
    expect(greenMove.path).toEqual([49]);

    // The same physical cell for Yellow (pos 36) is a legal shortcut to pos 38, still on the track.
    const yellowState = place(turnOf(arrowGame(), 'yellow'), { 'yellow-0': 35 });
    const yellowRolled = applyRoll(yellowState, 1);
    const yellowMove = yellowRolled.legalMoves.find((m) => m.tokenId === 'yellow-0')!;
    expect(trackIndexFor('yellow', 36)).toBe(49);
    expect(yellowMove.to).toBe(38);
    expect(yellowMove.shortcuts).toEqual([{ fromTrack: 49, toTrack: 51, fromPos: 36, toPos: 38 }]);
    expect(yellowMove.path).toEqual([36, 38]);

    // Home-lane and finish landings never trigger arrows, even if the token was on an arrow cell before.
    const homeLane = place(turnOf(arrowGame(), 'red'), { 'red-0': 49, 'red-1': 50, 'red-2': 52 });
    const laneRoll = applyRoll(homeLane, 1);
    for (const id of ['red-0', 'red-1', 'red-2']) {
      const move = laneRoll.legalMoves.find((m) => m.tokenId === id)!;
      expect(move.shortcuts).toEqual([]);
    }
    expect(laneRoll.legalMoves.find((m) => m.tokenId === 'red-0')!.to).toBe(50);
    expect(laneRoll.legalMoves.find((m) => m.tokenId === 'red-1')!.to).toBe(51);
    expect(laneRoll.legalMoves.find((m) => m.tokenId === 'red-2')!.to).toBe(53);
    for (const m of laneRoll.legalMoves) {
      for (const pos of m.path) expect(pos).toBeLessThanOrEqual(FINISHED_POS);
    }
  });

  it('captures an opponent waiting on the shortcut destination and none on skipped cells', () => {
    // Red-0 at 9 + 1 → raw 10 → arrow → 12 (track 51). Blue-0 waits on track 51 (blue pos 25).
    // Yellow-0 sits on the raw landing cell (track 49 = yellow pos 36) and must NOT be captured.
    const state = place(turnOf(arrowGame(), 'red'), {
      'red-0': 9,
      'blue-0': 25,
      'yellow-0': 36,
    });
    expect(trackIndexFor('red', 12)).toBe(51);
    expect(trackIndexFor('blue', 25)).toBe(51);
    expect(trackIndexFor('red', 10)).toBe(49);
    expect(trackIndexFor('yellow', 36)).toBe(49);

    const rolled = applyRoll(state, 1);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.to).toBe(12);
    expect(move.captures).toEqual(['blue-0']);
    expect(move.shortcuts).toHaveLength(1);
    expect(move.shortcuts[0]).toMatchObject({ fromTrack: 49, toTrack: 51, fromPos: 10, toPos: 12 });

    const applied = applyMove(rolled.state, 'red-0');
    const pos = (id: string) => applied.state.tokens.find((t) => t.id === id)!.pos;
    expect(pos('red-0')).toBe(12);
    expect(pos('blue-0')).toBe(BASE_POS);
    expect(pos('yellow-0')).toBe(36);
    expect(applied.capturedTokens.map((t) => t.id)).toEqual(['blue-0']);
    expect(applied.state.lastAction).toMatchObject({
      type: 'move',
      color: 'red',
      tokenId: 'red-0',
      from: 9,
      to: 12,
      path: [10, 12],
      captured: ['blue-0'],
    });
    expect(applied.state.lastAction?.shortcuts).toEqual(move.shortcuts);
    expect(applied.state.lastAction?.events).toContain('capture');
    expect(applied.extraRoll).toBe(true);
    expect(applied.state.currentColor).toBe('red');
  });

  it('captures at the destination of a chained shortcut only when the final cell is unsafe', () => {
    // Red-0 at 4 + 1 → raw 5 → 8 (track 47 = the red star, safe).
    // Blue-0 waits on track 47 (blue pos 21).
    const safeState = place(turnOf(arrowGame(), 'red'), { 'red-0': 4, 'blue-0': 21 });
    expect(trackIndexFor('red', 8)).toBe(47);
    expect(SAFE_TRACK_INDICES.has(47)).toBe(true);
    const safeRolled = applyRoll(safeState, 1);
    const safeMove = safeRolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(safeMove.to).toBe(8);
    expect(safeMove.shortcuts).toHaveLength(1);
    expect(safeMove.shortcuts[0]).toMatchObject({ fromPos: 5, toPos: 8 });
    expect(safeMove.captures).toEqual([]);

    // With safeCells disabled, the same landing captures the opponent on the star.
    const openRules: Partial<RuleSet> = { safeCells: false };
    const openState = place(turnOf(arrowGame({ rules: openRules }), 'red'), {
      'red-0': 4,
      'blue-0': 21,
    });
    const openRolled = applyRoll(openState, 1);
    const openMove = openRolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(openMove.to).toBe(8);
    expect(openMove.captures).toEqual(['blue-0']);
    const applied = applyMove(openRolled.state, 'red-0');
    expect(applied.state.tokens.find((t) => t.id === 'blue-0')!.pos).toBe(BASE_POS);
    expect(applied.state.tokens.find((t) => t.id === 'red-0')!.pos).toBe(8);
  });

  it('captures every opponent sharing the shortcut destination and spares teammates', () => {
    const twoOpponents = place(turnOf(arrowGame(), 'red'), {
      'red-0': 9,
      'blue-0': 25,
      'blue-1': 25,
    });
    const rolled = applyRoll(twoOpponents, 1);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.to).toBe(12);
    expect([...move.captures].sort()).toEqual(['blue-0', 'blue-1']);
    const applied = applyMove(rolled.state, 'red-0');
    expect(applied.state.tokens.find((t) => t.id === 'blue-0')!.pos).toBe(BASE_POS);
    expect(applied.state.tokens.find((t) => t.id === 'blue-1')!.pos).toBe(BASE_POS);
    expect(applied.capturedTokens).toHaveLength(2);

    // Yellow (Red's teammate) on the destination track 51 (yellow pos 38) is untouched and stacks.
    const withTeammate = place(turnOf(arrowGame(), 'red'), {
      'red-0': 9,
      'yellow-0': 38,
      'blue-0': 25,
    });
    const rolledWithTeammate = applyRoll(withTeammate, 1);
    const mateMove = rolledWithTeammate.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(mateMove.to).toBe(12);
    expect(mateMove.captures).toEqual(['blue-0']);
    const appliedMate = applyMove(rolledWithTeammate.state, 'red-0');
    expect(appliedMate.state.tokens.find((t) => t.id === 'yellow-0')!.pos).toBe(38);
    expect(appliedMate.state.tokens.find((t) => t.id === 'red-0')!.pos).toBe(12);
    expect(appliedMate.state.tokens.find((t) => t.id === 'blue-0')!.pos).toBe(BASE_POS);
  });

  it('offers the same shortcut to multiple own tokens stacked on the arrow cell', () => {
    const state = place(turnOf(arrowGame(), 'red'), { 'red-0': 4, 'red-1': 4, 'red-2': 20 });
    const rolled = applyRoll(state, 1);
    const first = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    const second = rolled.legalMoves.find((m) => m.tokenId === 'red-1')!;
    const plain = rolled.legalMoves.find((m) => m.tokenId === 'red-2')!;
    expect(first.to).toBe(8);
    expect(second.to).toBe(8);
    expect(first.shortcuts).toHaveLength(1);
    expect(second.shortcuts).toEqual(first.shortcuts);
    expect(plain.to).toBe(21);
    expect(plain.shortcuts).toEqual([]);

    // Moving one token leaves the other in place; both can end up resting on the same cell.
    const applied = applyMove(rolled.state, 'red-0');
    expect(applied.state.tokens.find((t) => t.id === 'red-0')!.pos).toBe(8);
    expect(applied.state.tokens.find((t) => t.id === 'red-1')!.pos).toBe(4);
    expect(applied.state.phase).toBe('awaiting_roll');
    expect(applied.state.currentColor).toBe('green');
  });

  it('describes shortcut moves distinctly and logs them on the action record', () => {
    const state = place(turnOf(arrowGame(), 'red'), { 'red-0': 9, 'blue-0': 25 });
    const rolled = applyRoll(state, 1);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(describeMove(rolled.state, move, 1)).toContain('arrow shortcut');
    expect(describeMove(rolled.state, move, 1)).toContain('captures 1 token');

    const classicState = place(turnOf(makeGame(), 'red'), { 'red-0': 9, 'blue-0': 25 });
    const classicMove = applyRoll(classicState, 1).legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(describeMove(classicState, classicMove, 1)).toBe('Red advances a token 1 step.');

    const applied = applyMove(rolled.state, 'red-0');
    expect(applied.state.actionSeq).toBe(2);
    expect(applied.state.lastAction?.path).toEqual([10, 12]);
    expect(applied.state.lastAction?.shortcuts).toEqual([
      { fromTrack: 49, toTrack: 51, fromPos: 10, toPos: 12 },
    ]);
  });
});

describe('Arrow Mode AI', () => {
  it('prefers a chained shortcut over a shorter quiet move', () => {
    // Red-0 at 1 + 1 → raw 2 → 5 → 8 (two hops, ends on the safe star).
    // Red-1 at 3 + 1 → 4 (quiet).
    const rolled = applyRoll(place(turnOf(arrowGame(), 'red'), { 'red-0': 1, 'red-1': 3 }), 1);
    const shortcutMove = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    const quietMove = rolled.legalMoves.find((m) => m.tokenId === 'red-1')!;
    expect(shortcutMove.to).toBe(8);
    expect(shortcutMove.shortcuts).toHaveLength(2);
    expect(quietMove.to).toBe(4);
    expect(quietMove.shortcuts).toHaveLength(0);

    const hard = chooseAIMove(rolled.state, 'hard', rng(1));
    expect(hard.tokenId).toBe('red-0');
    expect(hard.to).toBe(8);
    expect(hard.shortcuts).toHaveLength(2);
  });

  it('prefers a destination capture reached through an arrow over a quiet advance', () => {
    const rolled = applyRoll(place(turnOf(arrowGame(), 'red'), { 'red-0': 9, 'red-1': 19, 'blue-0': 25 }), 1);
    const capturingShortcut = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    const quietAdvance = rolled.legalMoves.find((m) => m.tokenId === 'red-1')!;
    expect(capturingShortcut.to).toBe(12);
    expect(capturingShortcut.captures).toEqual(['blue-0']);
    expect(quietAdvance.to).toBe(20);
    expect(quietAdvance.shortcuts).toEqual([]);
    expect(quietAdvance.captures).toEqual([]);

    const hard = chooseAIMove(rolled.state, 'hard', rng(7));
    expect(hard.tokenId).toBe('red-0');
    expect(hard.captures).toEqual(['blue-0']);
  });

  it('recognizes threats that only exist through an arrow shortcut (Arrow vs Classic)', () => {
    // Green-0 sits at pos 4 (track 4). A 6 reaches pos 10 (track 10), which is an arrow
    // to track 12 — an 8-cell effective gap that Classic danger analysis ignores.
    // Passing over track 11 is not a threat: it is 7 steps away and not a shortcut landing.
    const base = place(makeGame(), { 'green-0': 4 });
    const arrowState = { ...base, ruleMode: 'arrow' as RuleMode };
    const classicState = { ...base, ruleMode: 'classic' as RuleMode };

    expect(trackIndexFor('green', 10)).toBe(10);
    expect(trackIndexFor('green', 12)).toBe(12);
    expect(SAFE_TRACK_INDICES.has(12)).toBe(false);
    expect(threatAtTrack(arrowState, 'red', 12)).toBeGreaterThan(0);
    expect(threatAtTrack(classicState, 'red', 12)).toBe(0);
    expect(threatAtTrack(arrowState, 'red', 11)).toBe(0);

    // Safe star squares remain immune even though arrows can reach them.
    expect(SAFE_TRACK_INDICES.has(21)).toBe(true);
    expect(threatAtTrack({ ...arrowState, tokens: place(base, { 'green-0': 15 }).tokens }, 'red', 21)).toBe(0);
  });

  it('always picks a legal move and completes full Arrow Mode AI-vs-AI matches legally', () => {
    const rand = rng(4242);
    let shortcutMoves = 0;
    let totalMoves = 0;
    const MATCHES = 6;

    for (let match = 0; match < MATCHES; match += 1) {
      let state = arrowGame({
        gameId: `arrow-sim-${match}`,
        rules: {
          maxConsecutiveSixes: match % 2 === 0 ? 3 : 0,
          exactRollToFinish: match % 3 !== 0,
        },
        players: COLORS.map((c) =>
          player(c, true, (['easy', 'medium', 'hard'] as Difficulty[])[(match + COLORS.indexOf(c)) % 3]),
        ),
      });
      let safety = 0;
      while (state.phase !== 'finished' && safety < 20000) {
        safety += 1;
        if (state.phase === 'awaiting_roll') {
          state = applyRoll(state, 1 + Math.floor(rand() * 6)).state;
          continue;
        }
        const move = chooseAIMove(state, undefined, rand);
        // The AI must always pick one of the legal moves with a consistent shortcut record.
        expect(state.legalMoves.some((m) => m.tokenId === move.tokenId)).toBe(true);
        const before = state.tokens.find((t) => t.id === move.tokenId)!.pos;
        if (before >= 0) {
          expect(move.path[0]).toBe(before + 1);
          expect(move.path[move.path.length - 1]).toBe(move.to);
          if (before + state.dice! <= FINISHED_POS) {
            expect(move.path).toHaveLength(state.dice! + move.shortcuts.length);
          }
        } else {
          expect(move.path[0]).toBe(0);
          expect(move.shortcuts).toEqual([]);
        }
        expect(move.shortcuts.length).toBeLessThanOrEqual(MAX_ARROW_HOPS);
        for (const hop of move.shortcuts) {
          expect(hop.toPos).toBeGreaterThan(hop.fromPos);
          expect(hop.toPos).toBeLessThanOrEqual(LAST_TRACK_POS);
          expect(hop.fromTrack).toBe(trackIndexFor(state.currentColor, hop.fromPos));
          expect(hop.toTrack).toBe(trackIndexFor(state.currentColor, hop.toPos));
        }
        if (move.shortcuts.length > 0) shortcutMoves += 1;
        totalMoves += 1;

        const applied = applyMove(state, move.tokenId);
        state = applied.state;
        expect(state.tokens).toHaveLength(16);
        expect(state.tokens.every((t) => t.pos >= -1 && t.pos <= FINISHED_POS && Number.isInteger(t.pos))).toBe(true);
        expect(state.tokens.find((t) => t.id === move.tokenId)!.pos).toBe(move.to);
        for (const token of state.tokens) {
          // No token can ever rest on a track cell at position > 50 or inside another lane.
          if (token.pos >= 0 && token.pos <= 50) {
            const track = trackIndexFor(token.color, token.pos);
            expect(track).not.toBeNull();
          }
        }
        if (state.phase !== 'finished') {
          expect(countTeamHome(state.tokens, 1)).toBeLessThan(8);
          expect(countTeamHome(state.tokens, 2)).toBeLessThan(8);
        }
      }
      expect(safety).toBeLessThan(20000);
      expect(state.phase).toBe('finished');
      expect(state.ruleMode).toBe('arrow');
      expect(state.winnerTeam === 1 || state.winnerTeam === 2).toBe(true);
      expect(countTeamHome(state.tokens, state.winnerTeam!)).toBe(8);
      expect(countTeamHome(state.tokens, state.winnerTeam === 1 ? 2 : 1)).toBeLessThan(8);
    }

    // The simulation must genuinely exercise shortcut moves, not just trivially finish.
    expect(totalMoves).toBeGreaterThan(0);
    expect(shortcutMoves).toBeGreaterThan(0);
  });
});

describe('Classic rule-mode regression', () => {
  it('defaults to Classic and normalizes untrusted mode input', () => {
    expect(makeGame().ruleMode).toBe('classic');
    expect(arrowGame().ruleMode).toBe('arrow');
    expect(normalizeRuleMode('arrow')).toBe('arrow');
    expect(normalizeRuleMode('classic')).toBe('classic');
    expect(normalizeRuleMode('ARROW')).toBe('classic');
    expect(normalizeRuleMode('arrow ')).toBe('classic');
    expect(normalizeRuleMode(undefined)).toBe('classic');
    expect(normalizeRuleMode(null)).toBe('classic');
    expect(normalizeRuleMode(1)).toBe('classic');
    expect(normalizeRuleMode({ mode: 'arrow' })).toBe('classic');
  });

  it('never applies arrow shortcuts to Classic legal moves on arrow cells', () => {
    for (const raw of ARROW_LANDING_POSITIONS) {
      if (raw - 1 < 0) continue;
      const state = place(turnOf(makeGame(), 'red'), { 'red-0': raw - 1 });
      const rolled = applyRoll(state, 1);
      const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
      expect(move.to).toBe(raw);
      expect(move.shortcuts).toEqual([]);
      expect(move.path).toEqual([raw]);
      // Classic landing on a cell occupied by an opponent still captures there, unless safe.
      if (raw === 10) {
        // Red raw 10 = track 49; Blue pos 23 = track 49 (unsafe).
        const occupied = place(turnOf(makeGame(), 'red'), { 'red-0': 9, 'blue-0': 23 });
        const captured = applyRoll(occupied, 1).legalMoves.find((m) => m.tokenId === 'red-0')!;
        expect(captured.to).toBe(10);
        expect(captured.captures).toEqual(['blue-0']);
        expect(captured.shortcuts).toEqual([]);
      }
    }
  });

  it('computes the same moves when computeLegalMoves is called explicitly with classic mode', () => {
    const state = place(makeGame(), { 'red-0': 1, 'red-1': 4 });
    const classic = computeLegalMoves({ ...state, ruleMode: 'classic' }, 'red', 1);
    expect(classic.map((m) => m.to)).toEqual([2, 5]);
    expect(classic.every((m) => m.shortcuts.length === 0)).toBe(true);
    const arrow = computeLegalMoves({ ...state, ruleMode: 'arrow' }, 'red', 1);
    expect(arrow.map((m) => m.to)).toEqual([8, 8]);
    expect(arrow.every((m) => m.shortcuts.length > 0)).toBe(true);
  });

  it('keeps classic full-match simulation free of any shortcut records', () => {
    const rand = rng(99);
    let state = makeGame({
      gameId: 'classic-sim',
      players: COLORS.map((c) => player(c, true, 'hard')),
    });
    let moves = 0;
    let safety = 0;
    while (state.phase !== 'finished' && safety < 20000) {
      safety += 1;
      if (state.phase === 'awaiting_roll') {
        state = applyRoll(state, 1 + Math.floor(rand() * 6)).state;
        continue;
      }
      for (const m of state.legalMoves) expect(m.shortcuts).toEqual([]);
      const move = chooseAIMove(state, 'hard', rand);
      moves += 1;
      state = applyMove(state, move.tokenId).state;
      expect(state.lastAction?.shortcuts ?? []).toEqual([]);
      if (state.lastAction?.path) {
        expect(state.lastAction.path[state.lastAction.path.length - 1]).toBe(state.lastAction.to);
      }
    }
    expect(state.phase).toBe('finished');
    expect(moves).toBeGreaterThan(0);
  });
});
