import { COLORS, FIRST_HOME_LANE_POS, type Color, type RuleMode, type RuleSet, type ShortcutHop } from './types';

export const BOARD_UNITS = 15;
export const MAIN_TRACK_LENGTH = 52;

/** A point in board units, where cell (col,row) spans [col,col+1] × [row,row+1]. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Cell coordinates [col, row] for the 52 shared track cells, in clockwise travel order
 * (matching the classic Ludo Star board). Index 0 is Green's start square.
 */
export const MAIN_PATH: ReadonlyArray<readonly [number, number]> = [
  [1, 6], // 0  Green start
  [2, 6],
  [3, 6],
  [4, 6],
  [5, 6],
  [6, 5],
  [6, 4],
  [6, 3],
  [6, 2], // 8  star (safe) - Green
  [6, 1],
  [6, 0],
  [7, 0], // 11 Yellow home-lane entry
  [8, 0],
  [8, 1], // 13 Yellow start
  [8, 2],
  [8, 3],
  [8, 4],
  [8, 5],
  [9, 6],
  [10, 6],
  [11, 6],
  [12, 6], // 21 star (safe) - Yellow
  [13, 6],
  [14, 6],
  [14, 7], // 24 Blue home-lane entry
  [14, 8],
  [13, 8], // 26 Blue start
  [12, 8],
  [11, 8],
  [10, 8],
  [9, 8],
  [8, 9],
  [8, 10],
  [8, 11],
  [8, 12], // 34 star (safe) - Blue
  [8, 13],
  [8, 14],
  [7, 14], // 37 Red home-lane entry
  [6, 14],
  [6, 13], // 39 Red start
  [6, 12],
  [6, 11],
  [6, 10],
  [6, 9],
  [5, 8],
  [4, 8],
  [3, 8],
  [2, 8], // 47 star (safe) - Red
  [1, 8],
  [0, 8],
  [0, 7], // 50 Green home-lane entry
  [0, 6],
];

/** Track index of each color's starting square. */
export const START_INDEX: Record<Color, number> = {
  green: 0,
  yellow: 13,
  blue: 26,
  red: 39,
};

/** Track indices that protect a token from capture (all four starts + four star squares). */
export const SAFE_TRACK_INDICES: ReadonlySet<number> = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

/** The four plain star squares, 8 steps after each color's start (the starts are stars too). */
export const STAR_TRACK_INDICES: ReadonlySet<number> = new Set([8, 21, 34, 47]);

/** Color that owns each colored starting square. */
export const TRACK_START_COLORS: Partial<Record<number, Color>> = {
  0: 'green',
  13: 'yellow',
  26: 'blue',
  39: 'red',
};

/** Color that owns each colored star square (8 steps after its start). */
export const TRACK_STAR_COLORS: Partial<Record<number, Color>> = {
  8: 'green',
  21: 'yellow',
  34: 'blue',
  47: 'red',
};

/**
 * ---------------------------------------------------------------------------
 * Arrow Mode shortcut board data (verified against the Ludo Star reference)
 * ---------------------------------------------------------------------------
 * The reference board (docs/reference/ludo-star-arrow.png) shows eight gray
 * feathered arrow glyphs. Only the four large curved U-arrows are gameplay
 * shortcuts, and each one belongs to the color whose home lane it enters:
 *
 *   Color   Trigger cell  Trigger track index  Owner pos  Destination
 *   Yellow  [6,1]         9                    48         home lane slot 1 (pos 51)
 *   Blue    [13,6]        22                   48         home lane slot 1 (pos 51)
 *   Red     [8,13]        35                   48         home lane slot 1 (pos 51)
 *   Green   [1,8]         48                   48         home lane slot 1 (pos 51)
 *
 * Each shortcut is color-specific: only the owner's token, ending its dice
 * movement exactly on its own position 48, follows the arrow over the two
 * remaining shared-track cells (owner positions 49 and 50) into the first cell
 * of its own home lane (owner position 51). The skipped cells are never landed
 * on, the destination is a protected home-lane cell, and chaining is impossible
 * because the destination is off the shared track. Classic mode ignores arrows.
 */
export interface ArrowShortcut {
  /** Color whose token activates this arrow. */
  color: Color;
  /** Main-track index of the trigger cell. */
  fromTrack: number;
  /** Owner-relative token position that triggers the jump (48). */
  fromPos: number;
  /** Owner-relative position after the jump (first home-lane cell, 51). */
  toPos: number;
  /** Positions advanced by the jump (3: 48 -> 51). */
  steps: number;
}

/** Owner-relative position (three before the lane entry) that triggers a curved arrow. */
export const ARROW_TRIGGER_POS = 48;

