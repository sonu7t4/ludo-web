import { Eye, Moon, Music2, Sun, Volume2 } from 'lucide-react';
import type { AppSettings } from '../lib/storage';
import { Modal } from './Modal';
import { Switch } from './Switch';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
}

export function SettingsModal({ open, onClose, settings, onChange }: SettingsModalProps) {
  const patch = (partial: Partial<AppSettings>) => onChange({ ...settings, ...partial });

  return (
    <Modal open={open} onClose={onClose} title="Settings" subtitle="Tune the table to your liking." size="md">
      <div className="settings-list">
        <div className="settings-row">
          <div className="settings-row__icon settings-row__icon--gold">
            <Volume2 size={19} />
          </div>
          <div className="settings-row__text">
            <strong>Sound effects</strong>
            <span>Dice rolls, moves, captures and celebrations.</span>
          </div>
          <Switch checked={settings.sound} onChange={(v) => patch({ sound: v })} label="Sound effects" tone="gold" />
        </div>

        <div className="settings-row">
          <div className="settings-row__icon settings-row__icon--violet">
            <Music2 size={19} />
          </div>
          <div className="settings-row__text">
            <strong>Background music</strong>
            <span>A gentle ambient loop while you play. Off by default.</span>
          </div>
          <Switch checked={settings.music} onChange={(v) => patch({ music: v })} label="Background music" tone="mint" />
        </div>

        <div className="settings-row">
          <div className="settings-row__icon settings-row__icon--blue">
            <Eye size={19} />
          </div>
          <div className="settings-row__text">
            <strong>Move target hints</strong>
            <span>Show landing rings and capture markers for legal moves.</span>
          </div>
          <Switch checked={settings.hints} onChange={(v) => patch({ hints: v })} label="Move target hints" tone="mint" />
        </div>

        <div className="settings-row">
          <div className="settings-row__icon settings-row__icon--mint">
            {settings.theme === 'dark' ? <Moon size={19} /> : <Sun size={19} />}
          </div>
          <div className="settings-row__text">
            <strong>Interface theme</strong>
            <span>Switch between Midnight and Daylight.</span>
          </div>
          <div className="segmented" role="group" aria-label="Theme">
            <button
              type="button"
              className={settings.theme === 'dark' ? 'is-active' : ''}
              onClick={() => patch({ theme: 'dark' })}
            >
              <Moon size={14} /> Midnight
            </button>
            <button
              type="button"
              className={settings.theme === 'light' ? 'is-active' : ''}
              onClick={() => patch({ theme: 'light' })}
            >
              <Sun size={14} /> Daylight
            </button>
          </div>
        </div>
      </div>
      <p className="settings-footnote">
        Settings, your profile and offline results are stored on this device. Offline modes never need an internet
        connection. Audio starts after your first tap or click.
      </p>
    </Modal>
  );
}
