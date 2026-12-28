import { useEffect, useState } from 'react';
import { COLORS, type Color } from '@ludo/shared';
import { Loader2, Search, Sparkles, UsersRound, X } from 'lucide-react';
import { COLOR_LABEL, cx } from '../lib/format';
import type { LocalProfile } from '../lib/storage';
import { Avatar } from './Avatar';
import { Logo } from './Logo';

interface QueueScreenProps {
  profile: LocalProfile;
  count: number;
  needed: number;
  connected: boolean;
  onCancel: () => void;
}

const SEAT_COLORS: Color[] = ['red', 'green', 'yellow', 'blue'];

const TIPS: Array<{ icon: typeof Sparkles; text: string }> = [
  { icon: UsersRound, text: 'Red + Yellow are partners, and Green + Blue are partners. Teammates sit opposite each other.' },
  { icon: Sparkles, text: 'A 6 releases a token from base and gives you another roll — but three sixes in a row forfeit your turn.' },
  { icon: UsersRound, text: 'Sending an opponent back to base earns you a bonus roll. Protect your partner by blocking the squares behind them.' },
  { icon: Sparkles, text: 'Your whole team wins together: all 8 tokens from both teammates must reach the center.' },
  { icon: UsersRound, text: 'Star squares and colored start squares are safe — park there when an opponent is chasing you.' },
];

export function QueueScreen({ profile, count, needed, connected, onCancel }: QueueScreenProps) {
  const [seconds, setSeconds] = useState(0);
  const [tipIndex, setTipIndex] = useState(0);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setTipIndex((i) => (i + 1) % TIPS.length), 4800);
    return () => window.clearInterval(id);
  }, []);

  const filled = Math.max(1, Math.min(needed, count));
  const remaining = Math.max(0, needed - filled);
  const progress = Math.min(1, filled / needed);
  const TipIcon = TIPS[tipIndex].icon;

  const handleCancel = () => {
    if (cancelling) return;
    setCancelling(true);
    onCancel();
  };

  return (
    <div className="queue-page">
      <div className="home-bg" aria-hidden="true">
        <span className="orb orb--red" />
        <span className="orb orb--green" />
        <span className="orb orb--yellow" />
        <span className="orb orb--blue" />
        <span className="grid-glow" />
      </div>

      <header className="subpage-nav">
        <Logo size={38} />
        <span className={cx('server-pill', connected ? 'server-pill--online' : 'server-pill--connecting')}>
          <span className="pulse-dot" />
          {connected ? 'Live matchmaking' : 'Reconnecting…'}
        </span>
      </header>

      <main className="queue-main">
        <section className="queue-card">
          <div className="queue-radar" aria-hidden="true">
            <span className="queue-radar__ring queue-radar__ring--1" />
            <span className="queue-radar__ring queue-radar__ring--2" />
            <span className="queue-radar__ring queue-radar__ring--3" />
            <span className="queue-radar__sweep" />
            <div className="queue-radar__center" aria-hidden="true">
              <strong>
                {filled}/{needed}
              </strong>
              <span>seated</span>
            </div>
            <div className="queue-radar__seat queue-radar__seat--1">
              <Avatar avatar={profile.avatar} color="red" size={58} />
            </div>
            <div className={cx('queue-radar__seat queue-radar__seat--2', filled >= 2 && 'is-filled')}>
              {filled >= 2 ? <span className="queue-radar__ghost">🎲</span> : <Search size={22} />}
            </div>
            <div className={cx('queue-radar__seat queue-radar__seat--3', filled >= 3 && 'is-filled')}>
              {filled >= 3 ? <span className="queue-radar__ghost">🎲</span> : <Search size={22} />}
            </div>
            <div className={cx('queue-radar__seat queue-radar__seat--4', filled >= 4 && 'is-filled')}>
              {filled >= 4 ? <span className="queue-radar__ghost">🎲</span> : <Search size={22} />}
            </div>
          </div>

          <div className="queue-copy">
            <span className="eyebrow">
              <span className="pulse-dot" /> SEARCHING FOR PLAYERS
            </span>
            <h1>
              Finding your <span className="grad-text">2v2 match</span>
            </h1>
            <p>
              {remaining > 0
                ? `Waiting for ${remaining} more player${remaining === 1 ? '' : 's'} to join the queue. You'll be seated automatically.`
                : 'All four seats are filled — seating players now!'}
            </p>

            <div className="queue-progress">
              <div className="queue-progress__head">
                <span>
                  <Loader2 size={15} className="spin" /> {filled} of {needed} players found
                </span>
                <span className="queue-progress__time">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
              </div>
              <div className="queue-progress__bar" role="progressbar" aria-valuemin={0} aria-valuemax={needed} aria-valuenow={filled}>
                <i style={{ width: `${progress * 100}%` }} />
              </div>
              <div className="queue-progress__seats">
                {SEAT_COLORS.map((color, index) => {
                  const isYou = index === 0;
                  const isFilled = index < filled;
                  return (
                    <div
                      key={color}
                      className={cx(
                        'queue-seat',
                        `queue-seat--${color}`,
                        isFilled && 'is-filled',
                        index === 2 && 'queue-seat--mate',
                      )}
                    >
                      <span className="queue-seat__dot" />
                      <div className="queue-seat__text">
                        <strong>{isYou ? `${profile.username} (you)` : isFilled ? 'Player found' : 'Searching…'}</strong>
                        <span>{COLOR_LABEL[color]}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="queue-tip" key={tipIndex}>
              <TipIcon size={17} />
              <p>{TIPS[tipIndex].text}</p>
            </div>

            <div className="queue-actions">
              <button type="button" className="btn btn--ghost btn--lg" onClick={handleCancel} disabled={cancelling}>
                {cancelling ? <Loader2 size={18} className="spin" /> : <X size={18} />}
                Cancel search
              </button>
              <span className="queue-actions__note">Keep this tab open. Teammates and opponents are assigned automatically.</span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
