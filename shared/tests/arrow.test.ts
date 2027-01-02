import { describe, expect, it } from 'vitest';
import {
  ARROW_DIRECTION_INDICATORS,
  ARROW_SHORTCUTS,
  ARROW_SHORTCUT_BY_TRACK,
  ARROW_TRIGGER_POS,
  BASE_POS,
  COLORS,
  FINISHED_POS,
  FIRST_HOME_LANE_POS,
  HOME_LANE_CELLS,
  LAST_TRACK_POS,
  MAIN_PATH,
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
  isProtectedPosition,
  normalizeRuleMode,
  threatAtTrack,
  trackIndexFor,
  type Color,
  type Difficulty,
  type GameConfig,
  type GameState,
  type PlayerConfig,
  type RuleMode,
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
 * Confirmed Ludo Star Arrow Mode shortcuts (docs/reference/ludo-star-arrow.png):
 * one curved arrow per color, triggered only by its owner landing exactly on
 * owner position 48, dropping into the first cell of its own home lane (pos 51).
 */
const EXPECTED_SHORTCUTS: ReadonlyArray<{ color: Color; fromTrack: number; fromCell: readonly [number, number]; toCell: readonly [number, number] }> = [
  { color: 'yellow', fromTrack: 9, fromCell: [6, 1], toCell: [7, 1] },
  { color: 'blue', fromTrack: 22, fromCell: [13, 6], toCell: [13, 7] },
  { color: 'red', fromTrack: 35, fromCell: [8, 13], toCell: [7, 13] },
  { color: 'green', fromTrack: 48, fromCell: [1, 8], toCell: [1, 7] },
];

/** Visual-only diagonal corner arrows: each is the normal clockwise +1 step. */
const EXPECTED_INDICATORS: ReadonlyArray<{ fromTrack: number; toTrack: number }> = [
  { fromTrack: 4, toTrack: 5 },
  { fromTrack: 17, toTrack: 18 },
  { fromTrack: 30, toTrack: 31 },
  { fromTrack: 43, toTrack: 44 },
];

/** Trigger cells from the removed provisional 12-arrow layout; none may exist any more. */
const OLD_PROVISIONAL_TRIGGERS = [2, 5, 10, 15, 18, 23, 28, 31, 36, 41, 44, 49];
const HOME_ENTRY_TRACKS = [11, 24, 37, 50];

function expectedHop(color: Color): ShortcutHop {
  return { fromTrack: (START_INDEX[color] + ARROW_TRIGGER_POS) % 52, toTrack: null, fromPos: 48, toPos: 51 };
}

describe('Arrow Mode board data', () => {
  it('defines exactly four verified color-specific curved-arrow shortcuts', () => {
    expect(ARROW_TRIGGER_POS).toBe(48);
    expect(FIRST_HOME_LANE_POS).toBe(51);
    expect(MAX_ARROW_HOPS).toBe(1);
    expect(ARROW_SHORTCUTS).toHaveLength(4);
    expect(ARROW_SHORTCUT_BY_TRACK.size).toBe(4);
    expect(
      ARROW_SHORTCUTS.map(({ color, fromTrack, fromPos, toPos, steps }) => ({ color, fromTrack, fromPos, toPos, steps })),
    ).toEqual(
      EXPECTED_SHORTCUTS.map(({ color, fromTrack }) => ({
        color,
        fromTrack,
        fromPos: 48,
        toPos: 51,
        steps: 3,
      })),
    );

    for (const expected of EXPECTED_SHORTCUTS) {
      const shortcut = ARROW_SHORTCUT_BY_TRACK.get(expected.fromTrack);
      expect(shortcut).toEqual({
        color: expected.color,
        fromTrack: expected.fromTrack,
        fromPos: 48,
        toPos: 51,
        steps: 3,
      });
      expect(ARROW_SHORTCUT_BY_TRACK.get(expected.fromTrack)?.color).toBe(expected.color);

      // Physical geometry: trigger cell matches MAIN_PATH, destination is the owner's first home-lane cell.
      expect(MAIN_PATH[expected.fromTrack]).toEqual(expected.fromCell);
      expect((START_INDEX[expected.color] + 48) % 52).toBe(expected.fromTrack);
      expect(HOME_LANE_CELLS[expected.color][0]).toEqual(expected.toCell);
      expect(expected.toCell).not.toEqual(expected.fromCell);
      expect(trackIndexFor(expected.color, 51)).toBeNull();

      // Trigger cells are plain shared-track cells: never starts, stars, entries or safe cells.
      expect(SAFE_TRACK_INDICES.has(expected.fromTrack)).toBe(false);
      expect(STAR_TRACK_INDICES.has(expected.fromTrack)).toBe(false);
      expect(Object.values(START_INDEX)).not.toContain(expected.fromTrack);
      expect(HOME_ENTRY_TRACKS).not.toContain(expected.fromTrack);
    }

    // Each trigger cell belongs to a different owner and color.
    expect(new Set(ARROW_SHORTCUTS.map((s) => s.fromTrack)).size).toBe(4);
    expect(new Set(ARROW_SHORTCUTS.map((s) => s.color)).size).toBe(4);
  });

  it('removes every trigger cell from the old provisional 12-arrow layout', () => {
    for (const oldTrack of OLD_PROVISIONAL_TRIGGERS) {
      expect(ARROW_SHORTCUT_BY_TRACK.has(oldTrack)).toBe(false);
    }
    const triggerTracks = ARROW_SHORTCUTS.map((s) => s.fromTrack).sort((a, b) => a - b);
    expect(triggerTracks).toEqual([9, 22, 35, 48]);
  });

  it('keeps the four diagonal corner arrows as shared, visual-only +1 direction indicators', () => {
    expect(ARROW_DIRECTION_INDICATORS).toEqual(EXPECTED_INDICATORS);
    expect(ARROW_DIRECTION_INDICATORS).toHaveLength(4);
    const triggerTracks = new Set(ARROW_SHORTCUTS.map((s) => s.fromTrack));

    for (const indicator of ARROW_DIRECTION_INDICATORS) {
      expect('color' in indicator).toBe(false);
      expect(indicator.toTrack).toBe(indicator.fromTrack + 1);
      expect(indicator.fromTrack).toBeGreaterThanOrEqual(0);
      expect(indicator.toTrack).toBeLessThanOrEqual(LAST_TRACK_POS);
      expect(triggerTracks.has(indicator.fromTrack)).toBe(false);
      expect(triggerTracks.has(indicator.toTrack)).toBe(false);
      // Every color can land on the corner cell with an ordinary dice move.
      for (const color of COLORS) {
        const rel = (indicator.toTrack - START_INDEX[color] + 52) % 52;
        expect(rel).toBeGreaterThan(0);
        expect(rel).toBeLessThanOrEqual(LAST_TRACK_POS);
        expect(trackIndexFor(color, rel)).toBe(indicator.toTrack);
      }
    }
    expect(new Set(ARROW_DIRECTION_INDICATORS.flatMap((i) => [i.fromTrack, i.toTrack])).size).toBe(8);
  });
});

describe('applyArrowShortcuts', () => {
  it('jumps an owner token landing exactly on position 48 into the first home-lane cell (51)', () => {
    for (const color of COLORS) {
      const res = applyArrowShortcuts(color, 48, 'arrow');
      expect(res.to).toBe(51);
      expect(res.path).toEqual([51]);
      expect(res.shortcuts).toEqual([expectedHop(color)]);
      expect(res.shortcuts[0].toTrack).toBeNull();
      expect(trackIndexFor(color, res.to)).toBeNull();
      expect(HOME_LANE_CELLS[color][0]).toEqual(EXPECTED_SHORTCUTS.find((s) => s.color === color)!.toCell);
    }
  });

  it('returns every non-48 landing unchanged in Arrow Mode', () => {
    for (const color of COLORS) {
      for (let raw = -2; raw <= FINISHED_POS; raw += 1) {
        if (raw === 48) continue;
        const res = applyArrowShortcuts(color, raw, 'arrow');
        expect(res).toEqual({ to: raw, path: [], shortcuts: [] });
      }
    }
    // Explicitly include diagonal markers, skipped cells, the entry cell and home lane.
    for (const raw of [4, 5, 17, 18, 30, 31, 43, 44, 47, 49, 50, 51, 52, 55, 56]) {
      for (const color of COLORS) {
        expect(applyArrowShortcuts(color, raw, 'arrow')).toEqual({ to: raw, path: [], shortcuts: [] });
      }
    }
  });

  it('returns raw targets unchanged in Classic mode and with the default rule mode', () => {
    for (const color of COLORS) {
      for (let raw = -2; raw <= FINISHED_POS; raw += 1) {
        expect(applyArrowShortcuts(color, raw, 'classic')).toEqual({ to: raw, path: [], shortcuts: [] });
        expect(applyArrowShortcuts(color, raw)).toEqual({ to: raw, path: [], shortcuts: [] });
      }
    }
  });

  it('only lets the owner color activate an arrow — other colors on the same cell are untouched', () => {
    for (const { color: owner, fromTrack } of EXPECTED_SHORTCUTS) {
      for (const color of COLORS) {
        const rel = (fromTrack - START_INDEX[color] + 52) % 52;
        expect(trackIndexFor(color, rel)).toBe(fromTrack);
        const res = applyArrowShortcuts(color, rel, 'arrow');
        if (color === owner) {
          expect(rel).toBe(48);
          expect(res.to).toBe(51);
          expect(res.shortcuts).toEqual([expectedHop(owner)]);
        } else {
          expect(rel).not.toBe(48);
          expect(res).toEqual({ to: rel, path: [], shortcuts: [] });
        }
      }
    }
  });

  it('never chains and always satisfies hop invariants (single hop into the home lane only)', () => {
    for (const color of COLORS) {
      for (let raw = -1; raw <= FINISHED_POS; raw += 1) {
        const res = applyArrowShortcuts(color, raw, 'arrow');
        expect(res.shortcuts.length).toBeLessThanOrEqual(MAX_ARROW_HOPS);
        if (raw === 48) {
          expect(res.to).toBe(51);
          expect(res.path).toEqual([51]);
          expect(res.shortcuts).toEqual([expectedHop(color)]);
          expect(res.shortcuts[0].toPos).toBe(FIRST_HOME_LANE_POS);
          expect(res.shortcuts[0].toPos).toBeGreaterThan(LAST_TRACK_POS);
          expect(res.shortcuts[0].toTrack).toBeNull();
        } else {
          expect(res.to).toBe(raw);
          expect(res.path).toEqual([]);
          expect(res.shortcuts).toEqual([]);
        }
      }
    }
  });
});

describe('Arrow Mode engine integration', () => {
  it('applies each color curve for every dice face that ends exactly on position 48', () => {
    for (const color of COLORS) {
      const hop = expectedHop(color);
      for (let dice = 1; dice <= 6; dice += 1) {
        const from = 48 - dice;
        const state = place(turnOf(arrowGame(), color), { [`${color}-0`]: from });
        const rolled = applyRoll(state, dice);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(move).toBeDefined();
        expect(move.from).toBe(from);
        expect(move.to).toBe(51);
        expect(move.finishes).toBe(false);
        expect(move.captures).toEqual([]);
        expect(move.shortcuts).toEqual([hop]);
        expect(move.path).toEqual([...Array.from({ length: dice }, (_, i) => from + 1 + i), 51]);
        // The jump skips owner positions 49 and 50 entirely; the animation never walks through them.
        expect(move.path.slice(0, -1).at(-1)).toBe(48);
        expect(move.path).not.toContain(49);
        expect(move.path).not.toContain(50);

        const applied = applyMove(rolled.state, `${color}-0`);
        expect(applied.state.tokens.find((t) => t.id === `${color}-0`)!.pos).toBe(51);
        expect(applied.state.lastAction).toMatchObject({
          type: 'move',
          color,
          from,
          to: 51,
          path: move.path,
          shortcuts: [hop],
          captured: [],
        });
        expect(applied.capturedTokens).toEqual([]);
        // Arrow Mode: landing on the owner's curved arrow always grants an extra
        // turn. A six adds its own separate reason but never a second bonus roll.
        const expectedReasons = dice === 6 ? ['six', 'arrow'] : ['arrow'];
        expect(applied.extraRoll).toBe(true);
        expect(applied.bonusReasons).toEqual(expectedReasons);
        expect(applied.state.bonusReasons).toEqual(expectedReasons);
        expect(applied.state.lastAction?.bonusReasons).toEqual(expectedReasons);
        expect(applied.state.currentColor).toBe(color);
        expect(applied.state.phase).toBe('awaiting_roll');
        expect(applied.state.consecutiveSixes).toBe(dice === 6 ? 1 : 0);
      }
    }
  });

  it('triggers only on exact landing at 48 — not before, after, while passing over, or from the arrow cell itself', () => {
    for (const color of COLORS) {
      const cases: Array<{ from: number; dice: number; expected: number; path: number[] }> = [
        { from: 46, dice: 1, expected: 47, path: [47] },
        { from: 47, dice: 2, expected: 49, path: [48, 49] },
        { from: 47, dice: 3, expected: 50, path: [48, 49, 50] },
        { from: 47, dice: 4, expected: 51, path: [48, 49, 50, 51] },
        { from: 48, dice: 1, expected: 49, path: [49] },
        { from: 48, dice: 2, expected: 50, path: [49, 50] },
        { from: 49, dice: 1, expected: 50, path: [50] },
        { from: 50, dice: 1, expected: 51, path: [51] },
      ];
      for (const c of cases) {
        const rolled = applyRoll(place(turnOf(arrowGame(), color), { [`${color}-0`]: c.from }), c.dice);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(move.to).toBe(c.expected);
        expect(move.path).toEqual(c.path);
        expect(move.shortcuts).toEqual([]);
      }
    }
  });

  it('never activates another color’s curved arrow when landing on its physical cell', () => {
    for (const { color: owner, fromTrack } of EXPECTED_SHORTCUTS) {
      for (const color of COLORS) {
        if (color === owner) continue;
        const rel = (fromTrack - START_INDEX[color] + 52) % 52;
        expect(rel).toBeGreaterThan(0);
        expect(rel).not.toBe(48);
        const state = place(turnOf(arrowGame(), color), { [`${color}-0`]: rel - 1 });
        const rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(trackIndexFor(color, rel)).toBe(fromTrack);
        expect(move.to).toBe(rel);
        expect(move.path).toEqual([rel]);
        expect(move.shortcuts).toEqual([]);
        expect(move.captures).toEqual([]);

        const applied = applyMove(rolled.state, `${color}-0`);
        expect(applied.state.tokens.find((t) => t.id === `${color}-0`)!.pos).toBe(rel);
        expect(trackIndexFor(color, rel)).toBe(fromTrack);
      }
    }
  });

  it('spares every token on the arrow cell and skipped cells 49–50, and captures nothing on the home-lane destination', () => {
    for (const { color: owner, fromTrack } of EXPECTED_SHORTCUTS) {
      // The previous color in turn order shares positions 9, 10, 11 with the owner's 48, 49, 50.
      const opponent = COLORS[(COLORS.indexOf(owner) + 3) % 4];
      const oppTrigger = (fromTrack - START_INDEX[opponent] + 52) % 52;
      expect(oppTrigger).toBe(9);
      expect(trackIndexFor(opponent, oppTrigger)).toBe(fromTrack);
      expect(trackIndexFor(opponent, oppTrigger + 1)).toBe((fromTrack + 1) % 52);
      expect(trackIndexFor(opponent, oppTrigger + 2)).toBe((fromTrack + 2) % 52);

      const state = place(turnOf(arrowGame(), owner), {
        [`${owner}-0`]: 47,
        [`${opponent}-0`]: oppTrigger, // standing on the arrow trigger cell (owner pos 48)
        [`${opponent}-1`]: oppTrigger + 1, // standing on skipped owner pos 49
        [`${opponent}-2`]: oppTrigger + 2, // standing on skipped owner pos 50 (entry cell)
        [`${opponent}-3`]: 52, // waiting safely in its own home lane
      });
      const rolled = applyRoll(state, 1);
      const move = rolled.legalMoves.find((m) => m.tokenId === `${owner}-0`)!;
      expect(move.to).toBe(51);
      expect(move.captures).toEqual([]);
      expect(move.shortcuts).toEqual([expectedHop(owner)]);
      expect(move.path).toEqual([48, 51]);

      const applied = applyMove(rolled.state, `${owner}-0`);
      const pos = (id: string) => applied.state.tokens.find((t) => t.id === id)!.pos;
      expect(pos(`${owner}-0`)).toBe(51);
      expect(pos(`${opponent}-0`)).toBe(oppTrigger);
      expect(pos(`${opponent}-1`)).toBe(oppTrigger + 1);
      expect(pos(`${opponent}-2`)).toBe(oppTrigger + 2);
      expect(pos(`${opponent}-3`)).toBe(52);
      expect(applied.capturedTokens).toEqual([]);
      expect(applied.state.lastAction?.captured).toEqual([]);
      expect(applied.state.lastAction?.path).toEqual([48, 51]);
      expect(applied.state.lastAction?.events).not.toContain('capture');
      // Arrow landing grants an extra turn (Arrow Mode only) even on a non-six.
      expect(applied.extraRoll).toBe(true);
      expect(applied.bonusReasons).toEqual(['arrow']);
      expect(applied.state.bonusReasons).toEqual(['arrow']);
      expect(applied.state.currentColor).toBe(owner);
      expect(applied.state.phase).toBe('awaiting_roll');
    }
  });

  it('evaluates the home-lane destination normally: protected, not finished, and still capturable never', () => {
    for (const color of COLORS) {
      // Even with safe cells disabled, a home lane is protected and cannot be captured.
      const openState = place(turnOf(arrowGame({ rules: { safeCells: false } }), color), { [`${color}-0`]: 47 });
      const rolled = applyRoll(openState, 1);
      const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
      expect(move.to).toBe(51);
      expect(move.finishes).toBe(false);
      expect(move.captures).toEqual([]);
      expect(isProtectedPosition(color, move.to, rolled.state.rules)).toBe(true);
      expect(trackIndexFor(color, move.to)).toBeNull();

      const applied = applyMove(rolled.state, `${color}-0`);
      expect(applied.state.tokens.find((t) => t.id === `${color}-0`)!.pos).toBe(51);
      expect(applied.playerFinishedAll).toBe(false);
      expect(applied.state.phase).toBe('awaiting_roll');
    }
  });

  it('leaves every position/dice combination valid and never creates a chain or invalid lane jump', () => {
    for (const color of COLORS) {
      for (let pos = 0; pos < FINISHED_POS; pos += 1) {
        for (let dice = 1; dice <= 6; dice += 1) {
          const state = place(arrowGame(), { [`${color}-0`]: pos });
          // Other tokens stay in base and may enter on a six; isolate the placed token.
          const ownMoves = computeLegalMoves(state, color, dice).filter((m) => m.tokenId === `${color}-0`);
          const raw = pos + dice;
          if (raw > FINISHED_POS) {
            // exactRollToFinish is on by default, so overshooting has no move.
            expect(ownMoves).toEqual([]);
            continue;
          }
          expect(ownMoves).toHaveLength(1);
          const move = ownMoves[0];
          expect(move.to).toBeGreaterThanOrEqual(0);
          expect(move.to).toBeLessThanOrEqual(FINISHED_POS);
          if (raw === 48) {
            expect(move.to).toBe(51);
            expect(move.shortcuts).toEqual([expectedHop(color)]);
            expect(move.path).toEqual([...Array.from({ length: dice }, (_, i) => pos + 1 + i), 51]);
            expect(move.path).not.toContain(49);
            expect(move.path).not.toContain(50);
            expect(move.captures).toEqual([]);
          } else {
            expect(move.to).toBe(raw);
            expect(move.shortcuts).toEqual([]);
            expect(move.path).toEqual(Array.from({ length: dice }, (_, i) => pos + 1 + i));
          }
        }
      }
    }
  });

  it('never treats diagonal corner indicators as extra movement', () => {
    for (const { fromTrack, toTrack } of ARROW_DIRECTION_INDICATORS) {
      for (const color of COLORS) {
        const rel = (fromTrack - START_INDEX[color] + 52) % 52;
        if (rel === 0) continue;
        const state = place(turnOf(arrowGame(), color), { [`${color}-0`]: rel - 1 });
        const rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(move.to).toBe(rel);
        expect(move.shortcuts).toEqual([]);
        expect(move.path).toEqual([rel]);
        // One normal clockwise step on the shared track: fromTrack -> toTrack.
        expect(trackIndexFor(color, rel)).toBe(fromTrack);
        expect((trackIndexFor(color, rel)! + 1) % 52).toBe(toTrack);
      }
    }
  });

  it('describes the shortcut move distinctly and logs its authoritative path and hop', () => {
    const state = place(turnOf(arrowGame(), 'red'), { 'red-0': 47 });
    const rolled = applyRoll(state, 1);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(describeMove(rolled.state, move, 1)).toBe('Red takes its arrow shortcut into the home lane.');

    const classicState = place(turnOf(makeGame(), 'red'), { 'red-0': 47 });
    const classicMove = applyRoll(classicState, 1).legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(classicMove.to).toBe(48);
    expect(describeMove(classicState, classicMove, 1)).toBe('Red advances a token 1 step.');

    const applied = applyMove(rolled.state, 'red-0');
    expect(applied.state.actionSeq).toBe(2);
    expect(applied.state.lastAction?.to).toBe(51);
    expect(applied.state.lastAction?.path).toEqual([48, 51]);
    expect(applied.state.lastAction?.shortcuts).toEqual([expectedHop('red')]);
    expect(applied.state.tokens.find((t) => t.id === 'red-0')!.pos).toBe(51);
  });
});

describe('Arrow Mode AI', () => {
  it('prefers a curved-arrow shortcut into the home lane over a quiet safe-square move', () => {
    // Red-0 at 47 + 1 lands on 48 -> jumps to home lane 51.
    // Red-1 at 33 + 1 lands on 34 -> track 21, a safe star.
    const rolled = applyRoll(place(turnOf(arrowGame(), 'red'), { 'red-0': 47, 'red-1': 33 }), 1);
    const shortcutMove = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    const quietMove = rolled.legalMoves.find((m) => m.tokenId === 'red-1')!;
    expect(shortcutMove.to).toBe(51);
    expect(shortcutMove.shortcuts).toEqual([expectedHop('red')]);
    expect(quietMove.to).toBe(34);
    expect(trackIndexFor('red', quietMove.to)).toBe(21);
    expect(SAFE_TRACK_INDICES.has(21)).toBe(true);
    expect(quietMove.shortcuts).toEqual([]);

    const hard = chooseAIMove(rolled.state, 'hard', rng(1));
    expect(hard.tokenId).toBe('red-0');
    expect(hard.to).toBe(51);
    expect(hard.shortcuts).toHaveLength(1);
  });

  it('does not treat a home-lane arrow as a threat to shared-track cells (Arrow vs Classic)', () => {
    // Blue-0 sits on pos 47. In Classic a roll of 1 lands on track 22 (blue pos 48).
    // In Arrow Mode that same roll triggers Blue's own curved arrow and leaves the shared track.
    const base = place(makeGame(), { 'blue-0': 47 });
    const arrowState: GameState = { ...base, ruleMode: 'arrow' as RuleMode };
    const classicState: GameState = { ...base, ruleMode: 'classic' as RuleMode };
    const blueTriggerTrack = (START_INDEX.blue + 48) % 52;
    expect(blueTriggerTrack).toBe(22);
    expect(trackIndexFor('blue', 48)).toBe(22);
    expect(threatAtTrack(classicState, 'red', 22)).toBeGreaterThan(0);
    expect(threatAtTrack(arrowState, 'red', 22)).toBe(0);

    // An opponent early on the track (Green at pos 4) never creates phantom shortcut threats either.
    const early = place(makeGame(), { 'green-0': 4 });
    const earlyArrow: GameState = { ...early, ruleMode: 'arrow' as RuleMode };
    expect(threatAtTrack(earlyArrow, 'red', 12)).toBe(0);
    expect(threatAtTrack({ ...early, ruleMode: 'classic' as RuleMode }, 'red', 12)).toBe(0);
    // Classic still sees the normal 1-step threat onto track 5? (4 + 1 = 5).
    expect(threatAtTrack({ ...early, ruleMode: 'classic' as RuleMode }, 'red', 5)).toBeGreaterThan(0);
    expect(threatAtTrack(earlyArrow, 'red', 5)).toBeGreaterThan(0);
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
          const raw = before + state.dice!;
          expect(move.path[0]).toBe(before + 1);
          expect(move.path[move.path.length - 1]).toBe(move.to);
          if (raw <= FINISHED_POS) {
            expect(move.path).toHaveLength(state.dice! + move.shortcuts.length);
          }
        } else {
          expect(move.path[0]).toBe(0);
          expect(move.shortcuts).toEqual([]);
        }
        expect(move.shortcuts.length).toBeLessThanOrEqual(MAX_ARROW_HOPS);
        for (const hop of move.shortcuts) {
          expect(hop).toEqual(expectedHop(state.currentColor));
          expect(hop.toPos).toBe(FIRST_HOME_LANE_POS);
          expect(hop.toTrack).toBeNull();
          expect(hop.fromTrack).toBe(trackIndexFor(state.currentColor, 48));
        }
        if (move.shortcuts.length > 0) {
          shortcutMoves += 1;
          expect(move.to).toBe(FIRST_HOME_LANE_POS);
          expect(move.path.at(-1)).toBe(FIRST_HOME_LANE_POS);
          expect(move.path).not.toContain(49);
          expect(move.path).not.toContain(50);
          expect(move.captures).toEqual([]);
          expect(move.finishes).toBe(false);
        }
        totalMoves += 1;

        const applied = applyMove(state, move.tokenId);
        state = applied.state;
        expect(state.tokens).toHaveLength(16);
        expect(state.tokens.every((t) => t.pos >= -1 && t.pos <= FINISHED_POS && Number.isInteger(t.pos))).toBe(true);
        expect(state.tokens.find((t) => t.id === move.tokenId)!.pos).toBe(move.to);
        for (const token of state.tokens) {
          // No token can ever rest on an off-track position in the 0..50 shared-track range.
          if (token.pos >= 0 && token.pos <= LAST_TRACK_POS) {
            const track = trackIndexFor(token.color, token.pos);
            expect(track).not.toBeNull();
            expect(MAIN_PATH[track!]).toBeDefined();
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

  it('never applies arrow shortcuts in Classic mode on trigger, skipped, or old provisional cells', () => {
    const landings = [2, 5, 10, 15, 18, 23, 28, 31, 36, 41, 44, 48, 49];
    for (const color of COLORS) {
      for (const raw of landings) {
        if (raw - 1 < 0) continue;
        const state = place(turnOf(makeGame(), color), { [`${color}-0`]: raw - 1 });
        const rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(move.to).toBe(raw);
        expect(move.shortcuts).toEqual([]);
        expect(move.path).toEqual([raw]);
      }
    }
  });

  it('still captures normally on a curved-arrow trigger cell in Classic mode', () => {
    // Red-0 at 47 + 1 lands on red pos 48 = track 35 in Classic. Blue-0 sits on track 35 (blue pos 9).
    const state = place(turnOf(makeGame(), 'red'), { 'red-0': 47, 'blue-0': 9 });
    expect(trackIndexFor('red', 48)).toBe(35);
    expect(trackIndexFor('blue', 9)).toBe(35);
    const rolled = applyRoll(state, 1);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.to).toBe(48);
    expect(move.shortcuts).toEqual([]);
    expect(move.captures).toEqual(['blue-0']);
    const applied = applyMove(rolled.state, 'red-0');
    expect(applied.state.tokens.find((t) => t.id === 'red-0')!.pos).toBe(48);
    expect(applied.state.tokens.find((t) => t.id === 'blue-0')!.pos).toBe(BASE_POS);
    expect(applied.state.lastAction?.shortcuts).toEqual([]);
    expect(applied.extraRoll).toBe(true);
  });

  it('computes different legal moves only in Arrow mode for the same pos-48 landing', () => {
    const state = place(makeGame(), { 'red-0': 47 });
    const classic = computeLegalMoves({ ...state, ruleMode: 'classic' }, 'red', 1);
    expect(classic.map((m) => m.to)).toEqual([48]);
    expect(classic.every((m) => m.shortcuts.length === 0)).toBe(true);
    const arrow = computeLegalMoves({ ...state, ruleMode: 'arrow' }, 'red', 1);
    expect(arrow.map((m) => m.to)).toEqual([51]);
    expect(arrow.every((m) => m.shortcuts.length === 1)).toBe(true);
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
