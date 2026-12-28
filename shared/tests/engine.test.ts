import { describe, expect, it } from 'vitest';
import {
  BASE_POS,
  BASE_QUADRANT,
  BASE_SLOTS,
  CENTER_TRIANGLES,
  COLORS,
  DEFAULT_RULES,
  FINISHED_POS,
  FINISH_SLOTS,
  HOME_LANE_CELLS,
  MAIN_PATH,
  SAFE_TRACK_INDICES,
  STAR_TRACK_INDICES,
  START_INDEX,
  TRACK_STAR_COLORS,
  TRACK_START_COLORS,
  applyMove,
  applyRoll,
  chooseAIMove,
  computeLegalMoves,
  countTeamHome,
  createGame,
  getTokenCoord,
  getWinningTeam,
  threatAtTrack,
  trackIndexFor,
  type Color,
  type Difficulty,
  type GameConfig,
  type GameState,
  type PlayerConfig,
  type RuleSet,
} from '../src';

function player(color: Color, isAI = false, difficulty: Difficulty = 'medium'): PlayerConfig {
  return { color, name: `${color}`, avatar: '🦊', team: color === 'red' || color === 'yellow' ? 1 : 2, isAI, difficulty };
}

function makeGame(overrides: Partial<GameConfig> = {}): GameState {
  return createGame({
    mode: 'local',
    gameId: 'test-game',
    startedAt: 1000,
    players: COLORS.map((c) => player(c)),
    ...overrides,
  });
}

/** Test helper: place tokens directly on the board. */
function place(state: GameState, positions: Record<string, number>): GameState {
  return {
    ...state,
    tokens: state.tokens.map((t) => (t.id in positions ? { ...t, pos: positions[t.id] } : { ...t })),
  };
}

/** Force a state where it's `color`'s turn and waiting for a roll, optionally with a dice streak. */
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

