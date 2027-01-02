import { describe, expect, it } from 'vitest';
import {
  ARROW_DIRECTION_INDICATORS,
  ARROW_SHORTCUTS,
  BASE_POS,
  COLORS,
  FINISHED_POS,
  FIRST_HOME_LANE_POS,
  START_INDEX,
  applyArrowShortcuts,
  applyMove,
  applyRoll,
  chooseAIMove,
  createGame,
  getNextActiveColor,
  trackIndexFor,
  type Color,
  type Difficulty,
  type GameConfig,
  type GameMode,
  type GameState,
  type PlayerConfig,
} from '../src';

function player(color: Color, isAI = false, difficulty: Difficulty = 'medium'): PlayerConfig {
  return {
    color,
    name: `${color}`,
    avatar: '🦊',
    team: color === 'red' || color === 'yellow' ? 1 : 2,
    isAI,
    difficulty,
  };
}

function makeGame(overrides: Partial<GameConfig> = {}): GameState {
  return createGame({
    mode: 'local',
    gameId: 'bonus-test',
    startedAt: 1000,
    players: COLORS.map((c) => player(c)),
    ...overrides,
  });
}

function arrowGame(overrides: Partial<GameConfig> = {}): GameState {
  return makeGame({ ruleMode: 'arrow', ...overrides });
}

function place(state: GameState, positions: Record<string, number>): GameState {
  return {
    ...state,
    tokens: state.tokens.map((t) => (t.id in positions ? { ...t, pos: positions[t.id] } : { ...t })),
  };
}

function turnOf(state: GameState, color: Color, consecutiveSixes = 0): GameState {
  return {
    ...state,
    currentColor: color,
    phase: 'awaiting_roll',
    dice: null,
    legalMoves: [],
    consecutiveSixes,
    bonusReasons: [],
    lastAction: null,
  };
}

