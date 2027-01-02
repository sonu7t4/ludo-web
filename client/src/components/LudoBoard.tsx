import { useMemo, type CSSProperties } from 'react';
import {
  ARROW_DIRECTION_INDICATORS,
  ARROW_SHORTCUTS,
  BASE_QUADRANT,
  BASE_SLOTS,
  COLORS,
  FINISHED_POS,
  MAIN_PATH,
  TRACK_STAR_COLORS,
  TRACK_START_COLORS,
  getArmCells,
  getTokenCoord,
  type Color,
  type LegalMove,
  type RuleMode,
  type TokenState,
} from '@ludo/shared';
import { cx } from '../lib/format';

interface LudoBoardProps {
  tokens: TokenState[];
  legalMoves: LegalMove[];
  interactive: boolean;
  onTokenClick: (tokenId: string) => void;
  showTargetHints: boolean;
  ruleMode?: RuleMode;
}

const ARM_CELLS = getArmCells();

const CELL_TRACK_INDEX = new Map<string, number>();
MAIN_PATH.forEach(([col, row], index) => CELL_TRACK_INDEX.set(`${col},${row}`, index));

/** Rotation (degrees clockwise around the board center) that maps the base top/top-left arrow to each owner's arrow. */
const ARROW_ROTATION_BY_COLOR: Record<Color, number> = {
  yellow: 0,
  blue: 90,
  red: 180,
  green: 270,
};

function svgPoint(x: number, y: number): string {
  return `${x.toFixed(3)} ${y.toFixed(3)}`;
}

/**
 * Reference-matching gray vector arrows, shown in Arrow Mode only.
 * Base geometry is authored for the top arm (Yellow's curved U-arrow) and the
 * top-left inner corner (diagonal marker 4 -> 5); the other three of each kind
 * are exact 90-degree rotations around the board center (7.5, 7.5).
 * Every coordinate is measured from the authoritative Ludo Star screenshot.
 */
const CURVED_ARROW = {
  // Feather tail in trigger cell (6,1), semicircular arch through the outer track row (row 0),
  // head in lane cell (7,1). Semicircle center (7.035, 0.684), radius 0.534 -> legs x = 6.501 / 7.569,
  // arch peak v = 0.150. Measured from the reference top-arm fit (legs 0.501/1.569, peak ~0.15).
  feather:
    'M 6.5 1.25 C 6.555 1.29 6.62 1.35 6.66 1.46 L 6.66 1.63 L 6.5 1.56 L 6.34 1.63 L 6.34 1.46 C 6.38 1.35 6.445 1.29 6.5 1.25 Z',
  shaft: 'M 6.501 1.31 L 6.501 0.684 A 0.534 0.534 0 0 1 7.569 0.684 L 7.569 1.5',
  head: 'M 7.565 1.755 L 7.42 1.445 L 7.565 1.5 L 7.71 1.445 Z',
};

const DIAGONAL_ARROW = (() => {
  const cornerX = 6;
  const cornerY = 6;
  const dx = Math.SQRT1_2;
  const dy = -Math.SQRT1_2;
  const point = (along: number, across = 0) =>
    svgPoint(cornerX + dx * along - dy * across, cornerY + dy * along + dx * across);
  return {
    // Spans two diagonally opposite white arm cells through the inner corner vertex:
    // feather barbs reach along -0.90, head tip along +0.91.
    feather: `M ${point(-0.51, 0.025)} L ${point(-0.6, 0.09)} L ${point(-0.68, 0.175)} L ${point(-0.86, 0.185)} L ${point(-0.9, 0.17)} L ${point(-0.85)} L ${point(-0.9, -0.17)} L ${point(-0.86, -0.185)} L ${point(-0.68, -0.175)} L ${point(-0.6, -0.09)} L ${point(-0.51, -0.025)} Z`,
    shaft: `M ${point(-0.56)} L ${point(0.58)}`,
    head: `M ${point(0.91)} L ${point(0.55, 0.16)} L ${point(0.595)} L ${point(0.55, -0.16)} Z`,
  };
})();

/** Flat classic fills matched to the LUDO STAR reference board. */
const CELL_FILL: Record<Color, string> = {
  red: '#e02229',
  green: '#0b9552',
  yellow: '#f7d200',
  blue: '#1196d2',
};

/** Generate a star polygon centered at (cx, cy) in board units. */
function starPoints(cx: number, cy: number, outer: number, inner: number, points = 5): string {
  const coords: string[] = [];
  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    coords.push(`${(cx + Math.cos(angle) * radius).toFixed(3)},${(cy + Math.sin(angle) * radius).toFixed(3)}`);
  }
  return coords.join(' ');
}