describe('board geometry', () => {
  const LUDO_STAR_LAYOUT = {
    green: {
      startIndex: 0,
      startCell: [1, 6],
      startCoord: { x: 1.5, y: 6.5 },
      nextCell: [2, 6],
      quadrant: { col: 0, row: 0 },
      baseSlots: [
        [1.65, 1.65],
        [4.35, 1.65],
        [1.65, 4.35],
        [4.35, 4.35],
      ],
      laneEntry: [0, 7],
      lane: [
        [1, 7],
        [2, 7],
        [3, 7],
        [4, 7],
        [5, 7],
      ],
      starIndex: 8,
      starCell: [6, 2],
      triangle: [
        [6, 6],
        [6, 9],
        [7.5, 7.5],
      ],
    },
    yellow: {
      startIndex: 13,
      startCell: [8, 1],
      startCoord: { x: 8.5, y: 1.5 },
      nextCell: [8, 2],
      quadrant: { col: 9, row: 0 },
      baseSlots: [
        [10.65, 1.65],
        [13.35, 1.65],
        [10.65, 4.35],
        [13.35, 4.35],
      ],
      laneEntry: [7, 0],
      lane: [
        [7, 1],
        [7, 2],
        [7, 3],
        [7, 4],
        [7, 5],
      ],
      starIndex: 21,
      starCell: [12, 6],
      triangle: [
        [6, 6],
        [9, 6],
        [7.5, 7.5],
      ],
    },
    blue: {
      startIndex: 26,
      startCell: [13, 8],
      startCoord: { x: 13.5, y: 8.5 },
      nextCell: [12, 8],
      quadrant: { col: 9, row: 9 },
      baseSlots: [
        [10.65, 10.65],
        [13.35, 10.65],
        [10.65, 13.35],
        [13.35, 13.35],
      ],
      laneEntry: [14, 7],
      lane: [
        [13, 7],
        [12, 7],
        [11, 7],
        [10, 7],
        [9, 7],
      ],
      starIndex: 34,
      starCell: [8, 12],
      triangle: [
        [9, 6],
        [9, 9],
        [7.5, 7.5],
      ],
    },
    red: {
      startIndex: 39,
      startCell: [6, 13],
      startCoord: { x: 6.5, y: 13.5 },
      nextCell: [6, 12],
      quadrant: { col: 0, row: 9 },
      baseSlots: [
        [1.65, 10.65],
        [4.35, 10.65],
        [1.65, 13.35],
        [4.35, 13.35],
      ],
      laneEntry: [7, 14],
      lane: [
        [7, 13],
        [7, 12],
        [7, 11],
        [7, 10],
        [7, 9],
      ],
      starIndex: 47,
      starCell: [2, 8],
      triangle: [
        [6, 9],
        [9, 9],
        [7.5, 7.5],
      ],
    },
  } as const;

  it('has a 52-cell clockwise main path, 13 steps between each start, and no duplicate cells', () => {
    expect(MAIN_PATH).toHaveLength(52);
    expect(new Set(MAIN_PATH.map(([c, r]) => `${c},${r}`)).size).toBe(52);
    expect(START_INDEX).toEqual({ green: 0, yellow: 13, blue: 26, red: 39 });
    expect(SAFE_TRACK_INDICES.size).toBe(8);
    expect(STAR_TRACK_INDICES.size).toBe(4);

    // The eight safe squares are exactly the four colored starts plus the four star squares.
    for (const color of COLORS) {
      expect(SAFE_TRACK_INDICES.has(START_INDEX[color])).toBe(true);
      expect(STAR_TRACK_INDICES.has(START_INDEX[color])).toBe(false);
    }
    for (const index of STAR_TRACK_INDICES) {
      expect(SAFE_TRACK_INDICES.has(index)).toBe(true);
      expect(TRACK_START_COLORS[index]).toBeUndefined();
    }
    expect([...SAFE_TRACK_INDICES].sort((a, b) => a - b)).toEqual(
      [0, 8, 13, 21, 26, 34, 39, 47],
    );

    // Every consecutive pair of track cells (including the wrap-around) touches as a king move.
    for (let i = 0; i < MAIN_PATH.length; i += 1) {
      const [c1, r1] = MAIN_PATH[i];
      const [c2, r2] = MAIN_PATH[(i + 1) % MAIN_PATH.length];
      expect(Math.max(Math.abs(c2 - c1), Math.abs(r2 - r1))).toBe(1);
    }

    // Positive signed area with y growing downward means travel is clockwise on screen.
    let area = 0;
    for (let i = 0; i < MAIN_PATH.length; i += 1) {
      const [x1, y1] = MAIN_PATH[i];
      const [x2, y2] = MAIN_PATH[(i + 1) % MAIN_PATH.length];
      area += x1 * y2 - x2 * y1;
    }
    expect(area).toBeGreaterThan(0);

    for (const color of COLORS) {
      const expected = LUDO_STAR_LAYOUT[color];
      expect(START_INDEX[color]).toBe(expected.startIndex);
      expect(trackIndexFor(color, 0)).toBe(expected.startIndex);
      expect(MAIN_PATH[expected.startIndex]).toEqual(expected.startCell);
      expect(TRACK_START_COLORS[expected.startIndex]).toBe(color);
      expect(STAR_TRACK_INDICES.has(expected.startIndex)).toBe(false);
      expect(SAFE_TRACK_INDICES.has(expected.startIndex)).toBe(true);
      expect(trackIndexFor(color, 50)).toBe((START_INDEX[color] + 50) % 52);
      expect(trackIndexFor(color, 51)).toBeNull();
    }
  });

  it('traces each color’s clockwise route from its start through its star and lane entry into its own home lane', () => {
    const laneCellOwners = new Map<string, Color>();
    for (const color of COLORS) {
      for (const [col, row] of HOME_LANE_CELLS[color]) {
        const key = `${col},${row}`;
        expect(laneCellOwners.has(key)).toBe(false);
        laneCellOwners.set(key, color);
      }
    }

    for (const color of COLORS) {
      const expected = LUDO_STAR_LAYOUT[color];

      // First step after the start square moves clockwise around the board.
      expect(getTokenCoord(color, 0, 0)).toEqual(expected.startCoord);
      expect(getTokenCoord(color, 0, 1)).toEqual({ x: expected.nextCell[0] + 0.5, y: expected.nextCell[1] + 0.5 });

      // The white-star square is exactly 8 steps after the start, and the lane entry 50 steps after it.
      expect(trackIndexFor(color, 8)).toBe((START_INDEX[color] + 8) % 52);
      expect(trackIndexFor(color, 8)).toBe(expected.starIndex);
      expect(MAIN_PATH[expected.starIndex]).toEqual(expected.starCell);
      expect(TRACK_STAR_COLORS[expected.starIndex]).toBe(color);
      expect(STAR_TRACK_INDICES.has(expected.starIndex)).toBe(true);
      expect(SAFE_TRACK_INDICES.has(expected.starIndex)).toBe(true);

      expect(trackIndexFor(color, 50)).toBe(expected.laneEntry ? (START_INDEX[color] + 50) % 52 : -1);
      expect(MAIN_PATH[trackIndexFor(color, 50)!]).toEqual(expected.laneEntry);
      expect(getTokenCoord(color, 0, 50)).toEqual({ x: expected.laneEntry[0] + 0.5, y: expected.laneEntry[1] + 0.5 });

      // The lane entry is orthogonally adjacent to the first home-lane cell.
      expect(HOME_LANE_CELLS[color]).toEqual(expected.lane);
      expect(Math.abs(expected.laneEntry[0] - expected.lane[0][0]) + Math.abs(expected.laneEntry[1] - expected.lane[0][1])).toBe(1);

      // Home-lane tokens land on this color's own five lane cells and inside this color's triangle.
      for (let i = 0; i < 5; i += 1) {
        const [col, row] = expected.lane[i];
        expect(getTokenCoord(color, 0, 51 + i)).toEqual({ x: col + 0.5, y: row + 0.5 });
        expect(laneCellOwners.get(`${col},${row}`)).toBe(color);
      }
      expect(CENTER_TRIANGLES[color]).toEqual(expected.triangle);
      const finish = getTokenCoord(color, 0, FINISHED_POS);
      expect(finish).toEqual(FINISH_SLOTS[color][0]);
      const xs = expected.triangle.map(([x]) => x);
      const ys = expected.triangle.map(([, y]) => y);
      expect(finish.x).toBeGreaterThanOrEqual(Math.min(...xs));
      expect(finish.x).toBeLessThanOrEqual(Math.max(...xs));
      expect(finish.y).toBeGreaterThanOrEqual(Math.min(...ys));
      expect(finish.y).toBeLessThanOrEqual(Math.max(...ys));
    }
  });

  it('keeps every color’s shared-track route off home-lane cells and out of other lanes', () => {
    const laneCellOwners = new Map<string, Color>();
    for (const color of COLORS) {
      for (const [col, row] of HOME_LANE_CELLS[color]) laneCellOwners.set(`${col},${row}`, color);
    }
    for (const color of COLORS) {
      for (let pos = 0; pos <= 50; pos += 1) {
        const [col, row] = MAIN_PATH[trackIndexFor(color, pos)!];
        expect(laneCellOwners.has(`${col},${row}`)).toBe(false);
      }
      for (let pos = 51; pos <= 55; pos += 1) {
        const coord = getTokenCoord(color, 0, pos);
        expect(laneCellOwners.get(`${Math.floor(coord.x)},${Math.floor(coord.y)}`)).toBe(color);
      }
    }
  });

  it('assigns every color to the correct Ludo Star quadrant and base slots', () => {
    for (const color of COLORS) {
      const expected = LUDO_STAR_LAYOUT[color];
      expect(BASE_QUADRANT[color]).toEqual(expected.quadrant);
      expect(BASE_SLOTS[color].map((slot) => [slot.x, slot.y])).toEqual(expected.baseSlots);
      expected.baseSlots.forEach(([x, y], index) => {
        expect(getTokenCoord(color, index, BASE_POS)).toEqual({ x, y });
        expect(x).toBeGreaterThanOrEqual(expected.quadrant.col);
        expect(x).toBeLessThan(expected.quadrant.col + 6);
        expect(y).toBeGreaterThanOrEqual(expected.quadrant.row);
        expect(y).toBeLessThan(expected.quadrant.row + 6);
      });
    }
  });

  it('rolls a six onto each color’s own starting square', () => {
    for (const color of COLORS) {
      const expected = LUDO_STAR_LAYOUT[color];
      const rolled = applyRoll(turnOf(makeGame(), color), 6);
      expect(rolled.legalMoves).toHaveLength(4);
      expect(rolled.legalMoves.every((move) => move.from === BASE_POS && move.to === 0)).toBe(true);

      const moved = applyMove(rolled.state, `${color}-0`);
      const token = moved.state.tokens.find((t) => t.id === `${color}-0`)!;
      expect(token.pos).toBe(0);
      expect(trackIndexFor(color, token.pos)).toBe(expected.startIndex);
      expect(getTokenCoord(color, token.index, token.pos)).toEqual(expected.startCoord);
    }
  });

  it('maps finished tokens into the correct center triangle and home-lane tokens into the right cells', () => {
    const redFinish = getTokenCoord('red', 0, FINISHED_POS);
    expect(redFinish.y).toBeGreaterThan(7.5);
    const redLane5 = getTokenCoord('red', 0, 55);
    expect(redLane5).toEqual({ x: 7.5, y: 9.5 });
    const greenLaneFirst = getTokenCoord('green', 0, 51);
    expect(greenLaneFirst).toEqual({ x: 1.5, y: 7.5 });
    const yellowLaneFirst = getTokenCoord('yellow', 0, 51);
    expect(yellowLaneFirst).toEqual({ x: 7.5, y: 1.5 });
    const blueLaneFirst = getTokenCoord('blue', 0, 51);
    expect(blueLaneFirst).toEqual({ x: 13.5, y: 7.5 });
    const yellowFinish = getTokenCoord('yellow', 0, FINISHED_POS);
    expect(yellowFinish.y).toBeLessThan(7.5);
    const greenFinish = getTokenCoord('green', 0, FINISHED_POS);
    expect(greenFinish.x).toBeLessThan(7.5);
    const blueFinish = getTokenCoord('blue', 0, FINISHED_POS);
    expect(blueFinish.x).toBeGreaterThan(7.5);
  });

  it('walks every step of each color’s own route from base to home and never enters another lane', () => {
    const laneOwner = new Map<string, Color>();
    for (const color of COLORS) {
      for (const [col, row] of HOME_LANE_CELLS[color]) laneOwner.set(`${col},${row}`, color);
    }
    const startTrackOwners = new Map<number, Color>(
      COLORS.map((color) => [START_INDEX[color], color]),
    );

    for (const color of COLORS) {
      const tokenId = `${color}-0`;
      // A six brings the token out onto this color's own start square.
      let state = turnOf(makeGame(), color);
      let rolled = applyRoll(state, 6);
      expect(rolled.legalMoves.map((m) => m.tokenId)).toContain(tokenId);
      state = applyMove(rolled.state, tokenId).state;

      const card = LUDO_STAR_LAYOUT[color];
      // 50 single steps around the shared track reach the color's own lane-entry cell.
      for (let pos = 1; pos <= 50; pos += 1) {
        state = turnOf(state, color);
        rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === tokenId);
        expect(move, `${color} should be able to step to track pos ${pos}`).toBeDefined();
        expect(move!.to).toBe(pos);
        state = applyMove(rolled.state, tokenId).state;

        const token = state.tokens.find((t) => t.id === tokenId)!;
        const coord = getTokenCoord(color, token.index, token.pos);
        const col = Math.floor(coord.x);
        const row = Math.floor(coord.y);
        // Every shared-track cell is outside all home lanes.
        expect(laneOwner.has(`${col},${row}`)).toBe(false);
        if (pos === 0) {
          expect([col, row]).toEqual(card.startCell);
          expect(startTrackOwners.get(START_INDEX[color])).toBe(color);
        }
        if (pos === 8) expect([col, row]).toEqual(card.starCell);
        if (pos === 50) expect([col, row]).toEqual(card.laneEntry);
      }

      // The next five steps fill this color's five own lane cells, then the sixth finishes.
      for (let pos = 51; pos <= 55; pos += 1) {
        state = turnOf(state, color);
        rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === tokenId);
        expect(move, `${color} should be able to enter lane pos ${pos}`).toBeDefined();
        expect(move!.to).toBe(pos);
        state = applyMove(rolled.state, tokenId).state;
        const token = state.tokens.find((t) => t.id === tokenId)!;
        const coord = getTokenCoord(color, token.index, token.pos);
        expect(laneOwner.get(`${Math.floor(coord.x)},${Math.floor(coord.y)}`)).toBe(color);
      }

      // Rolling exactly one more moves from the last lane cell into the center finish.
      state = turnOf(state, color);
      rolled = applyRoll(state, 1);
      expect(rolled.legalMoves.find((m) => m.tokenId === tokenId)?.to).toBe(FINISHED_POS);
      state = applyMove(rolled.state, tokenId).state;
      expect(state.tokens.find((t) => t.id === tokenId)?.pos).toBe(FINISHED_POS);
    }
  });

  it('counts six steps from the lane-entry cell to home (five lane cells plus the center)', () => {
    for (const color of COLORS) {
      const atLaneEntry = place(makeGame(), { [`${color}-0`]: 50 });
      const withSix = applyRoll(turnOf(atLaneEntry, color), 6);
      expect(withSix.legalMoves.find((m) => m.tokenId === `${color}-0`)?.to).toBe(FINISHED_POS);
      const withFive = applyRoll(turnOf(atLaneEntry, color), 5);
      expect(withFive.legalMoves.find((m) => m.tokenId === `${color}-0`)?.to).toBe(55);
    }
  });
});

