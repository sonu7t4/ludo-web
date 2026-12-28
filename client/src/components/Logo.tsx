import { cx } from '../lib/format';

interface LogoProps {
  size?: number;
  showText?: boolean;
  className?: string;
  onClick?: () => void;
}

export function LogoMark({ size = 44, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={cx('logo-mark', className)}
      role="img"
      aria-label="Ludo Nova logo"
    >
      <defs>
        <linearGradient id="logo-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#33277f" />
          <stop offset="1" stopColor="#141033" />
        </linearGradient>
        <linearGradient id="logo-red" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff7a90" />
          <stop offset="1" stopColor="#f02d58" />
        </linearGradient>
        <linearGradient id="logo-green" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4df0ae" />
          <stop offset="1" stopColor="#0da864" />
        </linearGradient>
        <linearGradient id="logo-yellow" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffe066" />
          <stop offset="1" stopColor="#f5a600" />
        </linearGradient>
        <linearGradient id="logo-blue" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#66b0ff" />
          <stop offset="1" stopColor="#2563eb" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="62" height="62" rx="18" fill="url(#logo-bg)" stroke="rgba(255,255,255,0.16)" strokeWidth="1.5" />
      <g transform="translate(32 32)">
        <path d="M0 -25 L17 -8 L0 1 L-17 -8 Z" fill="url(#logo-red)" transform="rotate(45) translate(0 -20) rotate(-45)" />
        <path d="M0 -21 L15 -6 L0 2 L-15 -6 Z" fill="url(#logo-red)" />
        <path d="M0 -21 L15 -6 L0 2 L-15 -6 Z" fill="url(#logo-yellow)" transform="rotate(90)" />
        <path d="M0 -21 L15 -6 L0 2 L-15 -6 Z" fill="url(#logo-blue)" transform="rotate(180)" />
        <path d="M0 -21 L15 -6 L0 2 L-15 -6 Z" fill="url(#logo-green)" transform="rotate(270)" />
        <circle r="8.4" fill="#fffdf7" />
        <circle r="4.2" fill="#221a56" />
        <circle cx="-1.5" cy="-1.6" r="1.3" fill="rgba(255,255,255,0.7)" />
      </g>
    </svg>
  );
}

export function Logo({ size = 44, showText = true, className, onClick }: LogoProps) {
  return (
    <div className={cx('logo', onClick && 'logo--clickable', className)} onClick={onClick}>
      <LogoMark size={size} />
      {showText && (
        <div className="logo-text">
          <span className="logo-text__ludo">LUDO</span>
          <span className="logo-text__nova">NOVA</span>
        </div>
      )}
    </div>
  );
}