/** 15×15 Ludo board drawn as crisp SVG, plus an HTML layer for animated tokens. */
export function LudoBoard({
  tokens,
  legalMoves,
  interactive,
  onTokenClick,
  showTargetHints,
  ruleMode = 'classic',
}: LudoBoardProps) {
  const movableIds = useMemo(() => new Set(legalMoves.map((m) => m.tokenId)), [legalMoves]);

  const layeredTokens = useMemo(() => {
    interface Entry {
      token: TokenState;
      rawX: number;
      rawY: number;
      x: number;
      y: number;
      size: 'normal' | 'stacked' | 'crowded' | 'finished';
      finished: boolean;
    }

    const raw: Entry[] = tokens.map((token) => {
      const p = getTokenCoord(token.color, token.index, token.pos);
      return {
        token,
        rawX: p.x,
        rawY: p.y,
        x: p.x,
        y: p.y,
        size: 'normal',
        finished: token.pos === FINISHED_POS,
      };
    });

    const groups = new Map<string, Entry[]>();
    for (const entry of raw) {
      const key = `${entry.rawX.toFixed(2)},${entry.rawY.toFixed(2)}`;
      const list = groups.get(key);
      if (list) list.push(entry);
      else groups.set(key, [entry]);
    }

    const result: Entry[] = [];
    for (const group of groups.values()) {
      const n = group.length;
      if (n === 1) {
        group[0].size = group[0].finished ? 'finished' : 'normal';
        result.push(group[0]);
        continue;
      }
      const radius = n === 2 ? 0.17 : n === 3 ? 0.18 : n === 4 ? 0.17 : 0.22;
      group.forEach((entry, index) => {
        let dx = 0;
        let dy = 0;
        if (n === 2) {
          dx = index === 0 ? -radius : radius;
          dy = 0;
        } else if (n === 3) {
          const angle = -Math.PI / 2 + (index * 2 * Math.PI) / 3;
          dx = Math.cos(angle) * radius;
          dy = Math.sin(angle) * radius;
        } else if (n === 4) {
          dx = (index % 2 === 0 ? -1 : 1) * radius;
          dy = (index < 2 ? -1 : 1) * radius;
        } else {
          const angle = -Math.PI / 2 + (index * 2 * Math.PI) / n;
          dx = Math.cos(angle) * radius;
          dy = Math.sin(angle) * radius;
        }
        entry.x = entry.rawX + dx;
        entry.y = entry.rawY + dy;
        entry.size = n > 4 ? 'crowded' : 'stacked';
        result.push(entry);
      });
    }
    return result;
  }, [tokens]);

  const targetHints = useMemo(() => {
    if (!showTargetHints || legalMoves.length === 0) return [];
    const seen = new Set<string>();
    const hints: Array<{ key: string; x: number; y: number; captures: number; finishes: boolean; color: Color; tokenId: string }> = [];
    for (const move of legalMoves) {
      const token = tokens.find((t) => t.id === move.tokenId);
      if (!token) continue;
      const p = getTokenCoord(token.color, token.index, move.to);
      const key = `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hints.push({ key: move.tokenId, x: p.x, y: p.y, captures: move.captures.length, finishes: move.finishes, color: token.color, tokenId: move.tokenId });
    }
    return hints;
  }, [legalMoves, tokens, showTargetHints]);

  const activeColor = legalMoves[0] ? tokens.find((t) => t.id === legalMoves[0].tokenId)?.color ?? 'red' : 'red';

  return (
    <div className="board-surface">
      <svg
        className="board-svg"
        viewBox="0 0 15 15"
        role="img"
        aria-label={ruleMode === 'arrow' ? 'Ludo Nova game board with Arrow Mode shortcuts' : 'Ludo Nova game board'}
      >
        <rect x="0" y="0" width="15" height="15" fill="#ffffff" />

        {/* Four flat home bases matching the LUDO STAR reference: saturated frame, white panel, four colored squares. */}
        {COLORS.map((color) => {
          const q = BASE_QUADRANT[color];
          return (
            <g key={color}>
              <rect
                x={q.col + 0.04}
                y={q.row + 0.04}
                width={5.92}
                height={5.92}
                rx={0.18}
                fill={CELL_FILL[color]}
              />
              <rect x={q.col + 0.5} y={q.row + 0.5} width={5} height={5} rx={0.06} fill="#ffffff" />
              {BASE_SLOTS[color].map((slot, i) => (
                <rect
                  key={i}
                  x={slot.x - 0.68}
                  y={slot.y - 0.68}
                  width={1.36}
                  height={1.36}
                  rx={0.08}
                  fill={CELL_FILL[color]}
                />
              ))}
            </g>
          );
        })}

        {/* Track and home-lane cells. Colored cells always carry a white, dark-outlined star. */}
        {ARM_CELLS.map(({ col, row, kind, color }) => {
          const key = `${col},${row}`;
          const trackIndex = CELL_TRACK_INDEX.get(key);
          const owner: Color | undefined =
            kind === 'home' ? color : trackIndex !== undefined ? TRACK_START_COLORS[trackIndex] ?? TRACK_STAR_COLORS[trackIndex] : undefined;
          return (
            <g key={key}>
              <rect
                x={col}
                y={row}
                width={1}
                height={1}
                fill={owner ? CELL_FILL[owner] : '#ffffff'}
                stroke="#6e7683"
                strokeWidth={0.04}
              />
              {owner && (
                <polygon
                  points={starPoints(col + 0.5, row + 0.5, 0.3, 0.13)}
                  fill="#ffffff"
                  stroke="rgba(45,45,45,0.72)"
                  strokeWidth={0.04}
                  strokeLinejoin="round"
                />
              )}
            </g>
          );
        })}

        {/* White center with the LUDO STAR wordmark, matching the reference board. */}
        <g>
          <rect x="6" y="6" width="3" height="3" fill="#ffffff" stroke="#6e7683" strokeWidth={0.04} />
          <text
            x="7.5"
            y="7.22"
            textAnchor="middle"
            fontFamily="'Fredoka Variable', 'Fredoka', 'Trebuchet MS', sans-serif"
            fontSize={0.92}
            fontWeight={700}
            fill="#d8262b"
          >
            LUDO
          </text>
          <text
            x="7.5"
            y="8.16"
            textAnchor="middle"
            fontFamily="'Fredoka Variable', 'Fredoka', 'Trebuchet MS', sans-serif"
            fontSize={0.92}
            fontWeight={700}
            fill="#d8262b"
          >
            STAR
          </text>
        </g>

        {/* subtle outer border */}
        <rect x="0.04" y="0.04" width="14.92" height="14.92" rx="0.35" fill="none" stroke="rgba(35,40,50,0.4)" strokeWidth="0.08" />
      </svg>

      {/* Landing target rings */}
      {showTargetHints && targetHints.length > 0 && (
        <div className="board-hints" aria-hidden="true">
          {targetHints.map((hint) => (
            <span
              key={hint.key}
              className={cx('move-hint', hint.captures > 0 && 'move-hint--capture', hint.finishes && 'move-hint--home')}
              style={{ left: `${(hint.x / 15) * 100}%`, top: `${(hint.y / 15) * 100}%` }}
            >
              {hint.captures > 0 && <span className="move-hint__badge">×</span>}
              {hint.finishes && <span className="move-hint__badge">★</span>}
            </span>
          ))}
        </div>
      )}

      {/* Tokens */}
      <div className="board-tokens">
        {layeredTokens.map(({ token, x, y, size, finished }) => {
          const movable = movableIds.has(token.id);
          const clickable = interactive && movable;
          const label = `${token.color} token ${token.index + 1}${finished ? ' (home)' : token.pos < 0 ? ' (in base)' : ''}${movable ? ', can move' : ''}`;
          const style = {
            left: `${(x / 15) * 100}%`,
            top: `${(y / 15) * 100}%`,
            '--token-glow': activeColor,
          } as CSSProperties;
          return (
            <button
              key={token.id}
              type="button"
              className={cx(
                'board-token',
                `board-token--${token.color}`,
                `board-token--${size}`,
                finished && 'is-finished',
                movable && 'is-movable',
                clickable && 'is-clickable',
              )}
              style={style}
              onClick={() => {
                if (clickable) onTokenClick(token.id);
              }}
              disabled={!clickable}
              aria-label={label}
              aria-pressed={movable ? true : undefined}
            >
              <span className="board-token__inner">
                {finished && <span className="board-token__crown">★</span>}
              </span>
            </button>
          );
        })}
      </div>

      {/* Arrow Mode reference art: four color-specific curved shortcut arrows and four visual
          corner-direction markers, drawn above the token layer (non-interactive) so tokens
          never hide the arrow design. */}
      {ruleMode === 'arrow' && (
        <svg className="board-arrows" viewBox="0 0 15 15" aria-hidden="true">
          {ARROW_SHORTCUTS.map((shortcut) => (
            <g
              key={`arrow-shortcut-${shortcut.color}`}
              className="board-arrow board-arrow--shortcut"
              data-arrow-from={shortcut.fromTrack}
              data-arrow-to-pos={shortcut.toPos}
              data-arrow-color={shortcut.color}
              transform={`rotate(${ARROW_ROTATION_BY_COLOR[shortcut.color]} 7.5 7.5)`}
            >
              <path d={CURVED_ARROW.feather} className="board-arrow__fill board-arrow__feather" />
              <path d={CURVED_ARROW.shaft} className="board-arrow__shaft board-arrow__shaft--curve" />
              <path d={CURVED_ARROW.head} className="board-arrow__fill" />
            </g>
          ))}
          {ARROW_DIRECTION_INDICATORS.map((indicator, index) => (
            <g
              key={`arrow-indicator-${indicator.fromTrack}`}
              className="board-arrow board-arrow--indicator"
              data-arrow-from={indicator.fromTrack}
              data-arrow-to={indicator.toTrack}
              transform={`rotate(${index * 90} 7.5 7.5)`}
            >
              <path d={DIAGONAL_ARROW.feather} className="board-arrow__fill board-arrow__feather" />
              <path d={DIAGONAL_ARROW.shaft} className="board-arrow__shaft board-arrow__shaft--diagonal" />
              <path d={DIAGONAL_ARROW.head} className="board-arrow__fill" />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