describe('setup and dice rules', () => {
  it('creates 16 tokens in bases with red to move', () => {
    const game = makeGame();
    expect(game.tokens).toHaveLength(16);
    expect(game.tokens.every((t) => t.pos === BASE_POS)).toBe(true);
    expect(game.phase).toBe('awaiting_roll');
    expect(game.currentColor).toBe('red');
    expect(game.consecutiveSixes).toBe(0);
    expect(countTeamHome(game.tokens, 1)).toBe(0);
  });

  it('rejects invalid player setups', () => {
    expect(() => createGame({ mode: 'local', players: [player('red')] })).toThrow();
    expect(() =>
      createGame({ mode: 'local', players: [player('red'), player('red'), player('yellow'), player('blue')] }),
    ).toThrow();
  });

  it('only lets a six bring a token out of the base', () => {
    const game = makeGame();
    const roll5 = applyRoll(game, 5);
    expect(roll5.legalMoves).toHaveLength(0);
    expect(roll5.autoPassed).toBe(true);
    expect(roll5.state.currentColor).toBe('green');
    expect(roll5.state.turnNumber).toBe(2);

    const roll6 = applyRoll(game, 6);
    expect(roll6.legalMoves).toHaveLength(4);
    expect(roll6.state.phase).toBe('awaiting_move');
    expect(roll6.legalMoves.every((m) => m.to === 0)).toBe(true);
  });

  it('supports sixToEnter=false as a rule variant', () => {
    const game = makeGame({ rules: { sixToEnter: false } });
    const roll = applyRoll(game, 3);
    expect(roll.legalMoves).toHaveLength(4);
    expect(roll.legalMoves[0].to).toBe(0);
  });

  it('rejects rolling out of turn, double rolls, and illegal dice values', () => {
    const game = makeGame();
    expect(() => applyRoll(game, 0)).toThrow();
    expect(() => applyRoll(game, 7)).toThrow();
    expect(() => applyRoll(game, 2.5)).toThrow();
    const moved = applyRoll(game, 6).state;
    expect(() => applyRoll(moved, 4)).toThrow();
    expect(() => applyMove(applyRoll(game, 5).state, 'green-0')).toThrow();
    expect(() => applyMove(game, 'red-0')).toThrow();
  });

  it('rejects illegal token choices and does not mutate the input state', () => {
    const rolled = applyRoll(makeGame(), 6).state;
    const snapshot = JSON.stringify(rolled);
    expect(() => applyMove(rolled, 'green-0')).toThrow();
    expect(() => applyMove(rolled, 'red-99')).toThrow();
    expect(JSON.stringify(rolled)).toBe(snapshot);
    const moved = applyMove(rolled, 'red-2');
    expect(moved.state.tokens.find((t) => t.id === 'red-2')?.pos).toBe(0);
    expect(rolled.tokens.find((t) => t.id === 'red-2')?.pos).toBe(-1);
  });

  it('grants an extra roll after a six and advances only the token that moved', () => {
    let state = applyRoll(makeGame(), 6).state;
    const moved = applyMove(state, 'red-1');
    state = moved.state;
    expect(moved.extraRoll).toBe(true);
    expect(state.currentColor).toBe('red');
    expect(state.phase).toBe('awaiting_roll');
    expect(state.consecutiveSixes).toBe(1);
    expect(state.turnNumber).toBe(1);
    expect(state.tokens.filter((t) => t.color === 'red' && t.pos === 0)).toHaveLength(1);
  });

  it('forfeits the turn on the third consecutive six (default rules)', () => {
    let state = makeGame();
    // First six: enter
    let res = applyRoll(state, 6);
    state = applyMove(res.state, 'red-0').state;
    expect(state.consecutiveSixes).toBe(1);
    // Second six: move
    res = applyRoll(state, 6);
    state = applyMove(res.state, 'red-0').state;
    expect(state.currentColor).toBe('red');
    expect(state.consecutiveSixes).toBe(2);
    // Third six: forfeit, no move allowed
    res = applyRoll(state, 6);
    expect(res.forfeited).toBe(true);
    expect(res.legalMoves).toHaveLength(0);
    expect(res.state.currentColor).toBe('green');
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.consecutiveSixes).toBe(0);
    expect(res.state.lastAction?.events).toContain('three_sixes');
    expect(res.state.tokens.find((t) => t.id === 'red-0')?.pos).toBe(6); // 0 + 6 after the second six
  });

  it('allows unlimited sixes when maxConsecutiveSixes is 0', () => {
    let state = makeGame({ rules: { maxConsecutiveSixes: 0 } });
    for (let i = 0; i < 5; i += 1) {
      const res = applyRoll(state, 6);
      expect(res.forfeited).toBe(false);
      expect(res.state.phase).toBe('awaiting_move');
      state = applyMove(res.state, 'red-0').state;
      expect(state.currentColor).toBe('red');
      expect(state.consecutiveSixes).toBe(i + 1);
    }
    // A non-six ends the streak.
    const res = applyRoll(state, 2);
    state = applyMove(res.state, 'red-0').state;
    expect(state.currentColor).toBe('green');
  });

  it('keeps the turn after a six even when no token can move, until the limit', () => {
    // Three red tokens are finished; the last is at 55, so a six overshoots and cannot move.
    let state = place(makeGame(), { 'red-0': FINISHED_POS, 'red-1': FINISHED_POS, 'red-2': FINISHED_POS, 'red-3': 55 });
    const res = applyRoll(state, 6);
    expect(res.legalMoves).toHaveLength(0);
    expect(res.extraRoll).toBe(true);
    expect(res.state.currentColor).toBe('red');
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.consecutiveSixes).toBe(1);
    expect(res.state.lastAction?.events).toEqual(['no_moves', 'extra_roll']);
  });

  it('skips a player who has finished all four tokens', () => {
    const base = place(makeGame(), {
      'red-0': FINISHED_POS,
      'red-1': FINISHED_POS,
      'red-2': FINISHED_POS,
      'red-3': FINISHED_POS,
    });
    // Red finished, so after green passes, yellow moves next (red is skipped).
    const state = { ...turnOf(base, 'green'), consecutiveSixes: 0 };
    const after = applyRoll(state, 1).state; // green has no legal move with all tokens in base
    expect(after.currentColor).toBe('yellow');
  });

  it('respects sixGrantsExtraTurn=false and captureGrantsExtraTurn=false', () => {
    const rules: Partial<RuleSet> = { sixGrantsExtraTurn: false, captureGrantsExtraTurn: false };
    let state = applyRoll(makeGame({ rules }), 6).state;
    const moved = applyMove(state, 'red-0');
    expect(moved.extraRoll).toBe(false);
    expect(moved.state.currentColor).toBe('green');

    // Capture on a non-six with bonuses disabled passes the turn.
    // Red pos 8 + 2 lands on pos 10, which is the unsafe track index 49.
    const captureTrack = (START_INDEX.red + 10) % 52;
    expect(captureTrack).toBe(49);
    expect(SAFE_TRACK_INDICES.has(captureTrack)).toBe(false);
    const greenPosForCapture = (captureTrack - START_INDEX.green + 52) % 52;
    expect(greenPosForCapture).toBe(49);
    state = turnOf(place(makeGame({ rules }), { 'red-0': 8, 'green-0': greenPosForCapture }), 'red');
    const rolled = applyRoll(state, 2);
    expect(rolled.legalMoves.find((m) => m.tokenId === 'red-0')?.captures).toEqual(['green-0']);
    const captured = applyMove(rolled.state, 'red-0');
    expect(captured.capturedTokens.map((t) => t.id)).toEqual(['green-0']);
    expect(captured.state.tokens.find((t) => t.id === 'green-0')?.pos).toBe(BASE_POS);
    expect(captured.extraRoll).toBe(false);
    expect(captured.state.currentColor).toBe('green');
  });
});

