import { EMOTES, type Color, type EmoteEvent } from '@ludo/shared';
import { MessageCircle } from 'lucide-react';
import { cx } from '../lib/format';

interface EmotePanelProps {
  onEmote?: (emoteId: string) => void;
  events: EmoteEvent[];
  disabled?: boolean;
}

const COLOR_DOT: Record<Color, string> = {
  red: '#ff4d6d',
  green: '#18c47c',
  yellow: '#ffc531',
  blue: '#3d8bff',
};

export function EmotePanel({ onEmote, events, disabled }: EmotePanelProps) {
  const recent = events.slice(-3).reverse();
  return (
    <div className="side-card emote-panel">
      <div className="side-card__head">
        <span>
          <MessageCircle size={15} /> Quick emotes
        </span>
        <small>{onEmote ? 'Tap to cheer' : 'Offline'}</small>
      </div>
      {onEmote ? (
        <div className="emote-grid">
          {EMOTES.map((emote) => (
            <button
              key={emote.id}
              type="button"
              className="emote-btn"
              onClick={() => onEmote(emote.id)}
              disabled={disabled}
              title={emote.label}
              aria-label={`Send emote: ${emote.label}`}
            >
              <span className="emote-btn__emoji">{emote.emoji}</span>
              <span className="emote-btn__label">{emote.label}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="emote-offline-note">Quick emotes are available in online and private-room matches.</p>
      )}
      <div className="emote-feed" aria-live="polite">
        {recent.length === 0 ? (
          <span className="emote-feed__empty">Emotes from the table will appear here.</span>
        ) : (
          recent.map((event) => {
            const def = EMOTES.find((e) => e.id === event.id);
            return (
              <div key={`${event.ts}-${event.color}-${event.id}`} className="emote-feed__row">
                <span className="emote-feed__dot" style={{ background: COLOR_DOT[event.color] }} />
                <span className="emote-feed__name">{event.name}</span>
                <span className="emote-feed__text">
                  {def?.emoji} {def?.label ?? ''}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