/** Verified Ludo Star Arrow Mode shortcuts: one per color, into its own home lane. */
export const ARROW_SHORTCUTS: readonly ArrowShortcut[] = [
  { color: 'yellow', fromTrack: 9, fromPos: ARROW_TRIGGER_POS, toPos: FIRST_HOME_LANE_POS, steps: 3 },
  { color: 'blue', fromTrack: 22, fromPos: ARROW_TRIGGER_POS, toPos: FIRST_HOME_LANE_POS, steps: 3 },
  { color: 'red', fromTrack: 35, fromPos: ARROW_TRIGGER_POS, toPos: FIRST_HOME_LANE_POS, steps: 3 },
  { color: 'green', fromTrack: 48, fromPos: ARROW_TRIGGER_POS, toPos: FIRST_HOME_LANE_POS, steps: 3 },
];

/** Lookup of arrow shortcuts by trigger track index. */
export const ARROW_SHORTCUT_BY_TRACK: ReadonlyMap<number, ArrowShortcut> = new Map(
  ARROW_SHORTCUTS.map((shortcut) => [shortcut.fromTrack, shortcut]),
);

/**
 * Small diagonal arrows at the inner corners of the reference board. They are
 * visual direction markers for the normal clockwise corner move (k -> k+1),
 * shared by every color, and never add extra movement.
 */
export interface ArrowDirectionIndicator {
  fromTrack: number;
  toTrack: number;
}

export const ARROW_DIRECTION_INDICATORS: readonly ArrowDirectionIndicator[] = [
  { fromTrack: 4, toTrack: 5 },
  { fromTrack: 17, toTrack: 18 },
  { fromTrack: 30, toTrack: 31 },
  { fromTrack: 43, toTrack: 44 },
];

/** Hard safety cap on shortcut hops per move (the verified layout cannot chain). */
export const MAX_ARROW_HOPS = 1;

export interface ShortcutResolution {
  /** Final position after the dice steps and any shortcuts (equals rawTarget if none apply). */
  to: number;
  /** Positions after the dice move: each shortcut destination in order. */
  path: number[];
  /** Shortcut hops that were applied, in order. */
  shortcuts: ShortcutHop[];
}

/**
 * Resolves Arrow Mode shortcuts for a token that just finished its dice steps at
 * `rawTarget` (relative to its own start). A shortcut triggers only when the
 * `color`'s own token ends exactly on owner position 48, and always drops it into
 * the first cell of its own home lane (position 51), skipping positions 49 and 50.
 * Other colors on the same physical cell, any other landing, home-lane/finish
 * landings and every Classic mode move are returned unchanged.
 */
export function applyArrowShortcuts(color: Color, rawTarget: number, ruleMode: RuleMode = 'classic'): ShortcutResolution {
  const unchanged: ShortcutResolution = { to: rawTarget, path: [], shortcuts: [] };
  if (ruleMode !== 'arrow' || rawTarget !== ARROW_TRIGGER_POS) return unchanged;

  const fromTrack = trackIndexFor(color, rawTarget);
  if (fromTrack === null) return unchanged;
  const arrow = ARROW_SHORTCUT_BY_TRACK.get(fromTrack);
  // Only the owning color may activate its own arrow, and only from its pos-48 cell.
  if (!arrow || arrow.color !== color || arrow.fromPos !== rawTarget) return unchanged;

  const nextPos = rawTarget + arrow.steps;
  // Defensive guard: the jump must land exactly on the first home-lane cell.
  if (nextPos !== FIRST_HOME_LANE_POS || arrow.toPos !== nextPos) return unchanged;

  const hop: ShortcutHop = { fromTrack, toTrack: null, fromPos: rawTarget, toPos: nextPos };
  return { to: nextPos, path: [nextPos], shortcuts: [hop] };
}

/** The five colored home-lane cells for each player, in travel order (outermost → center). */
export const HOME_LANE_CELLS: Record<Color, ReadonlyArray<readonly [number, number]>> = {
  green: [
    [1, 7],
    [2, 7],
    [3, 7],
    [4, 7],
    [5, 7],
  ],
  yellow: [
    [7, 1],
    [7, 2],
    [7, 3],
    [7, 4],
    [7, 5],
  ],
  blue: [
    [13, 7],
    [12, 7],
    [11, 7],
    [10, 7],
    [9, 7],
  ],
  red: [
    [7, 13],
    [7, 12],
    [7, 11],
    [7, 10],
    [7, 9],
  ],
};

/** Base quadrant origin (top-left cell) for each color. */
export const BASE_QUADRANT: Record<Color, { col: number; row: number }> = {
  red: { col: 0, row: 9 },
  green: { col: 0, row: 0 },
  yellow: { col: 9, row: 0 },
  blue: { col: 9, row: 9 },
};