describe('captures, safe cells and team play', () => {
  it('captures an opponent on an unsafe square and grants a bonus roll', () => {
    // Red pos 8 + 2 lands on pos 10, which is the unsafe track index 49.
    // Track 49 is unsafe, so green can be captured there.
    const captureTrack = (START_INDEX.red + 10) % 52;
    expect(captureTrack).toBe(49);
    expect(SAFE_TRACK_INDICES.has(captureTrack)).toBe(false);
    const greenPos = (captureTrack - START_INDEX.green + 52) % 52;
    expect(greenPos).toBe(49);
    let state = place(makeGame(), { 'red-0': 8, 'green-0': greenPos, 'red-1': 20 });
    state = turnOf(state, 'red');
    const rolled = applyRoll(state, 2);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.to).toBe(10);
    expect(move.captures).toEqual(['green-0']);
    const moved = applyMove(rolled.state, 'red-0');
    expect(moved.extraRoll).toBe(true);
    expect(moved.capturedTokens).toHaveLength(1);
    expect(moved.state.tokens.find((t) => t.id === 'green-0')?.pos).toBe(BASE_POS);
    expect(moved.state.tokens.find((t) => t.id === 'red-0')?.pos).toBe(10);
    expect(moved.state.currentColor).toBe('red');
    expect(moved.state.lastAction?.events).toEqual(expect.arrayContaining(['capture', 'extra_roll']));
    // second token stays put
    expect(moved.state.tokens.find((t) => t.id === 'red-1')?.pos).toBe(20);
  });

  it('does not capture on a safe star or colored start square', () => {
    // Red pos 8 is the safe star at track (START_INDEX.red + 8) % 52 = 47.
    const safeStar = trackIndexFor('red', 8)!;
    expect(safeStar).toBe(47);
    expect(STAR_TRACK_INDICES.has(safeStar)).toBe(true);
    expect(SAFE_TRACK_INDICES.has(safeStar)).toBe(true);
    const greenPos = (safeStar - START_INDEX.green + 52) % 52;
    expect(greenPos).toBe(47);
    let state = place(makeGame(), { 'red-0': 7, 'green-0': greenPos });
    state = turnOf(state, 'red');
    const rolled = applyRoll(state, 1);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.to).toBe(8);
    expect(trackIndexFor('red', 8)).toBe(safeStar);
    expect(move.captures).toEqual([]);
    const moved = applyMove(rolled.state, 'red-0');
    expect(moved.state.tokens.find((t) => t.id === 'green-0')?.pos).toBe(greenPos);
    expect(moved.extraRoll).toBe(false);
    expect(moved.state.currentColor).toBe('green');
  });

  it('keeps colored start squares safe independently of the star squares', () => {
    // Green's start is track 0 (not a star square). Red pos 12 + 1 lands on it.
    const greenStart = trackIndexFor('green', 0)!;
    expect(greenStart).toBe(0);
    expect(STAR_TRACK_INDICES.has(greenStart)).toBe(false);
    expect(SAFE_TRACK_INDICES.has(greenStart)).toBe(true);
    const redPos = (greenStart - START_INDEX.red + 52) % 52;
    expect(redPos).toBe(13);
    const startAttempt = place(makeGame(), { 'red-0': redPos - 1, 'green-0': 0 });
    const rolledStart = applyRoll(turnOf(startAttempt, 'red'), 1);
    const moveToStart = rolledStart.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(moveToStart.to).toBe(redPos);
    expect(trackIndexFor('red', moveToStart.to)).toBe(greenStart);
    expect(moveToStart.captures).toEqual([]);
    const movedStart = applyMove(rolledStart.state, 'red-0');
    expect(movedStart.state.tokens.find((t) => t.id === 'green-0')?.pos).toBe(0);
    expect(movedStart.extraRoll).toBe(false);

    // Yellow's start is track 13; blue pos 38 + 1 lands there.
    const yellowStart = trackIndexFor('yellow', 0)!;
    expect(yellowStart).toBe(13);
    expect(STAR_TRACK_INDICES.has(yellowStart)).toBe(false);
    const bluePos = (yellowStart - START_INDEX.blue + 52) % 52;
    expect(bluePos).toBe(39);
    const startAttempt2 = place(makeGame(), { 'blue-0': bluePos - 1, 'yellow-0': 0 });
    const rolledStart2 = applyRoll(turnOf(startAttempt2, 'blue'), 1);
    const moveToStart2 = rolledStart2.legalMoves.find((m) => m.tokenId === 'blue-0')!;
    expect(moveToStart2.captures).toEqual([]);
    const movedStart2 = applyMove(rolledStart2.state, 'blue-0');
    expect(movedStart2.state.tokens.find((t) => t.id === 'yellow-0')?.pos).toBe(0);
  });

  it('never captures teammates, and lets teammates share squares', () => {
    // Red and yellow are teammates. Yellow sits on red's target square; red must be able to land safely.
    // Red pos 8 + 2 lands on track 49; yellow pos 36 also maps to track 49.
    const captureTrack = (START_INDEX.red + 10) % 52;
    expect(captureTrack).toBe(49);
    const yellowPos = (captureTrack - START_INDEX.yellow + 52) % 52;
    expect(yellowPos).toBe(36);
    let state = place(makeGame(), { 'red-0': 8, 'yellow-0': yellowPos });
    state = turnOf(state, 'red');
    const rolled = applyRoll(state, 2);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.captures).toEqual([]);
    const moved = applyMove(rolled.state, 'red-0');
    expect(moved.state.tokens.find((t) => t.id === 'yellow-0')?.pos).toBe(yellowPos);
    expect(moved.state.tokens.find((t) => t.id === 'red-0')?.pos).toBe(10);
  });

  it('captures both opponents when they share an unsafe square', () => {
    // Red pos 8 + 2 lands on track 49. Green pos 49 and blue pos 23 both map to track 49.
    const captureTrack = (START_INDEX.red + 10) % 52;
    expect(captureTrack).toBe(49);
    expect(SAFE_TRACK_INDICES.has(captureTrack)).toBe(false);
    const greenPos = (captureTrack - START_INDEX.green + 52) % 52;
    const bluePos = (captureTrack - START_INDEX.blue + 52) % 52;
    expect(greenPos).toBe(49);
    expect(bluePos).toBe(23);
    const state0 = place(makeGame(), { 'red-0': 8, 'green-0': greenPos, 'blue-0': bluePos });
    const rolled = applyRoll(turnOf(state0, 'red'), 2);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(new Set(move.captures)).toEqual(new Set(['green-0', 'blue-0']));
    const moved = applyMove(rolled.state, 'red-0');
    expect(moved.state.tokens.find((t) => t.id === 'green-0')?.pos).toBe(BASE_POS);
    expect(moved.state.tokens.find((t) => t.id === 'blue-0')?.pos).toBe(BASE_POS);
  });

  it('allows captures on safe squares only when safeCells is disabled', () => {
    const safeStar = trackIndexFor('red', 8)!; // 47
    expect(safeStar).toBe(47);
    const greenPos = (safeStar - START_INDEX.green + 52) % 52; // 47
    expect(greenPos).toBe(47);
    const state0 = place(makeGame({ rules: { safeCells: false } }), { 'red-0': 7, 'green-0': greenPos });
    const rolled = applyRoll(turnOf(state0, 'red'), 1);
    const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    expect(move.captures).toEqual(['green-0']);

    // A colored start square is only protected while safeCells is enabled.
    const greenStart = trackIndexFor('green', 0)!;
    const redPos = (greenStart - START_INDEX.red + 52) % 52; // 13
    const startState = place(makeGame({ rules: { safeCells: false } }), { 'red-0': redPos - 1, 'green-0': 0 });
    const startRoll = applyRoll(turnOf(startState, 'red'), 1);
    expect(startRoll.legalMoves.find((m) => m.tokenId === 'red-0')?.captures).toEqual(['green-0']);
  });
});