function nextColor(color: Color): Color {
  return COLORS[(COLORS.indexOf(color) + 1) % COLORS.length];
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

describe('Six and unlocking', () => {
  it('1. Rolling a 6 unlocks an eligible token', () => {
    for (const color of COLORS) {
      const rolled = applyRoll(turnOf(makeGame(), color), 6);
      expect(rolled.forfeited).toBe(false);
      expect(rolled.state.phase).toBe('awaiting_move');
      expect(rolled.state.dice).toBe(6);
      expect(rolled.state.actionSeq).toBe(1);

      const myTokens = rolled.state.tokens.filter((t) => t.color === color);
      expect(myTokens).toHaveLength(4);
      // Rolling itself does not move anything — the player chooses the unlock.
      expect(myTokens.every((t) => t.pos === BASE_POS)).toBe(true);
      expect(rolled.legalMoves).toHaveLength(4);
      for (const token of myTokens) {
        expect(rolled.legalMoves.find((m) => m.tokenId === token.id)).toMatchObject({
          from: BASE_POS,
          to: 0,
          shortcuts: [],
        });
      }
      expect(rolled.legalMoves.every((m) => m.tokenId.startsWith(`${color}-`))).toBe(true);

      const chosenId = `${color}-2`;
      const applied = applyMove(rolled.state, chosenId);
      expect(applied.move).toMatchObject({ tokenId: chosenId, from: BASE_POS, to: 0 });
      expect(applied.state.tokens.find((t) => t.id === chosenId)?.pos).toBe(0);
      expect(
        applied.state.tokens
          .filter((t) => t.color === color && t.id !== chosenId)
          .every((t) => t.pos === BASE_POS),
      ).toBe(true);
    }
  });

  it('2. Rolling a 6 grants an additional roll', () => {
    for (const color of COLORS) {
      const rolled = applyRoll(turnOf(makeGame(), color), 6);
      const unlocked = applyMove(rolled.state, `${color}-0`);
      expect(unlocked.extraRoll).toBe(true);
      expect(unlocked.bonusReasons).toEqual(['six']);
      expect(unlocked.state.bonusReasons).toEqual(['six']);
      expect(unlocked.state.lastAction?.bonusReasons).toEqual(['six']);
      expect(unlocked.state.lastAction?.events).toContain('extra_roll');
      expect(unlocked.state.currentColor).toBe(color);
      expect(unlocked.state.phase).toBe('awaiting_roll');
      expect(unlocked.state.dice).toBeNull();
      expect(unlocked.state.consecutiveSixes).toBe(1);
      expect(unlocked.state.turnNumber).toBe(1);

      // The extra roll is immediately usable by the same player.
      const extra = applyRoll(unlocked.state, 1);
      expect(extra.state.currentColor).toBe(color);
      expect(extra.state.phase).toBe('awaiting_move');
      expect(extra.state.dice).toBe(1);
      expect(extra.state.bonusReasons).toEqual([]);
    }
  });

  it('3. A subsequent 4 moves an eligible token four spaces', () => {
    for (const color of COLORS) {
      let state = turnOf(makeGame(), color);
      state = applyMove(applyRoll(state, 6).state, `${color}-0`).state;
      expect(state.phase).toBe('awaiting_roll');

      const four = applyRoll(state, 4);
      expect(four.state.dice).toBe(4);
      expect(four.state.phase).toBe('awaiting_move');
      expect(four.state.currentColor).toBe(color);
      expect(four.state.bonusReasons).toEqual([]);
      // Base tokens are not eligible for a non-six with sixToEnter on.
      expect(four.legalMoves.filter((m) => m.from < 0)).toHaveLength(0);
      const eligible = four.legalMoves.find((m) => m.tokenId === `${color}-0`);
      expect(eligible).toMatchObject({ from: 0, to: 4, shortcuts: [] });

      const moved = applyMove(four.state, `${color}-0`);
      expect(moved.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(4);
      expect(moved.extraRoll).toBe(false);
      expect(moved.bonusReasons).toEqual([]);
      expect(moved.state.bonusReasons).toEqual([]);
      expect(moved.state.currentColor).toBe(nextColor(color));
      expect(moved.state.phase).toBe('awaiting_roll');
      expect(moved.state.consecutiveSixes).toBe(0);
      expect(moved.state.turnNumber).toBe(2);
    }
  });

  it('4. The game does not automatically move the unlocked token', () => {
    for (const color of COLORS) {
      const start = turnOf(makeGame(), color);
      const six = applyRoll(start, 6);
      // Roll only: the token stays in base, waiting for a selection.
      expect(six.state.actionSeq).toBe(1);
      expect(six.state.phase).toBe('awaiting_move');
      expect(six.state.tokens.filter((t) => t.color === color).every((t) => t.pos === BASE_POS)).toBe(true);
      // No auto-roll: rolling is the only action until the player moves.
      expect(six.state.dice).toBe(6);

      const unlocked = applyMove(six.state, `${color}-1`);
      expect(unlocked.state.actionSeq).toBe(2);
      expect(unlocked.state.phase).toBe('awaiting_roll');
      expect(unlocked.bonusReasons).toEqual(['six']);
      // The unlocked token sits on its start cell; nothing advanced it four or more spaces.
      expect(unlocked.state.tokens.find((t) => t.id === `${color}-1`)?.pos).toBe(0);
      expect(
        unlocked.state.tokens
          .filter((t) => t.color === color && t.id !== `${color}-1`)
          .every((t) => t.pos === BASE_POS),
      ).toBe(true);
      expect(unlocked.state.dice).toBeNull();
      expect(unlocked.state.currentColor).toBe(color);
      // A second move without a new roll is rejected.
      expect(() => applyMove(unlocked.state, `${color}-1`)).toThrow(/No move is expected/);
      // The engine is pure: waiting for the player's next roll changes nothing by itself.
      expect(unlocked.state.actionSeq).toBe(2);
    }
  });
});

describe('Consecutive sixes', () => {
  it('5. Two consecutive sixes grant additional rolls', () => {
    for (const color of COLORS) {
      let state = turnOf(makeGame(), color);
      const first = applyMove(applyRoll(state, 6).state, `${color}-0`);
      expect(first.extraRoll).toBe(true);
      expect(first.state.consecutiveSixes).toBe(1);
      expect(first.state.currentColor).toBe(color);
      expect(first.state.phase).toBe('awaiting_roll');
      expect(first.state.bonusReasons).toEqual(['six']);

      state = first.state;
      const secondRoll = applyRoll(state, 6);
      expect(secondRoll.state.consecutiveSixes).toBe(2);
      // Taking the bonus roll consumes the first pending bonus.
      expect(secondRoll.state.bonusReasons).toEqual([]);
      expect(secondRoll.state.phase).toBe('awaiting_move');

      const second = applyMove(secondRoll.state, `${color}-0`);
      expect(second.extraRoll).toBe(true);
      expect(second.bonusReasons).toEqual(['six']);
      expect(second.state.bonusReasons).toEqual(['six']);
      expect(second.state.consecutiveSixes).toBe(2);
      expect(second.state.currentColor).toBe(color);
      expect(second.state.turnNumber).toBe(1);
      expect(second.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(6);
    }
  });

  it('6. Two sixes followed by a 4 resolve correctly', () => {
    for (const color of COLORS) {
      let state = turnOf(makeGame(), color);
      const first = applyMove(applyRoll(state, 6).state, `${color}-0`);
      expect(first.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(0);
      const second = applyMove(applyRoll(first.state, 6).state, `${color}-0`);
      expect(second.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(6);
      expect(second.state.consecutiveSixes).toBe(2);
      expect(second.state.bonusReasons).toEqual(['six']);

      // Each die is a separate roll: 6 + 6 + 4 is never combined into one move.
      const four = applyRoll(second.state, 4);
      expect(four.state.dice).toBe(4);
      expect(four.state.consecutiveSixes).toBe(0);
      expect(four.state.bonusReasons).toEqual([]);
      expect(four.state.phase).toBe('awaiting_move');
      expect(four.legalMoves.find((m) => m.tokenId === `${color}-0`)).toMatchObject({ from: 6, to: 10 });

      const finalMove = applyMove(four.state, `${color}-0`);
      expect(finalMove.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(10);
      expect(finalMove.extraRoll).toBe(false);
      expect(finalMove.bonusReasons).toEqual([]);
      expect(finalMove.state.currentColor).toBe(nextColor(color));
      expect(finalMove.state.phase).toBe('awaiting_roll');
      expect(finalMove.state.consecutiveSixes).toBe(0);
      expect(finalMove.state.bonusReasons).toEqual([]);
      expect(finalMove.state.turnNumber).toBe(2);
    }
  });

  it('7. Three consecutive sixes forfeit the turn', () => {
    for (const color of COLORS) {
      let state = turnOf(makeGame(), color);
      state = applyMove(applyRoll(state, 6).state, `${color}-0`).state;
      state = applyMove(applyRoll(state, 6).state, `${color}-0`).state;
      expect(state.consecutiveSixes).toBe(2);
      expect(state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(6);

      const before = state;
      const third = applyRoll(state, 6);
      expect(third.forfeited).toBe(true);
      expect(third.extraRoll).toBe(false);
      expect(third.bonusReasons).toEqual([]);
      expect(third.autoPassed).toBe(true);
      expect(third.legalMoves).toEqual([]);

      state = third.state;
      expect(state.currentColor).toBe(nextColor(color));
      expect(state.phase).toBe('awaiting_roll');
      expect(state.turnNumber).toBe(2);
      expect(state.consecutiveSixes).toBe(0);
      expect(state.bonusReasons).toEqual([]);
      expect(state.dice).toBeNull();
      expect(state.actionSeq).toBe(before.actionSeq + 1);
      expect(state.lastAction).toMatchObject({
        seq: before.actionSeq + 1,
        type: 'roll',
        color,
        dice: 6,
        legalCount: 0,
        bonusReasons: [],
      });
      expect(state.lastAction?.events).toEqual(['three_sixes', 'turn_changed']);
      // Completed moves from the first two sixes stand; the third six moved nothing.
      expect(state.tokens).toEqual(before.tokens);
    }
  });

  it('8. The third six does not authorize movement', () => {
    for (const color of COLORS) {
      let state = turnOf(makeGame(), color);
      state = applyMove(applyRoll(state, 6).state, `${color}-0`).state;
      state = applyMove(applyRoll(state, 6).state, `${color}-0`).state;
      const tokensBefore = state.tokens.map((t) => ({ ...t }));

      const third = applyRoll(state, 6);
      expect(third.legalMoves).toEqual([]);
      expect(third.state.legalMoves).toEqual([]);
      expect(third.state.phase).toBe('awaiting_roll');
      expect(third.state.dice).toBeNull();
      expect(third.state.currentColor).toBe(nextColor(color));
      expect(third.state.tokens).toEqual(tokensBefore);
      expect(third.state.lastAction).toMatchObject({ type: 'roll', dice: 6, legalCount: 0 });
      expect(() => applyMove(third.state, `${color}-0`)).toThrow(/No move is expected/);
      // Even the stale pre-third-roll awaiting_move snapshot cannot be replayed after two sixes moved.
      expect(() => applyMove(state, `${color}-0`)).toThrow(/No move is expected/);
    }
  });

  it('9. Consecutive-six counters reset correctly', () => {
    // Reset when the turn passes after a non-six, while the next player starts fresh.
    for (const color of COLORS) {
      let state = turnOf(makeGame(), color);
      state = applyMove(applyRoll(state, 6).state, `${color}-0`).state;
      expect(state.consecutiveSixes).toBe(1);
      const oneRoll = applyRoll(state, 1);
      expect(oneRoll.state.consecutiveSixes).toBe(0);
      const oneMove = applyMove(oneRoll.state, `${color}-0`);
      expect(oneMove.extraRoll).toBe(false);
      expect(oneMove.state.consecutiveSixes).toBe(0);
      expect(oneMove.state.currentColor).toBe(nextColor(color));
      expect(oneMove.state.bonusReasons).toEqual([]);

      const next = nextColor(color);
      const nextSix = applyRoll(oneMove.state, 6);
      expect(nextSix.state.currentColor).toBe(next);
      expect(nextSix.state.consecutiveSixes).toBe(1);
      const nextMove = applyMove(nextSix.state, `${next}-0`);
      expect(nextMove.state.consecutiveSixes).toBe(1);
      expect(nextMove.bonusReasons).toEqual(['six']);
    }

    // Taking a bonus turn never increments or resets the streak by itself.
    let state = turnOf(makeGame(), 'red');
    state = applyMove(applyRoll(state, 6).state, 'red-0').state;
    expect(state.consecutiveSixes).toBe(1);
    const bonusSixRoll = applyRoll(state, 6);
    expect(bonusSixRoll.state.consecutiveSixes).toBe(2);
    const bonusSixMove = applyMove(bonusSixRoll.state, 'red-0');
    expect(bonusSixMove.state.consecutiveSixes).toBe(2);
    expect(bonusSixMove.bonusReasons).toEqual(['six']);

    // Reset on forfeit.
    const forfeit = applyRoll(bonusSixMove.state, 6);
    expect(forfeit.forfeited).toBe(true);
    expect(forfeit.state.consecutiveSixes).toBe(0);
    expect(forfeit.state.currentColor).toBe('green');

    // A non-six arrow bonus breaks the six streak; the next six starts at 1.
    const arrowStreak = place(turnOf(arrowGame(), 'red', 2), { 'red-0': 44 });
    const fourRoll = applyRoll(arrowStreak, 4);
    expect(fourRoll.state.consecutiveSixes).toBe(0);
    const fourMove = applyMove(fourRoll.state, 'red-0');
    expect(fourMove.state.consecutiveSixes).toBe(0);
    expect(fourMove.extraRoll).toBe(true);
    expect(fourMove.bonusReasons).toEqual(['arrow']);
    const afterArrowSix = applyRoll(fourMove.state, 6);
    expect(afterArrowSix.state.consecutiveSixes).toBe(1);
    expect(afterArrowSix.state.currentColor).toBe('red');
  });
});

describe('Arrow Mode', () => {
  it('10. Each color activates only its own curved arrow', () => {
    for (const shortcut of ARROW_SHORTCUTS) {
      const owner = shortcut.color;
      expect(trackIndexFor(owner, 48)).toBe(shortcut.fromTrack);
      const state = place(turnOf(arrowGame(), owner), { [`${owner}-0`]: 47 });
      const rolled = applyRoll(state, 1);
      const move = rolled.legalMoves.find((m) => m.tokenId === `${owner}-0`)!;
      expect(move.to).toBe(FIRST_HOME_LANE_POS);
      expect(move.shortcuts).toEqual([
        { fromTrack: shortcut.fromTrack, toTrack: null, fromPos: 48, toPos: FIRST_HOME_LANE_POS },
      ]);
      const applied = applyMove(rolled.state, `${owner}-0`);
      expect(applied.extraRoll).toBe(true);
      expect(applied.bonusReasons).toEqual(['arrow']);

      // Another color landing on the exact same physical cell gets no shortcut or bonus.
      for (const other of COLORS) {
        if (other === owner) continue;
        const rel = (shortcut.fromTrack - START_INDEX[other] + 52) % 52;
        expect(rel).not.toBe(48);
        const otherState = place(turnOf(arrowGame(), other), { [`${other}-0`]: rel - 1 });
        const otherRoll = applyRoll(otherState, 1);
        const otherMove = otherRoll.legalMoves.find((m) => m.tokenId === `${other}-0`)!;
        expect(trackIndexFor(other, rel)).toBe(shortcut.fromTrack);
        expect(otherMove.to).toBe(rel);
        expect(otherMove.shortcuts).toEqual([]);
        const otherApplied = applyMove(otherRoll.state, `${other}-0`);
        expect(otherApplied.extraRoll).toBe(false);
        expect(otherApplied.bonusReasons).toEqual([]);
        expect(otherApplied.state.currentColor).toBe(nextColor(other));
      }
    }
  });

  it('11. Passing over an arrow does not activate it', () => {
    for (const color of COLORS) {
      // Roll 2 from 47 passes over 48 and rests on 49.
      const overRoll = applyRoll(place(turnOf(arrowGame(), color), { [`${color}-0`]: 47 }), 2);
      const overMove = overRoll.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
      expect(overMove.path).toEqual([48, 49]);
      expect(overMove.to).toBe(49);
      expect(overMove.shortcuts).toEqual([]);
      const overApplied = applyMove(overRoll.state, `${color}-0`);
      expect(overApplied.extraRoll).toBe(false);
      expect(overApplied.bonusReasons).toEqual([]);
      expect(overApplied.state.currentColor).toBe(nextColor(color));

      // Walking normally 47 -> 51 through 48, 49, 50 never triggers the shortcut.
      const walkRoll = applyRoll(place(turnOf(arrowGame(), color), { [`${color}-0`]: 47 }), 4);
      const walkMove = walkRoll.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
      expect(walkMove.path).toEqual([48, 49, 50, 51]);
      expect(walkMove.to).toBe(51);
      expect(walkMove.shortcuts).toEqual([]);
      const walkApplied = applyMove(walkRoll.state, `${color}-0`);
      expect(walkApplied.extraRoll).toBe(false);
      expect(walkApplied.bonusReasons).toEqual([]);

      // Starting on 48 and rolling away is not a landing.
      const leaveRoll = applyRoll(place(turnOf(arrowGame(), color), { [`${color}-0`]: 48 }), 1);
      const leaveMove = leaveRoll.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
      expect(leaveMove.to).toBe(49);
      expect(leaveMove.shortcuts).toEqual([]);
      const leaveApplied = applyMove(leaveRoll.state, `${color}-0`);
      expect(leaveApplied.extraRoll).toBe(false);
      expect(leaveApplied.bonusReasons).toEqual([]);
    }
  });

  it('12. Landing exactly on an arrow triggers the shortcut', () => {
    for (const shortcut of ARROW_SHORTCUTS) {
      const color = shortcut.color;
      for (let dice = 1; dice <= 6; dice += 1) {
        const from = 48 - dice;
        const state = place(turnOf(arrowGame(), color), { [`${color}-0`]: from });
        const rolled = applyRoll(state, dice);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(move.to).toBe(FIRST_HOME_LANE_POS);
        expect(move.path).toEqual([
          ...Array.from({ length: dice }, (_, index) => from + 1 + index),
          FIRST_HOME_LANE_POS,
        ]);
        expect(move.path.at(-2)).toBe(48);
        expect(move.path.at(-1)).toBe(FIRST_HOME_LANE_POS);
        expect(move.shortcuts).toEqual([
          { fromTrack: shortcut.fromTrack, toTrack: null, fromPos: 48, toPos: FIRST_HOME_LANE_POS },
        ]);
        const applied = applyMove(rolled.state, `${color}-0`);
        expect(applied.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(FIRST_HOME_LANE_POS);
        expect(applied.extraRoll).toBe(true);
        expect(applied.bonusReasons).toEqual(dice === 6 ? ['six', 'arrow'] : ['arrow']);
      }
    }
  });

  it('13. Landing on an arrow grants an extra roll', () => {
    for (const color of COLORS) {
      const start = place(turnOf(arrowGame(), color), { [`${color}-0`]: 47 });
      const rolled = applyRoll(start, 1);
      const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
      const applied = applyMove(rolled.state, move.tokenId);
      expect(applied.extraRoll).toBe(true);
      expect(applied.bonusReasons).toEqual(['arrow']);
      expect(applied.state.bonusReasons).toEqual(['arrow']);
      expect(applied.state.lastAction?.bonusReasons).toEqual(['arrow']);
      expect(applied.state.lastAction?.events).toContain('extra_roll');
      expect(applied.state.currentColor).toBe(color);
      expect(applied.state.phase).toBe('awaiting_roll');
      expect(applied.state.dice).toBeNull();
      expect(applied.state.turnNumber).toBe(1);

      // The extra roll is available immediately and is consumed by taking it.
      const bonusRoll = applyRoll(applied.state, 2);
      expect(bonusRoll.state.currentColor).toBe(color);
      expect(bonusRoll.state.phase).toBe('awaiting_move');
      expect(bonusRoll.state.dice).toBe(2);
      expect(bonusRoll.state.bonusReasons).toEqual([]);
      const bonusMove = applyMove(bonusRoll.state, move.tokenId);
      expect(bonusMove.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(53);
      expect(bonusMove.extraRoll).toBe(false);
      expect(bonusMove.bonusReasons).toEqual([]);
      expect(bonusMove.state.currentColor).toBe(nextColor(color));
    }
  });

  it('14. The extra roll is granted exactly once', () => {
    // A non-six arrow landing records one arrow reason and one pending bonus roll.
    const start = place(turnOf(arrowGame(), 'blue'), { 'blue-0': 47 });
    const arrowMove = applyMove(applyRoll(start, 1).state, 'blue-0');
    expect(arrowMove.extraRoll).toBe(true);
    expect(arrowMove.bonusReasons).toEqual(['arrow']);
    expect(arrowMove.state.bonusReasons).toEqual(['arrow']);
    expect(arrowMove.state.lastAction?.bonusReasons).toEqual(['arrow']);
    expect(arrowMove.bonusReasons.filter((r) => r === 'arrow')).toHaveLength(1);

    // Taking the bonus consumes it; a plain move after it ends the turn (no second bonus).
    const bonusRoll = applyRoll(arrowMove.state, 1);
    expect(bonusRoll.state.bonusReasons).toEqual([]);
    expect(bonusRoll.state.phase).toBe('awaiting_move');
    const plainMove = applyMove(bonusRoll.state, 'blue-0');
    expect(plainMove.extraRoll).toBe(false);
    expect(plainMove.bonusReasons).toEqual([]);
    expect(plainMove.state.bonusReasons).toEqual([]);
    // Blue is last in turn order, so play wraps back to Red.
    expect(plainMove.state.currentColor).toBe('red');

    // Six + curved arrow in the same action records both reasons once but grants one extra roll.
    const sixArrowStart = place(turnOf(arrowGame(), 'blue'), { 'blue-0': 42 });
    const sixArrow = applyMove(applyRoll(sixArrowStart, 6).state, 'blue-0');
    expect(sixArrow.extraRoll).toBe(true);
    expect(sixArrow.bonusReasons).toEqual(['six', 'arrow']);
    expect(new Set(sixArrow.bonusReasons).size).toBe(sixArrow.bonusReasons.length);
    expect(sixArrow.state.lastAction?.bonusReasons).toEqual(['six', 'arrow']);
    expect(sixArrow.state.currentColor).toBe('blue');

    const afterBonus = applyRoll(sixArrow.state, 1);
    expect(afterBonus.state.bonusReasons).toEqual([]);
    expect(afterBonus.state.phase).toBe('awaiting_move');
    const afterMove = applyMove(afterBonus.state, 'blue-0');
    expect(afterMove.extraRoll).toBe(false);
    expect(afterMove.bonusReasons).toEqual([]);
    expect(afterMove.state.currentColor).toBe('red');
  });

  it('15. Diagonal arrows never grant extra turns', () => {
    expect(ARROW_DIRECTION_INDICATORS).toHaveLength(4);
    for (const indicator of ARROW_DIRECTION_INDICATORS) {
      for (const color of COLORS) {
        const rel = (indicator.fromTrack - START_INDEX[color] + 52) % 52;
        expect(rel).toBeGreaterThan(0);
        expect(rel).not.toBe(48);
        expect(applyArrowShortcuts(color, rel, 'arrow')).toEqual({ to: rel, path: [], shortcuts: [] });

        const state = place(turnOf(arrowGame(), color), { [`${color}-0`]: rel - 1 });
        const rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(trackIndexFor(color, rel)).toBe(indicator.fromTrack);
        expect(move.to).toBe(rel);
        expect(move.path).toEqual([rel]);
        expect(move.shortcuts).toEqual([]);
        const applied = applyMove(rolled.state, `${color}-0`);
        expect(applied.extraRoll).toBe(false);
        expect(applied.bonusReasons).toEqual([]);
        expect(applied.state.bonusReasons).toEqual([]);
        expect(applied.state.currentColor).toBe(nextColor(color));
      }
    }
  });

  it('16. Skipped cells do not trigger captures', () => {
    for (const shortcut of ARROW_SHORTCUTS) {
      const owner = shortcut.color;
      const opponent = COLORS[(COLORS.indexOf(owner) + 3) % 4];
      const oppTrigger = (shortcut.fromTrack - START_INDEX[opponent] + 52) % 52;
      expect(oppTrigger).toBe(9);
      const state = place(turnOf(arrowGame(), owner), {
        [`${owner}-0`]: 47,
        [`${opponent}-0`]: oppTrigger, // sitting on the owner's trigger cell
        [`${opponent}-1`]: oppTrigger + 1, // skipped cell 49
        [`${opponent}-2`]: oppTrigger + 2, // skipped cell 50
        [`${opponent}-3`]: 53, // in its own home lane
      });
      const rolled = applyRoll(state, 1);
      const move = rolled.legalMoves.find((m) => m.tokenId === `${owner}-0`)!;
      expect(move.to).toBe(FIRST_HOME_LANE_POS);
      expect(move.captures).toEqual([]);
      expect(move.path).not.toContain(49);
      expect(move.path).not.toContain(50);
      expect(move.shortcuts).toHaveLength(1);
      const applied = applyMove(rolled.state, `${owner}-0`);
      expect(applied.capturedTokens).toEqual([]);
      const pos = (id: string) => applied.state.tokens.find((t) => t.id === id)!.pos;
      expect(pos(`${owner}-0`)).toBe(FIRST_HOME_LANE_POS);
      expect(pos(`${opponent}-0`)).toBe(oppTrigger);
      expect(pos(`${opponent}-1`)).toBe(oppTrigger + 1);
      expect(pos(`${opponent}-2`)).toBe(oppTrigger + 2);
      expect(pos(`${opponent}-3`)).toBe(53);
      expect(applied.extraRoll).toBe(true);
      expect(applied.bonusReasons).toEqual(['arrow']);
    }
  });

  it('17. Arrow bonus turns work for all four colors and play modes', () => {
    const modes: GameMode[] = ['local', 'ai', 'practice', 'online', 'private'];
    for (const mode of modes) {
      for (const color of COLORS) {
        const state = place(turnOf(arrowGame({ mode }), color), { [`${color}-0`]: 47 });
        expect(state.mode).toBe(mode);
        const rolled = applyRoll(state, 1);
        const move = rolled.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
        expect(move.to).toBe(FIRST_HOME_LANE_POS);
        expect(move.shortcuts).toHaveLength(1);
        const applied = applyMove(rolled.state, `${color}-0`);
        expect(applied.extraRoll).toBe(true);
        expect(applied.bonusReasons).toEqual(['arrow']);
        expect(applied.state.mode).toBe(mode);
        expect(applied.state.currentColor).toBe(color);
        expect(applied.state.phase).toBe('awaiting_roll');
        expect(applied.state.bonusReasons).toEqual(['arrow']);

        const bonusRoll = applyRoll(applied.state, 2);
        expect(bonusRoll.state.currentColor).toBe(color);
        expect(bonusRoll.state.phase).toBe('awaiting_move');
        const bonusMove = applyMove(bonusRoll.state, `${color}-0`);
        expect(bonusMove.state.tokens.find((t) => t.id === `${color}-0`)?.pos).toBe(53);
        expect(bonusMove.state.currentColor).toBe(nextColor(color));
      }
    }
  });
});

describe('AI, Classic and full-match integration', () => {
  it('18. AI follows the same rules', () => {
    const aiPlayers = COLORS.map((c) => player(c, true, 'hard'));

    // AI rolls 6, unlocks through a legal move and receives its bonus roll.
    let state = turnOf(arrowGame({ players: aiPlayers }), 'red');
    const six = applyRoll(state, 6);
    const enter = chooseAIMove(six.state, 'hard', rng(1));
    expect(six.state.legalMoves.some((m) => m.tokenId === enter.tokenId)).toBe(true);
    expect(enter.from).toBe(BASE_POS);
    expect(enter.to).toBe(0);
    expect(enter.shortcuts).toEqual([]);
    const entered = applyMove(six.state, enter.tokenId);
    expect(entered.extraRoll).toBe(true);
    expect(entered.bonusReasons).toEqual(['six']);
    expect(entered.state.currentColor).toBe('red');

    // AI uses the second six separately, then the third consecutive six forfeits.
    const secondRoll = applyRoll(entered.state, 6);
    const secondMove = chooseAIMove(secondRoll.state, 'hard', rng(2));
    expect(secondRoll.state.legalMoves.some((m) => m.tokenId === secondMove.tokenId)).toBe(true);
    const secondApplied = applyMove(secondRoll.state, secondMove.tokenId);
    expect(secondApplied.extraRoll).toBe(true);
    expect(secondApplied.state.consecutiveSixes).toBe(2);
    expect(secondApplied.state.currentColor).toBe('red');
    const third = applyRoll(secondApplied.state, 6);
    expect(third.forfeited).toBe(true);
    expect(third.legalMoves).toEqual([]);
    expect(third.state.currentColor).toBe('green');
    expect(third.state.consecutiveSixes).toBe(0);

    // AI recognizes and values the curved shortcut, then receives and uses its bonus turn.
    const arrowState = place(turnOf(arrowGame({ players: aiPlayers }), 'red'), {
      'red-0': 47,
      'red-1': 33,
    });
    const arrowRoll = applyRoll(arrowState, 1);
    const shortcut = chooseAIMove(arrowRoll.state, 'hard', rng(3));
    expect(shortcut.tokenId).toBe('red-0');
    expect(shortcut.to).toBe(FIRST_HOME_LANE_POS);
    expect(shortcut.shortcuts).toHaveLength(1);
    expect(arrowRoll.state.legalMoves.some((m) => m.tokenId === shortcut.tokenId)).toBe(true);
    const arrowApplied = applyMove(arrowRoll.state, shortcut.tokenId);
    expect(arrowApplied.extraRoll).toBe(true);
    expect(arrowApplied.bonusReasons).toEqual(['arrow']);
    expect(arrowApplied.state.currentColor).toBe('red');
    expect(arrowApplied.state.bonusReasons).toEqual(['arrow']);

    const aiBonusRoll = applyRoll(arrowApplied.state, 2);
    const aiBonusMove = chooseAIMove(aiBonusRoll.state, 'hard', rng(4));
    expect(aiBonusRoll.state.legalMoves.some((m) => m.tokenId === aiBonusMove.tokenId)).toBe(true);
    const aiBonusApplied = applyMove(aiBonusRoll.state, aiBonusMove.tokenId);
    expect(aiBonusApplied.state.currentColor).toBe('green');
    expect(aiBonusApplied.state.bonusReasons).toEqual([]);

    // AI landing on a diagonal direction cell gets no shortcut, no bonus and passes the turn.
    expect(trackIndexFor('red', 4)).toBe(43);
    expect(ARROW_DIRECTION_INDICATORS.some((i) => i.fromTrack === 43)).toBe(true);
    const diagonalState = place(turnOf(arrowGame({ players: aiPlayers }), 'red'), { 'red-0': 3 });
    const diagonalRoll = applyRoll(diagonalState, 1);
    const diagonalMove = chooseAIMove(diagonalRoll.state, 'hard', rng(5));
    expect(diagonalMove.tokenId).toBe('red-0');
    expect(diagonalMove.to).toBe(4);
    expect(diagonalMove.shortcuts).toEqual([]);
    const diagonalApplied = applyMove(diagonalRoll.state, diagonalMove.tokenId);
    expect(diagonalApplied.extraRoll).toBe(false);
    expect(diagonalApplied.bonusReasons).toEqual([]);
    expect(diagonalApplied.state.bonusReasons).toEqual([]);
    expect(diagonalApplied.state.currentColor).toBe('green');

    // AI choices are rejected by applyMove when they are not in the legal move list.
    const noBase = place(turnOf(makeGame(), 'red'), { 'red-0': 10 });
    const rollOne = applyRoll(noBase, 1);
    expect(() => applyMove(rollOne.state, 'red-1')).toThrow(/ILLEGAL_MOVE|no legal move/i);
    expect(() => applyMove(rollOne.state, 'green-0')).toThrow(/ILLEGAL_MOVE|no legal move/i);
  });

  it('21. Classic Mode has no Arrow Mode behavior', () => {
    for (const color of COLORS) {
      // The physical curved-arrow cell is an ordinary track square in Classic.
      const start = place(turnOf(makeGame(), color), { [`${color}-0`]: 47 });
      const roll = applyRoll(start, 1);
      const move = roll.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
      expect(move.to).toBe(48);
      expect(move.path).toEqual([48]);
      expect(move.shortcuts).toEqual([]);
      const applied = applyMove(roll.state, `${color}-0`);
      expect(applied.extraRoll).toBe(false);
      expect(applied.bonusReasons).toEqual([]);
      expect(applied.state.bonusReasons).toEqual([]);
      expect(applied.state.currentColor).toBe(nextColor(color));

      // A six landing there gets only the normal six reason, never an arrow reason.
      const six = applyRoll(place(turnOf(makeGame(), color), { [`${color}-0`]: 42 }), 6);
      const sixMove = six.legalMoves.find((m) => m.tokenId === `${color}-0`)!;
      expect(sixMove.to).toBe(48);
      expect(sixMove.shortcuts).toEqual([]);
      const sixApplied = applyMove(six.state, `${color}-0`);
      expect(sixApplied.extraRoll).toBe(true);
      expect(sixApplied.bonusReasons).toEqual(['six']);
      expect(sixApplied.state.bonusReasons).not.toContain('arrow');
    }

    // Diagonal cells are ordinary in Classic too.
    for (const indicator of ARROW_DIRECTION_INDICATORS) {
      const rel = (indicator.fromTrack - START_INDEX.red + 52) % 52;
      const rolled = applyRoll(place(turnOf(makeGame(), 'red'), { 'red-0': rel - 1 }), 1);
      const move = rolled.legalMoves.find((m) => m.tokenId === 'red-0')!;
      expect(move.to).toBe(rel);
      expect(move.shortcuts).toEqual([]);
      const applied = applyMove(rolled.state, 'red-0');
      expect(applied.extraRoll).toBe(false);
      expect(applied.bonusReasons).toEqual([]);
    }

    // Existing Classic rules still work: three-six forfeit, captures and finishing.
    let state = turnOf(makeGame(), 'red');
    state = applyMove(applyRoll(state, 6).state, 'red-0').state;
    state = applyMove(applyRoll(state, 6).state, 'red-0').state;
    const forfeit = applyRoll(state, 6);
    expect(forfeit.forfeited).toBe(true);
    expect(forfeit.bonusReasons).toEqual([]);
    expect(forfeit.state.currentColor).toBe('green');
    expect(forfeit.state.consecutiveSixes).toBe(0);

    const captureStart = place(turnOf(makeGame(), 'red'), { 'red-0': 8, 'green-0': 49 });
    const captureRoll = applyRoll(captureStart, 2);
    const captureMove = applyMove(captureRoll.state, 'red-0');
    expect(captureMove.move.captures).toEqual(['green-0']);
    expect(captureMove.extraRoll).toBe(true);
    expect(captureMove.bonusReasons).toEqual(['capture']);
    expect(captureMove.state.bonusReasons).not.toContain('arrow');

    const finishStart = place(turnOf(makeGame(), 'red'), { 'red-0': 54 });
    const finishRoll = applyRoll(finishStart, 2);
    const finishMove = applyMove(finishRoll.state, 'red-0');
    expect(finishMove.move.finishes).toBe(true);
    expect(finishMove.extraRoll).toBe(false);
    expect(finishMove.bonusReasons).toEqual([]);
    expect(finishMove.state.tokens.find((t) => t.id === 'red-0')?.pos).toBe(FINISHED_POS);
    expect(finishMove.state.currentColor).toBe('green');
  });

  it(
    '22. Full-match simulations complete without invalid states or infinite loops',
    { timeout: 20000 },
    () => {
      const rand = rng(20270101);
      const configs: Array<{ ruleMode: 'classic' | 'arrow'; variant: number }> = [
        { ruleMode: 'arrow', variant: 0 },
        { ruleMode: 'classic', variant: 0 },
      ];
      const bonusReasonSet = new Set(['six', 'capture', 'finish', 'arrow']);
      let arrowShortcutCount = 0;
      let arrowBonusCount = 0;

      for (const { ruleMode, variant } of configs) {
        const players = COLORS.map((c) =>
          player(
            c,
            true,
            (['easy', 'medium', 'hard'] as Difficulty[])[(variant + COLORS.indexOf(c)) % 3],
          ),
        );
        let state = makeGame({
          mode: variant === 0 ? 'local' : 'ai',
          ruleMode,
          gameId: `sim-${ruleMode}-${variant}`,
          rules: { maxConsecutiveSixes: variant === 0 ? 3 : 0 },
          players,
        });
        let actions = 0;
        let lastActor: Color | null = null;
        let expectedTurnNumber = state.turnNumber;

        const assertInvariants = () => {
          expect(state.tokens).toHaveLength(16);
          expect(new Set(state.tokens.map((t) => t.id)).size).toBe(16);
          expect(state.tokens.every((t) => Number.isInteger(t.pos) && t.pos >= BASE_POS && t.pos <= FINISHED_POS)).toBe(
            true,
          );
          expect(Number.isInteger(state.consecutiveSixes) && state.consecutiveSixes >= 0).toBe(true);
          expect(state.bonusReasons.every((r) => bonusReasonSet.has(r))).toBe(true);
          expect(new Set(state.bonusReasons).size).toBe(state.bonusReasons.length);
          expect(Number.isInteger(state.actionSeq) && state.actionSeq >= 0).toBe(true);
          if (state.phase === 'awaiting_move') {
            expect(state.bonusReasons).toEqual([]);
            expect(state.legalMoves.length).toBeGreaterThan(0);
            expect(typeof state.dice).toBe('number');
            expect(state.legalMoves.every((m) => state.tokens.some((t) => t.id === m.tokenId && t.color === state.currentColor))).toBe(
              true,
            );
            expect(new Set(state.legalMoves.map((m) => m.tokenId)).size).toBe(state.legalMoves.length);
            if (ruleMode === 'classic') expect(state.legalMoves.every((m) => m.shortcuts.length === 0)).toBe(true);
          } else {
            expect(state.legalMoves).toEqual([]);
            expect(state.dice).toBeNull();
          }
          if (state.phase === 'awaiting_roll' && state.bonusReasons.length > 0) {
            expect(lastActor).not.toBeNull();
            expect(state.currentColor).toBe(lastActor);
            expect(state.turnNumber).toBe(expectedTurnNumber);
          }
          if (state.phase === 'finished') {
            expect(state.bonusReasons).toEqual([]);
            expect(state.consecutiveSixes).toBe(0);
            expect(state.winnerTeam === 1 || state.winnerTeam === 2).toBe(true);
          }
        };

        while (state.phase !== 'finished' && actions < 20000) {
          assertInvariants();
          if (state.phase === 'awaiting_roll') {
            const before = state;
            const rolled = applyRoll(before, 1 + Math.floor(rand() * 6));
            state = rolled.state;
            actions += 1;
            expect(state.actionSeq).toBe(before.actionSeq + 1);
            if (state.currentColor !== before.currentColor) {
              expect(rolled.autoPassed || rolled.forfeited).toBe(true);
              expect(state.turnNumber).toBe(before.turnNumber + 1);
              expect(state.consecutiveSixes).toBe(0);
              expect(state.bonusReasons).toEqual([]);
              expectedTurnNumber = state.turnNumber;
            } else {
              expect(state.turnNumber).toBe(before.turnNumber);
            }
            if (rolled.forfeited) {
              expect(rolled.legalMoves).toEqual([]);
              expect(state.bonusReasons).toEqual([]);
              expect(state.consecutiveSixes).toBe(0);
              expect(state.lastAction?.events).toEqual(['three_sixes', 'turn_changed']);
            }
            if (rolled.extraRoll) {
              expect(state.phase).toBe('awaiting_roll');
              expect(rolled.bonusReasons).toEqual(['six']);
              expect(state.bonusReasons).toEqual(['six']);
              expect(state.dice).toBeNull();
              expect(state.currentColor).toBe(before.currentColor);
            }
            lastActor = before.currentColor;
          } else if (state.phase === 'awaiting_move') {
            const before = state;
            const move = chooseAIMove(before, undefined, rand);
            expect(before.legalMoves.some((m) => m.tokenId === move.tokenId)).toBe(true);
            const applied = applyMove(before, move.tokenId);
            state = applied.state;
            actions += 1;
            expect(state.actionSeq).toBe(before.actionSeq + 1);
            if (ruleMode === 'classic') {
              expect(move.shortcuts).toEqual([]);
              expect(applied.bonusReasons).not.toContain('arrow');
              expect(state.bonusReasons).not.toContain('arrow');
            } else if (move.shortcuts.length > 0) {
              arrowShortcutCount += 1;
              expect(move.to).toBe(FIRST_HOME_LANE_POS);
              expect(move.shortcuts.every((h) => h.fromPos === 48 && h.toPos === FIRST_HOME_LANE_POS && h.toTrack === null)).toBe(
                true,
              );
              if (!applied.playerFinishedAll && state.phase !== 'finished') {
                expect(applied.bonusReasons).toContain('arrow');
                arrowBonusCount += 1;
              }
            }
            if (applied.extraRoll && state.phase !== 'finished') {
              expect(state.phase).toBe('awaiting_roll');
              expect(state.currentColor).toBe(before.currentColor);
              expect(state.bonusReasons).toEqual(applied.bonusReasons);
              expect(state.consecutiveSixes).toBe(before.dice === 6 ? before.consecutiveSixes : 0);
              expect(state.turnNumber).toBe(before.turnNumber);
            } else if (state.phase !== 'finished') {
              expect(state.phase).toBe('awaiting_roll');
              // A player who just sent their fourth token home is skipped in turn order.
              expect(state.currentColor).toBe(getNextActiveColor(before.tokens, before.currentColor));
              expect(state.bonusReasons).toEqual([]);
              expect(state.consecutiveSixes).toBe(0);
              expect(state.turnNumber).toBe(before.turnNumber + 1);
              expectedTurnNumber = state.turnNumber;
            }
            lastActor = before.currentColor;
          }
          assertInvariants();
        }

        expect(actions).toBeLessThan(20000);
        expect(state.phase).toBe('finished');
        expect(state.bonusReasons).toEqual([]);
        expect(state.consecutiveSixes).toBe(0);
        expect(state.legalMoves).toEqual([]);
        expect(state.dice).toBeNull();
        expect(state.winnerTeam === 1 || state.winnerTeam === 2).toBe(true);
      }

      expect(arrowShortcutCount).toBeGreaterThan(0);
      expect(arrowBonusCount).toBeGreaterThan(0);
    },
  );
});
