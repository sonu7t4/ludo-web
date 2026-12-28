import type { Color, PlayerConfig } from '@ludo/shared';
import { Bot } from 'lucide-react';
import { COLOR_LABEL, cx, teammateColor } from '../lib/format';
import { Avatar } from './Avatar';

export type PlayerStatusTone = 'active' | 'idle' | 'warn' | 'good' | 'ai';

interface PlayerPanelProps {
  color: Color;
  player: PlayerConfig;
  tokensHome: number;
  isCurrent: boolean;
  isViewer: boolean;
  status: string;
  statusTone?: PlayerStatusTone;
  timerSeconds?: number | null;
  compact?: boolean;
  aiLabel?: string | null;
}

export function PlayerPanel({
  color,
  player,
  tokensHome,
  isCurrent,
  isViewer,
  status,
  statusTone = 'idle',
  timerSeconds,
  compact,
  aiLabel,
}: PlayerPanelProps) {
  const partner = teammateColor(color);
  const badge = aiLabel ?? (player.isAI ? 'CPU' : null);

  return (
    <div
      className={cx(
        'player-panel',
        `player-panel--${color}`,
        isCurrent && 'is-current',
        compact && 'is-compact',
        tokensHome === 4 && 'is-finished',
      )}
      aria-label={`${player.name}, ${COLOR_LABEL[color]}, ${tokensHome} of 4 tokens home${isCurrent ? ', current turn' : ''}`}
    >
      <span className="player-panel__stripe" aria-hidden="true" />
      <Avatar avatar={player.avatar} color={color} size={compact ? 38 : 46} />
      <div className="player-panel__info">
        <div className="player-panel__name-row">
          <strong className="player-panel__name">{player.name}</strong>
          {isViewer && <span className="you-tag">YOU</span>}
        </div>
        <div className="player-panel__meta">
          <span className="color-chip">
            <i />
            {COLOR_LABEL[color]}
          </span>
          <span className="team-chip">Teammate: {COLOR_LABEL[partner]}</span>
          {badge && (
            <span className="ai-chip">
              <Bot size={11} /> {badge}
            </span>
          )}
        </div>
        <div className={cx('player-status', `player-status--${statusTone}`)}>
          <span className="player-status__dot" />
          <span>{status}</span>
        </div>
      </div>
      <div className="player-panel__right">
        {isCurrent && timerSeconds !== undefined && timerSeconds !== null && (
          <span className={cx('panel-timer', timerSeconds <= 8 && 'is-urgent')}>{Math.max(0, Math.ceil(timerSeconds))}s</span>
        )}
        <div className="home-dots" aria-label={`${tokensHome} of 4 tokens home`}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={cx('home-dot', i < tokensHome && 'is-filled')} />
          ))}
        </div>
        <span className="home-count">{tokensHome}/4</span>
      </div>
    </div>
  );
}
