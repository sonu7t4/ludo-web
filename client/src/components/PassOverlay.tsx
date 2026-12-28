import { type Color } from '@ludo/shared';
import { ArrowRight, EyeOff } from 'lucide-react';
import { COLOR_LABEL, teammateColor } from '../lib/format';
import { Avatar } from './Avatar';

interface PassOverlayProps {
  color: Color;
  name: string;
  avatar: string;
  onContinue: () => void;
}

export function PassOverlay({ color, name, avatar, onContinue }: PassOverlayProps) {
  const partner = teammateColor(color);
  return (
    <div className="pass-overlay" role="dialog" aria-modal="true" aria-label={`Pass the device to ${name}`}>
      <div className={`pass-card pass-card--${color}`}>
        <div className={`pass-card__glow pass-card__glow--${color}`} />
        <span className="eyebrow">
          <EyeOff size={14} /> PASS &amp; PLAY
        </span>
        <div className="pass-card__avatar-wrap">
          <Avatar avatar={avatar} color={color} size={92} className="pass-card__avatar" />
          <span className={`pass-card__token pass-card__token--${color}`} />
        </div>
        <p className="pass-card__kicker">Pass the device to</p>
        <h2 className="pass-card__name">{name}</h2>
        <div className="pass-card__chips">
          <span className={`chips-color chips-color--${color}`}>{COLOR_LABEL[color]}</span>
          <span>Team: {COLOR_LABEL[color]} + {COLOR_LABEL[partner]}</span>
        </div>
        <p className="pass-card__hint">
          Keep the board hidden until it&apos;s your turn. Once you tap below, roll the dice and make your move.
        </p>
        <button type="button" className={`btn btn--primary btn--lg pass-card__btn pass-card__btn--${color}`} onClick={onContinue}>
          I&apos;m {name} — let&apos;s roll <ArrowRight size={19} />
        </button>
        <span className="pass-card__team-note">Teammate: {COLOR_LABEL[partner]}</span>
      </div>
    </div>
  );
}