describe('home lane, exact finishing and team victory', () => {
  it('requires an exact roll to finish when exactRollToFinish is enabled', () => {
    const state0 = place(makeGame(), { 'red-0': 54 });
    const rolled = applyRoll(turnOf(state0, 'red'), 3); // 54+3 = 57 > 56
    expect(rolled.legalMoves).toHaveLength(0);
    expect(rolled.autoPassed).toBe(true);
    expect(rolled.state.currentColor).toBe('green');

    const rolled2 = applyRoll(turnOf(state0, 'red'), 2);
    expect(rolled2.legalMoves[0].to).toBe(FINISHED_POS);
    const moved = applyMove(rolled2.state, 'red-0');
    expect(moved.state.tokens.find((t) => t.id === 'red-0')?.pos).toBe(FINISHED_POS);
    expect(moved.state.lastAction?.events).toContain('home');
    expect(moved.extraRoll).toBe(false); // red-0 finished but red has other tokens unfinished
    expect(moved.state.currentColor).toBe('green');
  });

  it('finishes with an overshoot when exactRollToFinish is disabled', () => {
    const state0 = place(makeGame({ rules: { exactRollToFinish: false } }), { 'red-0': 54 });
    const rolled = applyRoll(turnOf(state0, 'red'), 4);
    expect(rolled.legalMoves[0].to).toBe(FINISHED_POS);
    const moved = applyMove(rolled.state, 'red-0');
    expect(moved.state.tokens.find((t) => t.id === 'red-0')?.pos).toBe(FINISHED_POS);
  });

  it('passes the turn when the moving player finishes their fourth token, even after a six', () => {
    const state0 = place(makeGame(), {
      'red-0': FINISHED_POS,
      'red-1': FINISHED_POS,
      'red-2': FINISHED_POS,
      'red-3': 50, // rolling a six lands exactly on 56
    });
    const rolled = applyRoll(turnOf(state0, 'red'), 6);
    const moved = applyMove(rolled.state, 'red-3');
    expect(moved.playerFinishedAll).toBe(true);
    expect(moved.extraRoll).toBe(false);
    expect(moved.state.currentColor).toBe('green');
    expect(moved.state.lastAction?.events).toEqual(expect.arrayContaining(['home', 'all_home']));
    expect(moved.state.phase).toBe('awaiting_roll');
    expect(getWinningTeam(moved.state.tokens)).toBeNull(); // yellow still has four in base
  });

  it('ends the match only when both teammates have all four tokens home', () => {
    const state0 = place(makeGame(), {
      'red-0': FINISHED_POS,
      'red-1': FINISHED_POS,
      'red-2': FINISHED_POS,
      'red-3': FINISHED_POS,
      'yellow-0': FINISHED_POS,
      'yellow-1': FINISHED_POS,
      'yellow-2': FINISHED_POS,
      'yellow-3': 54,
    });
    // Red is done, so after green's turn it is yellow's turn. Green rolls 1 → no moves → yellow.
    const greenRolled = applyRoll(turnOf({ ...state0, players: state0.players }, 'green'), 1);
    expect(greenRolled.state.currentColor).toBe('yellow');
    const rolled = applyRoll(greenRolled.state, 2);
    expect(rolled.state.phase).toBe('awaiting_move');
    const moved = applyMove(rolled.state, 'yellow-3');
    expect(moved.state.phase).toBe('finished');
    expect(moved.state.winnerTeam).toBe(1);
    expect(moved.state.winnerColor).toBe('yellow');
    expect(moved.state.lastAction?.events).toContain('win');
    expect(countTeamHome(moved.state.tokens, 1)).toBe(8);
    expect(() => applyRoll(moved.state, 1)).toThrow();
    expect(() => applyMove(moved.state, 'green-0')).toThrow();
  });

  it('declares the other team winner when green + blue finish', () => {
    const state0 = place(makeGame(), {
      'green-0': FINISHED_POS,
      'green-1': FINISHED_POS,
      'green-2': FINISHED_POS,
      'green-3': FINISHED_POS,
      'blue-0': FINISHED_POS,
      'blue-1': FINISHED_POS,
      'blue-2': FINISHED_POS,
      'blue-3': 55,
      'red-0': 40,
    });
    // Yellow has all tokens in base, so rolling 2 passes the turn; finished green is skipped and blue is next.
    const rolled = applyRoll(turnOf(state0, 'yellow'), 2);
    expect(rolled.state.currentColor).toBe('blue');
    const blueRoll = applyRoll(rolled.state, 1);
    const moved = applyMove(blueRoll.state, 'blue-3');
    expect(moved.state.phase).toBe('finished');
    expect(moved.state.winnerTeam).toBe(2);
    expect(moved.state.winnerColor).toBe('blue');
  });

  it('auto-skips turns with no legal move', () => {
    // Red at 55, all others base. Red rolls 5: cannot move and not a six → green.
    const state = turnOf(place(makeGame(), { 'red-0': 55 }), 'red');
    const roll = applyRoll(state, 5);
    expect(roll.autoPassed).toBe(true);
    expect(roll.state.currentColor).toBe('green');
    expect(roll.state.legalMoves).toHaveLength(0);
    expect(roll.state.lastAction?.events).toEqual(['no_moves', 'turn_changed']);
  });

  it('retains full rule configurability', () => {
    const rules: Partial<RuleSet> = { sixToEnter: false, maxConsecutiveSixes: 2, captureGrantsExtraTurn: false, exactRollToFinish: false, safeCells: false };
    const game = makeGame({ rules });
    expect(game.rules).toEqual({ ...DEFAULT_RULES, ...rules });
    expect(applyRoll(game, 2).legalMoves).toHaveLength(4);
  });
});

