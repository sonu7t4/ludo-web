import type { ProfileResponse } from '@ludo/shared';
import {
  ArrowRight,
  Bot,
  BookOpen,
  Globe2,
  GraduationCap,
  RotateCcw,
  Settings,
  Sparkles,
  Trophy,
  UsersRound,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { LocalProfile, OfflineStats } from '../lib/storage';
import { cx } from '../lib/format';
import { Avatar } from './Avatar';
import { Logo } from './Logo';

interface HomeScreenProps {
  profile: LocalProfile;
  connection: 'connecting' | 'online' | 'offline';
  queueCount: number;
  onlineProfile: ProfileResponse | null;
  offlineStats: OfflineStats;
  rejoinCode: string | null;
  onPlayOnline: () => void;
  onPlayFriends: () => void;
  onPlayOffline: () => void;
  onPractice: () => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onOpenRules: () => void;
  onRejoin: () => void;
}

const QUADRANTS = [
  { color: 'green', label: 'Green' },
  { color: 'yellow', label: 'Yellow' },
  { color: 'red', label: 'Red' },
  { color: 'blue', label: 'Blue' },
] as const;

export function HomeScreen({
  profile,
  connection,
  queueCount,
  onlineProfile,
  offlineStats,
  rejoinCode,
  onPlayOnline,
  onPlayFriends,
  onPlayOffline,
  onPractice,
  onOpenProfile,
  onOpenSettings,
  onOpenRules,
  onRejoin,
}: HomeScreenProps) {
  const onlineWins = onlineProfile?.stats.wins ?? 0;
  const onlineGames = onlineProfile?.stats.games ?? 0;
  const winRate = onlineGames > 0 ? Math.round((onlineWins / onlineGames) * 100) : 0;
  const searching = queueCount > 0;

  return (
    <div className="home-page">
      <div className="home-bg" aria-hidden="true">
        <span className="orb orb--red" />
        <span className="orb orb--green" />
        <span className="orb orb--yellow" />
        <span className="orb orb--blue" />
        <span className="grid-glow" />
      </div>

      <header className="home-nav">
        <Logo size={46} />
        <div className="home-nav__right">
          <span
            className={cx(
              'server-pill',
              connection === 'online' && 'server-pill--online',
              connection === 'connecting' && 'server-pill--connecting',
              connection === 'offline' && 'server-pill--offline',
            )}
            title={
              connection === 'online'
                ? 'Connected to the Ludo Nova game server'
                : connection === 'connecting'
                  ? 'Connecting to the game server…'
                  : 'Game server unavailable — offline modes still work'
            }
          >
            {connection === 'online' ? <Wifi size={14} /> : <WifiOff size={14} />}
            <span>
              {connection === 'online' ? 'Online' : connection === 'connecting' ? 'Connecting…' : 'Offline ready'}
            </span>
          </span>
          <button type="button" className="icon-btn icon-btn--glass home-rules-btn" onClick={onOpenRules} aria-label="How to play" title="How to play">
            <BookOpen size={19} />
            <span className="home-rules-btn__label">How to play</span>
          </button>
          <button type="button" className="icon-btn icon-btn--glass" onClick={onOpenSettings} aria-label="Settings" title="Settings">
            <Settings size={19} />
          </button>
          <button type="button" className="profile-chip" onClick={onOpenProfile} aria-label="Open player profile">
            <Avatar avatar={profile.avatar} size={36} />
            <span className="profile-chip__text">
              <span className="profile-chip__name">{profile.username}</span>
              <span className="profile-chip__sub">
                <Trophy size={11} /> {onlineWins} online wins
              </span>
            </span>
          </button>
        </div>
      </header>

      <main className="home-main">
        <section className="home-hero">
          <div className="hero-copy">
            <span className="eyebrow">
              <Sparkles size={14} /> 2v2 TEAM LUDO · REIMAGINED
            </span>
            <h1>
              Teammates. Rivals.
              <br />
              <span className="grad-text">One board.</span>
            </h1>
            <p className="hero-lede">
              Team up with a partner across the board, outsmart the opposition and race all eight tokens home.
              Play live with friends far away or pass the device around the couch.
            </p>

            <div className="hero-stats">
              <div className="hero-stat">
                <span className="hero-stat__value hero-stat__value--gold">{onlineWins}</span>
                <span className="hero-stat__label">Online wins</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat__value hero-stat__value--mint">{winRate}%</span>
                <span className="hero-stat__label">Win rate</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat__value hero-stat__value--violet">
                  {offlineStats.wins}-{offlineStats.losses}
                </span>
                <span className="hero-stat__label">Offline W-L</span>
              </div>
            </div>

            {rejoinCode && (
              <button type="button" className="rejoin-banner" onClick={onRejoin}>
                <span className="rejoin-banner__icon">
                  <RotateCcw size={17} />
                </span>
                <span>
                  <strong>Rejoin your match</strong>
                  <small>Room {rejoinCode} is still waiting for you.</small>
                </span>
                <ArrowRight size={18} />
              </button>
            )}
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="hero-boardshadow" />
            <div className="hero-board">
              {QUADRANTS.map((quad) => (
                <div key={quad.color} className={`hero-quad hero-quad--${quad.color}`}>
                  <div className="hero-quad__inner">
                    <span className="hero-token" />
                    <span className="hero-token hero-token--sm" />
                  </div>
                </div>
              ))}
              <div className="hero-center">
                <span className="hero-center__star">★</span>
              </div>
            </div>
            <div className="hero-dice">
              <div className="hero-dice__face">
                <span className="pip" />
                <span className="pip" />
                <span className="pip" />
                <span className="pip" />
                <span className="pip" />
              </div>
            </div>
            <div className="hero-float hero-float--team">
              <span className="hero-float__dot hero-float__dot--red-yellow" />
              <span>
                <strong>Red + Yellow</strong>
                <small>6 of 8 tokens home</small>
              </span>
            </div>
            <div className="hero-float hero-float--turn">
              <span className="pulse-dot" />
              <span>Yellow&apos;s turn · Roll 6</span>
            </div>
            <span className="hero-spark hero-spark--1">✦</span>
            <span className="hero-spark hero-spark--2">✦</span>
            <span className="hero-spark hero-spark--3">✦</span>
          </div>
        </section>

        <section className="mode-panel" aria-label="Game modes">
          <div className="mode-panel__head">
            <span>Pick your table</span>
            <span className="mode-panel__line" />
          </div>
          <div className="mode-grid">
            <button type="button" className="mode-card mode-card--online" onClick={onPlayOnline}>
              <span className="mode-card__glow" />
              <div className="mode-card__top">
                <span className="mode-icon mode-icon--online">
                  <Globe2 size={25} />
                </span>
                <span className="mode-badge mode-badge--live">
                  <span className="pulse-dot" /> Live · 2v2
                </span>
              </div>
              <div className="mode-card__body">
                <h3>Play Online</h3>
                <p>Get matched with real players for a synchronized 2v2 showdown.</p>
              </div>
              <div className="mode-card__foot">
                <span>{searching ? `${queueCount} player${queueCount === 1 ? '' : 's'} searching now` : '4 real players · Matchmaking'}</span>
                <span className="mode-arrow">
                  <ArrowRight size={18} />
                </span>
              </div>
            </button>

            <button type="button" className="mode-card mode-card--friends" onClick={onPlayFriends}>
              <span className="mode-card__glow" />
              <div className="mode-card__top">
                <span className="mode-icon mode-icon--friends">
                  <UsersRound size={25} />
                </span>
                <span className="mode-badge mode-badge--friends">Private room</span>
              </div>
              <div className="mode-card__body">
                <h3>Play With Friends</h3>
                <p>Create a room, share one code or link, and fill all four seats.</p>
              </div>
              <div className="mode-card__foot">
                <span>Invite up to 3 friends · Room code</span>
                <span className="mode-arrow">
                  <ArrowRight size={18} />
                </span>
              </div>
            </button>

            <button type="button" className="mode-card mode-card--offline" onClick={onPlayOffline}>
              <span className="mode-card__glow" />
              <div className="mode-card__top">
                <span className="mode-icon mode-icon--offline">
                  <Bot size={25} />
                </span>
                <span className="mode-badge mode-badge--offline">No internet needed</span>
              </div>
              <div className="mode-card__body">
                <h3>Play Offline</h3>
                <p>Battle three computer opponents or share one device with friends.</p>
              </div>
              <div className="mode-card__foot">
                <span>Vs Computer · Pass &amp; Play</span>
                <span className="mode-arrow">
                  <ArrowRight size={18} />
                </span>
              </div>
            </button>

            <button type="button" className="mode-card mode-card--practice" onClick={onPractice}>
              <span className="mode-card__glow" />
              <div className="mode-card__top">
                <span className="mode-icon mode-icon--practice">
                  <GraduationCap size={25} />
                </span>
                <span className="mode-badge mode-badge--practice">Coach tips</span>
              </div>
              <div className="mode-card__body">
                <h3>Practice Mode</h3>
                <p>Learn 2v2 Ludo against relaxed bots with live hints and instant restarts.</p>
              </div>
              <div className="mode-card__foot">
                <span>Guided play · Any difficulty</span>
                <span className="mode-arrow">
                  <ArrowRight size={18} />
                </span>
              </div>
            </button>
          </div>
        </section>
      </main>

      <footer className="home-footer">
        <span>
          <span className="home-footer__dot" /> Installable PWA · All offline modes work without internet
        </span>
        <span className="home-footer__sep">·</span>
        <span>Original game · Ludo Nova v1.0</span>
      </footer>
    </div>
  );
}
