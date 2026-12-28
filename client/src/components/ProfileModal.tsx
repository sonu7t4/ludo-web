import { useEffect, useState } from 'react';
import {
  AVATARS,
  COLORS,
  type Color,
  type MatchHistoryEntry,
  type ProfileResponse,
  type TeamId,
} from '@ludo/shared';
import { Check, Clock3, Loader2, Pencil, Save, Swords, Trophy, WifiOff } from 'lucide-react';
import { COLOR_LABEL, DIFFICULTY_LABEL, MODE_LABEL, cx, formatDate, formatDuration, timeAgo } from '../lib/format';
import type { LocalProfile, OfflineHistoryEntry, OfflineStats } from '../lib/storage';
import { sanitizeUsername } from '../lib/storage';
import { Avatar } from './Avatar';
import { Modal } from './Modal';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  profile: LocalProfile;
  onSave: (next: { username: string; avatar: string }) => Promise<void>;
  onlineProfile: ProfileResponse | null;
  onlineLoading: boolean;
  onlineError: string | null;
  onRefresh: () => void;
  offlineStats: OfflineStats;
  connected: boolean;
}

function ResultPill({ won }: { won: boolean }) {
  return <span className={cx('result-pill', won ? 'result-pill--win' : 'result-pill--loss')}>{won ? 'WIN' : 'LOSS'}</span>;
}

function teamColor(team: TeamId): Color {
  return team === 1 ? 'red' : 'green';
}