/**
 * Center coordinates (board units) for the four resting slots inside each base quadrant.
 * Tokens in a base keep their slot when they return home.
 */
export const BASE_SLOTS: Record<Color, readonly Point[]> = {
  red: [
    { x: 1.65, y: 10.65 },
    { x: 4.35, y: 10.65 },
    { x: 1.65, y: 13.35 },
    { x: 4.35, y: 13.35 },
  ],
  green: [
    { x: 1.65, y: 1.65 },
    { x: 4.35, y: 1.65 },
    { x: 1.65, y: 4.35 },
    { x: 4.35, y: 4.35 },
  ],
  yellow: [
    { x: 10.65, y: 1.65 },
    { x: 13.35, y: 1.65 },
    { x: 10.65, y: 4.35 },
    { x: 13.35, y: 4.35 },
  ],
  blue: [
    { x: 10.65, y: 10.65 },
    { x: 13.35, y: 10.65 },
    { x: 10.65, y: 13.35 },
    { x: 13.35, y: 13.35 },
  ],
};

/** Small 2×2 clusters inside each colored center triangle, one slot per finished token. */
export const FINISH_SLOTS: Record<Color, readonly Point[]> = {
  green: [
    { x: 6.38, y: 7.28 },
    { x: 6.38, y: 7.72 },
    { x: 6.9, y: 7.3 },
    { x: 6.9, y: 7.7 },
  ],
  yellow: [
    { x: 7.28, y: 6.38 },
    { x: 7.72, y: 6.38 },
    { x: 7.3, y: 6.9 },
    { x: 7.7, y: 6.9 },
  ],
  blue: [
    { x: 8.62, y: 7.28 },
    { x: 8.62, y: 7.72 },
    { x: 8.1, y: 7.3 },
    { x: 8.1, y: 7.7 },
  ],
  red: [
    { x: 7.28, y: 8.62 },
    { x: 7.72, y: 8.62 },
    { x: 7.3, y: 8.1 },
    { x: 7.7, y: 8.1 },
  ],
};

/** Triangle vertices of the center home square; each triangle faces its color's home lane. */
export const CENTER_TRIANGLES: Record<Color, ReadonlyArray<readonly [number, number]>> = {
  green: [
    [6, 6],
    [6, 9],
    [7.5, 7.5],
  ],
  yellow: [
    [6, 6],
    [9, 6],
    [7.5, 7.5],
  ],
  blue: [
    [9, 6],
    [9, 9],
    [7.5, 7.5],
  ],
  red: [
    [6, 9],
    [9, 9],
    [7.5, 7.5],
  ],
};

/** Track index for a token position on the shared track, or null when off the track. */
export function trackIndexFor(color: Color, pos: number): number | null {
  if (pos < 0 || pos > 50) return null;
  return (START_INDEX[color] + pos) % MAIN_TRACK_LENGTH;
}

/** Whether a token position rests on a protected square (base, home lane, home or safe track). */
export function isProtectedPosition(color: Color, pos: number, rules: Pick<RuleSet, 'safeCells'>): boolean {
  if (pos < 0 || pos > 50) return true;
  if (!rules.safeCells) return false;
  const trackIndex = trackIndexFor(color, pos);
  return trackIndex !== null && SAFE_TRACK_INDICES.has(trackIndex);
}

/** Raw board coordinate of a token before overlap spreading. */
export function getTokenCoord(color: Color, tokenIndex: number, pos: number): Point {
  if (pos < 0) {
    return BASE_SLOTS[color][tokenIndex % 4];
  }
  if (pos === 56) {
    return FINISH_SLOTS[color][tokenIndex % 4];
  }
  if (pos >= 51) {
    const [col, row] = HOME_LANE_CELLS[color][pos - 51];
    return { x: col + 0.5, y: row + 0.5 };
  }
  const trackIndex = trackIndexFor(color, pos)!;
  const [col, row] = MAIN_PATH[trackIndex];
  return { x: col + 0.5, y: row + 0.5 };
}

/** All arm cells for a board quadrant (used by the SVG renderer). */
export function getArmCells(): Array<{ col: number; row: number; kind: 'track' | 'home'; color?: Color }> {
  const cells: Array<{ col: number; row: number; kind: 'track' | 'home'; color?: Color }> = [];
  const seen = new Set<string>();
  const key = (col: number, row: number) => `${col},${row}`;

  for (const [col, row] of MAIN_PATH) {
    cells.push({ col, row, kind: 'track' });
    seen.add(key(col, row));
  }

  for (const color of COLORS) {
    for (const [col, row] of HOME_LANE_CELLS[color]) {
      if (!seen.has(key(col, row))) {
        cells.push({ col, row, kind: 'home', color });
        seen.add(key(col, row));
      }
    }
  }
  return cells;
}
