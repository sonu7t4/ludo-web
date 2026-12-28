import { cx } from '../lib/format';

const PIP_LAYOUT: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

interface DiceVisualProps {
  face: number | null;
  rolling?: boolean;
  accent?: string;
  size?: 'sm' | 'md' | 'lg';
  rollingClass?: boolean;
  className?: string;
}

export function DiceVisual({ face, rolling, accent = '#ffb224', size = 'md', className }: DiceVisualProps) {
  const active = face !== null && PIP_LAYOUT[face] ? PIP_LAYOUT[face] : [];
  return (
    <span
      className={cx('dice-wrap', `dice-wrap--${size}`, rolling && 'is-rolling', className)}
      style={{ ['--dice-accent' as string]: accent }}
    >
      <span className={cx('dice', face === null && 'dice--empty')} aria-hidden="true">
        {face === null ? (
          <span className="dice__q">?</span>
        ) : (
          <span className="dice__grid">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className={cx('dice__cell', active.includes(i) && 'is-pip')}>
                {active.includes(i) && <span className="dice__pip" />}
              </span>
            ))}
          </span>
        )}
      </span>
    </span>
  );
}
