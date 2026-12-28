import { COLORS, LAST_TRACK_POS, type Color, type RuleMode, type RuleSet, type ShortcutHop } from './types';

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
 * Arrow Mode shortcut board data (PROVISIONAL)
 * ---------------------------------------------------------------------------
 * The authentic Ludo Star Arrow Mode cell layout could not be verified from any
 * accessible source while building this feature, so this layout is a deliberate,
 * clearly documented house rule set. It is symmetric (identical around all four
 * starts), lives only on plain shared-track cells (never on starts, stars, lane
 * entries or home lanes) and is the single source of truth for the client board
 * renderer, the engine, the AI and the server.
 *
 * Per quadrant (offsets relative to that color's start index):
 *   +2  -> +5   (3 steps; +5 is itself an arrow, so this chains)
 *   +5  -> +8   (3 steps; +8 is the quadrant's safe star square)
 *   +10 -> +12  (2 steps; plain cell, just before the next start)
 *
 * A shortcut is only followed when the landing token stays on the shared track:
 * if the jump would cross position 50 into the mover's home lane, the arrow is
 * ignored for that move.
 */
export interface ArrowShortcut {
  /** Main-track index of the arrow trigger cell. */
  fromTrack: number;
  /** Main-track index where the arrow drops the token. */
  toTrack: number;
  /** Clockwise step distance from fromTrack to toTrack. */
  steps: number;
}

const ARROW_RELATIVE_HOPS: ReadonlyArray<readonly [number, number]> = [
  [2, 5],
  [5, 8],
  [10, 12],
];

function buildArrowShortcuts(): readonly ArrowShortcut[] {
  const list: ArrowShortcut[] = [];
  for (const color of COLORS) {
    const start = START_INDEX[color];
    for (const [fromRel, toRel] of ARROW_RELATIVE_HOPS) {
      list.push({
        fromTrack: (start + fromRel) % MAIN_TRACK_LENGTH,
        toTrack: (start + toRel) % MAIN_TRACK_LENGTH,
        steps: toRel - fromRel,
      });
    }
  }
  return list;
}

/** All Arrow Mode shortcuts, ordered by quadrant (Green, Yellow, Blue, Red). */
export const ARROW_SHORTCUTS: readonly ArrowShortcut[] = buildArrowShortcuts();

/** Lookup of arrow shortcuts by trigger track index. */
export const ARROW_SHORTCUT_BY_TRACK: ReadonlyMap<number, ArrowShortcut> = new Map(
  ARROW_SHORTCUTS.map((shortcut) => [shortcut.fromTrack, shortcut]),
);

/** Hard safety cap on chained shortcuts in a single move (loop guard). */
export const MAX_ARROW_HOPS = 8;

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
 * `rawTarget` (relative to its own start). Stops at the first non-arrow cell, when
 * a jump would enter the home lane / finish (position > 50), when an arrow would be
 * triggered twice (loop guard), or after `MAX_ARROW_HOPS` chained hops. Classic mode
 * always returns `rawTarget` unchanged.
 */
export function applyArrowShortcuts(color: Color, rawTarget: number, ruleMode: RuleMode = 'classic'): ShortcutResolution {
  if (ruleMode !== 'arrow' || rawTarget < 0 || rawTarget > LAST_TRACK_POS) {
    return { to: rawTarget, path: [], shortcuts: [] };
  }

  let pos = rawTarget;
  const path: number[] = [];
  const shortcuts: ShortcutHop[] = [];
  const triggered = new Set<number>();

  while (shortcuts.length < MAX_ARROW_HOPS) {
    const track = trackIndexFor(color, pos);
    if (track === null) break;
    const arrow = ARROW_SHORTCUT_BY_TRACK.get(track);
    if (!arrow || triggered.has(track)) break;
    const nextPos = pos + arrow.steps;
    // Never let an arrow jump into the home lane, the center, or off the shared track.
    if (nextPos > LAST_TRACK_POS) break;
    // Geometric sanity check: the landing track must match the authoritative arrow data.
    if (trackIndexFor(color, nextPos) !== arrow.toTrack) break;
    triggered.add(track);
    shortcuts.push({ fromTrack: track, toTrack: arrow.toTrack, fromPos: pos, toPos: nextPos });
    pos = nextPos;
    path.push(pos);
  }

  return { to: pos, path, shortcuts };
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