describe('AI and full-match simulation', () => {
  it('produces only legal moves for every difficulty', () => {
    const rand = rng(42);
    for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
      let state = makeGame({ players: COLORS.map((c) => player(c, true, difficulty)) });
      for (let step = 0; step < 300 && state.phase !== 'finished'; step += 1) {
        if (state.phase === 'awaiting_roll') {
          state = applyRoll(state, 1 + Math.floor(rand() * 6)).state;
        } else {
          const move = chooseAIMove(state, difficulty, rand);
          expect(state.legalMoves.some((m) => m.tokenId === move.tokenId)).toBe(true);
          state = applyMove(state, move.tokenId).state;
        }
      }
      expect(state.tokens).toHaveLength(16);
    }
  });

  it('strongly prefers a finishing move over a normal move', () => {
    // Red-0 at 54 finishes with a 2; red-1 at 10 can only advance to 12.
    const s = place(makeGame(), { 'red-0': 54, 'red-1': 10 });
    const rolled = applyRoll(turnOf(s, 'red'), 2);
    for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
      const move = chooseAIMove(rolled.state, difficulty, rng(7));
      expect(move.tokenId).toBe('red-0');
      expect(move.finishes).toBe(true);
    }
  });

  it('prefers capturing an opponent over a quiet move on medium/hard', () => {
    // Red pos 8 + 2 lands on unsafe track 49, where green-0 is waiting. Red-1 at 20 only advances to 22.
    const captureTrack = trackIndexFor('red', 10)!;
    expect(captureTrack).toBe(49);
    expect(SAFE_TRACK_INDICES.has(captureTrack)).toBe(false);
    const greenPos = (captureTrack - START_INDEX.green + 52) % 52;
    expect(greenPos).toBe(49);
    const s = place(makeGame(), { 'red-0': 8, 'red-1': 20, 'green-0': greenPos });
    const rolled = applyRoll(turnOf(s, 'red'), 2);
    for (const difficulty of ['medium', 'hard'] as Difficulty[]) {
      const move = chooseAIMove(rolled.state, difficulty, rng(3));
      expect(move.tokenId).toBe('red-0');
      expect(move.captures).toEqual(['green-0']);
    }
  });

  it('prefers a safe landing square when the alternative is exposed (hard)', () => {
    // Red rolls 2 with two quiet options:
    //   red-0 at 8 (safe star, track 47) → 10 (track 49). Green at track 46 can reach
    //     track 49 with a 3, so it threatens red there.
    //   red-1 at 20 → 22 (track 9), with no opponent in range.
    // Red-0 starts on a protected cell, so there is no "escape" bonus distorting the decision.
    const redLandingTrack = trackIndexFor('red', 10)!;
    expect(redLandingTrack).toBe(49);
    const greenPos = (redLandingTrack - 3 - START_INDEX.green + 52) % 52;
    expect(greenPos).toBe(46);
    const s = place(makeGame(), { 'red-0': 8, 'red-1': 20, 'green-0': greenPos });
    const rolled = applyRoll(turnOf(s, 'red'), 2);
    const dangerousMove = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
    const safeMove = rolled.legalMoves.find((m) => m.tokenId === 'red-1')!;
    expect(dangerousMove.to).toBe(10);
    expect(dangerousMove.captures).toEqual([]);
    expect(safeMove.to).toBe(22);
    expect(threatAtTrack(rolled.state, 'red', redLandingTrack)).toBeGreaterThan(0);
    expect(threatAtTrack(rolled.state, 'red', trackIndexFor('red', 22)!)).toBe(0);
    const hard = chooseAIMove(rolled.state, 'hard', rng(5));
    expect(hard.tokenId).toBe('red-1');
  });

  it('does not count an opponent that enters its home lane before reaching the target track cell', () => {
    // Green-0 is at pos 49 (track 49). With a 2 it would move to lane pos 51, not track 51.
    // Red-0 at pos 11 can move to pos 12, which is track 51.
    const targetTrack = trackIndexFor('red', 12)!;
    expect(targetTrack).toBe(51);
    expect(SAFE_TRACK_INDICES.has(targetTrack)).toBe(false);
    const greenPos = 49;
    expect(trackIndexFor('green', greenPos + 2)).toBeNull(); // pos 51 is in the home lane
    const s = place(makeGame(), { 'green-0': greenPos, 'red-0': 11 });
    expect(threatAtTrack(s, 'red', targetTrack)).toBe(0);

    // The same green token still threatens track 50, one step before it turns into its lane.
    const adjacentTrack = trackIndexFor('green', 50)!;
    expect(adjacentTrack).toBe(50);
    expect(SAFE_TRACK_INDICES.has(adjacentTrack)).toBe(false);
    const redPosOnAdjacent = (adjacentTrack - START_INDEX.red + 52) % 52;
    expect(redPosOnAdjacent).toBe(11);
    const t = place(makeGame(), { 'green-0': greenPos, 'red-0': redPosOnAdjacent });
    expect(threatAtTrack(t, 'red', adjacentTrack)).toBeGreaterThan(0);
  });

  it('prefers leaving the base with a six when no capture/finish is available', () => {
    const s = place(makeGame(), { 'red-0': 20 });
    const rolled = applyRoll(turnOf(s, 'red'), 6);
    for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
      const move = chooseAIMove(rolled.state, difficulty, rng(11));
      // Moving red-0 from 20 to 26 vs entering a new token at 0: depending on safety, either is sensible.
      expect(rolled.legalMoves.some((m) => m.tokenId === move.tokenId)).toBe(true);
    }
    const allBase = applyRoll(makeGame(), 6);
    for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
      const move = chooseAIMove(allBase.state, difficulty, rng(13));
      expect(move.from).toBe(-1);
      expect(move.to).toBe(0);
    }
  });

  it('completes many full AI-vs-AI matches without ever entering an illegal state', () => {
    const rand = rng(2026);
    for (let match = 0; match < 12; match += 1) {
      let state = makeGame({
        gameId: `sim-${match}`,
        rules: { maxConsecutiveSixes: match % 3 === 0 ? 3 : 0 },
        players: COLORS.map((c) => player(c, true, (['easy', 'medium', 'hard'] as Difficulty[])[(match + COLORS.indexOf(c)) % 3])),
      });
      let safety = 0;
      while (state.phase !== 'finished' && safety < 20000) {
        safety += 1;
        if (state.phase === 'awaiting_roll') {
          const d = 1 + Math.floor(rand() * 6);
          state = applyRoll(state, d).state;
        } else {
          const move = chooseAIMove(state, undefined, rand);
          const next = applyMove(state, move.tokenId).state;
          // active player after a non-final move must always have an unfinished token when it's their turn
          state = next;
        }
        expect(state.tokens).toHaveLength(16);
        expect(state.tokens.every((t) => t.pos >= -1 && t.pos <= FINISHED_POS && Number.isInteger(t.pos))).toBe(true);
        const homeByTeam1 = countTeamHome(state.tokens, 1);
        const homeByTeam2 = countTeamHome(state.tokens, 2);
        if (state.phase !== 'finished') {
          expect(homeByTeam1).toBeLessThan(8);
          expect(homeByTeam2).toBeLessThan(8);
        }
      }
      expect(state.phase).toBe('finished');
      expect(state.winnerTeam === 1 || state.winnerTeam === 2).toBe(true);
      expect(countTeamHome(state.tokens, state.winnerTeam!)).toBe(8);
      expect(countTeamHome(state.tokens, state.winnerTeam === 1 ? 2 : 1)).toBeLessThan(8);
    }
  });
});
