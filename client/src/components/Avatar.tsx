import type { Color } from '@ludo/shared';
import { cx } from '../lib/format';

interface AvatarProps {
  avatar: string;
  color?: Color | null;
  size?: number;
  className?: string;
  dim?: boolean;
}

export function Avatar({ avatar, color, size = 44, className, dim }: AvatarProps) {
  return (
    <span
      className={cx('avatar', color && `avatar--${color}`, dim && 'avatar--dim', className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.52) }}
      aria-hidden="true"
    >
      <span className="avatar__emoji">{avatar || '🦊'}</span>
    </span>
  );
}