export function ProfileModal({
  open,
  onClose,
  profile,
  onSave,
  onlineProfile,
  onlineLoading,
  onlineError,
  onRefresh,
  offlineStats,
  connected,
}: ProfileModalProps) {
  const [username, setUsername] = useState(profile.username);
  const [avatar, setAvatar] = useState(profile.avatar);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [tab, setTab] = useState<'online' | 'offline'>('online');

  useEffect(() => {
    if (open) {
      setUsername(profile.username);
      setAvatar(profile.avatar);
      setSaved(false);
      setFormError(null);
      onRefresh();
    }
  }, [open, profile.username, profile.avatar, onRefresh]);

  useEffect(() => {
    if (!open) return;
    if (tab === 'online' && !onlineLoading && onlineProfile && onlineProfile.history.length === 0) {
      if (offlineStats.history.length > 0) setTab('offline');
    }
  }, [open, tab, onlineLoading, onlineProfile, offlineStats.history.length]);

  const dirty = username !== profile.username || avatar !== profile.avatar;
  const cleanName = sanitizeUsername(username);
  const nameValid = cleanName.length >= 2;

  const handleSave = async () => {
    if (!nameValid) {
      setFormError('Choose a name with at least 2 characters.');
      return;
    }
    setSaving(true);
    setFormError(null);
    setSaved(false);
    try {
      await onSave({ username: cleanName, avatar });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    } catch {
      setFormError("Couldn't save your profile right now. Your changes are kept on this device.");
    } finally {
      setSaving(false);
    }
  };

  const online = onlineProfile?.stats;
  const winRate = online && online.games > 0 ? Math.round((online.wins / online.games) * 100) : 0;
  const offlineWinRate =
    offlineStats.games > 0 ? Math.round((offlineStats.wins / offlineStats.games) * 100) : 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Player Profile"
      subtitle="Your identity, records and recent matches."
      size="lg"
      icon={<Avatar avatar={profile.avatar} size={40} />}
    >
      <div className="profile-layout">
        <section className="profile-editor">
          <div className="profile-editor__top">
            <Avatar avatar={avatar} size={76} className="profile-editor__avatar" />
            <div className="profile-editor__fields">
              <label className="field-label" htmlFor="profile-username">
                Display name
              </label>
              <div className="input-with-icon">
                <Pencil size={16} />
                <input
                  id="profile-username"
                  className="text-input"
                  value={username}
                  maxLength={18}
                  onChange={(event) => {
                    setUsername(event.target.value);
                    setSaved(false);
                    setFormError(null);
                  }}
                  placeholder="Your player name"
                  autoComplete="nickname"
                />
              </div>
              <div className="profile-editor__meta">
                <span className={cx('mini-status', connected ? 'mini-status--on' : 'mini-status--off')}>
                  {connected ? 'Online profile synced' : 'Offline — saved on this device'}
                </span>
              </div>
            </div>
          </div>

          <div className="avatar-picker">
            <span className="field-label">Choose an avatar</span>
            <div className="avatar-grid" role="radiogroup" aria-label="Choose avatar">
              {AVATARS.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={avatar === item}
                  aria-label={`Avatar ${item}`}
                  className={cx('avatar-choice', avatar === item && 'is-selected')}
                  onClick={() => {
                    setAvatar(item);
                    setSaved(false);
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          {formError && <p className="form-error">{formError}</p>}
          <div className="profile-editor__actions">
            <button
              type="button"
              className={cx('btn', 'btn--primary', 'btn--sm', saved && 'btn--success')}
              onClick={handleSave}
              disabled={saving || !dirty}
            >
              {saving ? <Loader2 size={16} className="spin" /> : saved ? <Check size={16} /> : <Save size={16} />}
              {saved ? 'Saved!' : saving ? 'Saving…' : dirty ? 'Save changes' : 'Profile saved'}
            </button>
          </div>
        </section>

        <section className="profile-record">
          <div className="record-cards">
            <div className="record-card record-card--gold">
              <Trophy size={18} />
              <strong>{online?.wins ?? 0}</strong>
              <span>Online wins</span>
            </div>
            <div className="record-card record-card--red">
              <Swords size={18} />
              <strong>{online?.losses ?? 0}</strong>
              <span>Online losses</span>
            </div>
            <div className="record-card record-card--mint">
              <span className="record-card__ring">{winRate}%</span>
              <span>Online win rate</span>
            </div>
            <div className="record-card record-card--blue">
              <strong>
                {offlineStats.wins}-{offlineStats.losses}
              </strong>
              <span>Vs AI W-L</span>
              {offlineStats.games > 0 && <span className="record-card__sub">{offlineWinRate}% win rate</span>}
            </div>
          </div>

          <div className="history-head">
            <div className="segmented" role="tablist" aria-label="Match history">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'online'}
                className={tab === 'online' ? 'is-active' : ''}
                onClick={() => setTab('online')}
              >
                Online history
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'offline'}
                className={tab === 'offline' ? 'is-active' : ''}
                onClick={() => setTab('offline')}
              >
                Offline history
              </button>
            </div>
            {onlineProfile && (
              <span className="history-count">
                {online?.games ?? 0} online · {offlineStats.games} offline
              </span>
            )}
          </div>

          {tab === 'online' ? (
            onlineLoading && !onlineProfile ? (
              <div className="history-empty">
                <Loader2 size={20} className="spin" /> Loading your online record…
              </div>
            ) : onlineError && !onlineProfile ? (
              <div className="history-empty">
                <WifiOff size={20} />
                <span>{connected ? onlineError : 'You are offline. Online stats will appear when you reconnect.'}</span>
                <button type="button" className="btn btn--ghost btn--xs" onClick={onRefresh}>
                  Try again
                </button>
              </div>
            ) : onlineProfile && onlineProfile.history.length > 0 ? (
              <ul className="history-list">
                {onlineProfile.history.map((entry) => (
                  <OnlineHistoryRow key={entry.id} entry={entry} />
                ))}
              </ul>
            ) : (
              <div className="history-empty">
                <Trophy size={22} />
                <span>No online matches yet. Jump into a 2v2 match and make your mark!</span>
              </div>
            )
          ) : offlineStats.history.length > 0 ? (
            <ul className="history-list">
              {offlineStats.history.map((entry) => (
                <OfflineHistoryRow key={entry.id} entry={entry} />
              ))}
            </ul>
          ) : (
            <div className="history-empty">
              <Swords size={22} />
              <span>No offline results yet. Play Vs Computer to start your record.</span>
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}

function OnlineHistoryRow({ entry }: { entry: MatchHistoryEntry }) {
  const you = entry.players.find((p) => p.isYou);
  return (
    <li className="history-row">
      <div className={cx('history-row__badge', entry.won ? 'is-win' : 'is-loss')}>
        {entry.won ? <Trophy size={17} /> : <Swords size={17} />}
      </div>
      <div className="history-row__main">
        <div className="history-row__title">
          <strong>
            {MODE_LABEL[entry.mode]}
            {entry.ruleMode === 'arrow' ? ' · Arrow' : ''}
          </strong>
          <ResultPill won={entry.won} />
          <span className="history-row__mode">Room {entry.roomCode}</span>
        </div>
        <div className="history-row__score">
          <span className="dot dot--red" />
          <span className="dot dot--yellow" />
          <span>
            Red + Yellow <strong>{entry.teamScores.team1}</strong>
          </span>
          <span className="history-row__dash">–</span>
          <span>
            <strong>{entry.teamScores.team2}</strong> Green + Blue
          </span>
          <span className="dot dot--green" />
          <span className="dot dot--blue" />
          {you && (
            <span className="history-row__you">
              · you were {COLOR_LABEL[you.color]} ({you.tokensHome}/4 home)
            </span>
          )}
        </div>
      </div>
      <div className="history-row__meta">
        <span>{timeAgo(entry.playedAt)}</span>
        <span>
          <Clock3 size={12} /> {formatDuration(entry.durationSeconds)}
        </span>
      </div>
    </li>
  );
}

function OfflineHistoryRow({ entry }: { entry: OfflineHistoryEntry }) {
  const baseLabel =
    entry.mode === 'local'
      ? 'Pass & Play'
      : entry.mode === 'practice'
        ? 'Practice'
        : `Vs Computer${entry.difficulty ? ` · ${DIFFICULTY_LABEL[entry.difficulty]}` : ''}`;
  const modeLabel = entry.ruleMode === 'arrow' ? `${baseLabel} · Arrow` : baseLabel;
  const won = Boolean(entry.won);
  return (
    <li className="history-row">
      <div className={cx('history-row__badge', won ? 'is-win' : 'is-loss')}>
        {won ? <Trophy size={17} /> : <Swords size={17} />}
      </div>
      <div className="history-row__main">
        <div className="history-row__title">
          <strong>{modeLabel}</strong>
          {entry.mode !== 'local' && <ResultPill won={won} />}
        </div>
        <div className="history-row__score">
          <span className="dot dot--red" />
          <span className="dot dot--yellow" />
          <span>
            Red + Yellow <strong>{entry.teamScores.team1}</strong>
          </span>
          <span className="history-row__dash">–</span>
          <span>
            <strong>{entry.teamScores.team2}</strong> Green + Blue
          </span>
          <span className="dot dot--green" />
          <span className="dot dot--blue" />
          {entry.humanColor && entry.mode !== 'local' && (
            <span className="history-row__you">· you were {COLOR_LABEL[entry.humanColor]}</span>
          )}
        </div>
      </div>
      <div className="history-row__meta">
        <span>{formatDate(entry.playedAt)}</span>
        <span>
          <Clock3 size={12} /> {formatDuration(entry.durationSeconds)}
        </span>
      </div>
    </li>
  );
}
