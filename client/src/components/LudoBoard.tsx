import { useMemo, type CSSProperties } from 'react';
import {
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

/** Precomputed arrow glyph geometry, derived from the authoritative shared shortcut table. */
const ARROW_GLYPHS = ARROW_SHORTCUTS.map((shortcut) => {
  const [fromCol, fromRow] = MAIN_PATH[shortcut.fromTrack];
  const [toCol, toRow] = MAIN_PATH[shortcut.toTrack];
  const cx = fromCol + 0.5;
  const cy = fromRow + 0.5;
  let dx = toCol + 0.5 - cx;
  let dy = toRow + 0.5 - cy;
  const length = Math.hypot(dx, dy) || 1;
  dx /= length;
  dy /= length;
  const tailX = cx - dx * 0.26;
  const tailY = cy - dy * 0.26;
  const tipX = cx + dx * 0.27;
  const tipY = cy + dy * 0.27;
  const headLength = 0.2;
  const halfWidth = 0.17;
  const baseX = tipX - dx * headLength;
  const baseY = tipY - dy * headLength;
  const perpX = -dy;
  const perpY = dx;
  const headPoints = [
    `${tipX.toFixed(3)},${tipY.toFixed(3)}`,
    `${(baseX + perpX * halfWidth).toFixed(3)},${(baseY + perpY * halfWidth).toFixed(3)}`,
    `${(baseX - perpX * halfWidth).toFixed(3)},${(baseY - perpY * halfWidth).toFixed(3)}`,
  ].join(' ');
  return {
    ...shortcut,
    col: fromCol,
    row: fromRow,
    tailX,
    tailY,
    tipX,
    tipY,
    headPoints,
  };
});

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

        {/* Arrow Mode shortcut tiles: neutral badge + directional arrow, drawn only on plain cells. */}
        {ruleMode === 'arrow' &&
          ARROW_GLYPHS.map((arrow) => (
            <g
              key={`arrow-${arrow.fromTrack}`}
              className="board-arrow"
              data-arrow-from={arrow.fromTrack}
              data-arrow-to={arrow.toTrack}
              data-arrow-steps={arrow.steps}
            >
              <title>{`Arrow shortcut: jump ${arrow.steps} steps forward`}</title>
              <rect
                x={arrow.col + 0.13}
                y={arrow.row + 0.13}
                width={0.74}
                height={0.74}
                rx={0.2}
                fill="#e8f1ff"
                stroke="#7d9cc9"
                strokeWidth={0.035}
              />
              <line
                x1={arrow.tailX}
                y1={arrow.tailY}
                x2={arrow.tipX}
                y2={arrow.tipY}
                stroke="#1d3f7a"
                strokeWidth={0.105}
                strokeLinecap="round"
              />
              <polygon points={arrow.headPoints} fill="#1d3f7a" />
            </g>
          ))}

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
    </div>
  );
}
