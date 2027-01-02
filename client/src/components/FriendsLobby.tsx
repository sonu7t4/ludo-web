import { useEffect, useMemo, useState } from 'react';
import {
  COLORS,
  DEFAULT_RULES,
  RULE_MODE_LABEL,
  type Color,
  type RoomSnapshot,
  type RuleMode,
  type RuleSet,
  type SeatView,
} from '@ludo/shared';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Crown,
  Dices,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Play,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserPlus,
  UsersRound,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { COLOR_HEX, COLOR_LABEL, cx, teammateColor } from '../lib/format';
import { rulesToSummary, type LocalProfile } from '../lib/storage';
import { Avatar } from './Avatar';
import { Logo } from './Logo';
import { Switch } from './Switch';

interface FriendsLobbyProps {
  profile: LocalProfile;
  room: RoomSnapshot | null;
  connected: boolean;
  /** Prefill / auto-join target from an invite link. */
  initialCode: string;
  joiningCode: string | null;
  onCreate: (rules: RuleSet, ruleMode: RuleMode) => Promise<string | null>;
  onJoin: (code: string) => Promise<string | null>;
  onStart: () => Promise<string | null>;
  onLeave: () => Promise<void>;
  onBack: () => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

const SEAT_COLORS: Color[] = ['red', 'green', 'yellow', 'blue'];

const COLOR_BLURB: Record<Color, string> = {
  red: 'Red',
  green: 'Green',
  yellow: 'Yellow',
  blue: 'Blue',
};

function roomInviteLink(code: string): string {
  return `${window.location.origin}${window.location.pathname}?room=${code}`;
}

export function FriendsLobby({
  profile,
  room,
  connected,
  initialCode,
  joiningCode,
  onCreate,
  onJoin,
  onStart,
  onLeave,
  onBack,
  onToast,
}: FriendsLobbyProps) {
  const [rules, setRules] = useState<RuleSet>({ ...DEFAULT_RULES });
  const [ruleMode, setRuleMode] = useState<RuleMode>('classic');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [code, setCode] = useState(initialCode);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    if (initialCode) setCode(initialCode);
  }, [initialCode]);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(id);
  }, [copied]);

  const customCount = useMemo(
    () => (Object.keys(DEFAULT_RULES) as Array<keyof RuleSet>).filter((key) => rules[key] !== DEFAULT_RULES[key]).length,
    [rules],
  );

  const patchRule = <K extends keyof RuleSet>(key: K, value: RuleSet[K]) => {
    setRules((prev) => ({ ...prev, [key]: value }));
  };

  const copyText = async (text: string, which: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      onToast(which === 'code' ? `Room code ${text} copied.` : 'Invite link copied — send it to your friends!', 'success');
    } catch {
      onToast(which === 'code' ? `Room code: ${text}` : `Invite link: ${text}`, 'info');
    }
  };

  const shareInvite = async () => {
    if (!room) return;
    const url = roomInviteLink(room.code);
    const shareData = {
      title: 'Join my Ludo Nova room',
      text: `Join my 2v2 Team Ludo room! Code: ${room.code}`,
      url,
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else {
        await copyText(url, 'link');
      }
    } catch {
      /* user dismissed share sheet */
    }
  };

  /* ------------------------------------------------------------ */
  /* Invite auto-join in progress                                   */
  /* ------------------------------------------------------------ */
  if (!room && joiningCode) {
    return (
      <div className="subpage lobby-page">
        <div className="home-bg" aria-hidden="true">
          <span className="orb orb--red" />
          <span className="orb orb--blue" />
          <span className="orb orb--yellow" />
        </div>
        <header className="subpage-nav">
          <div className="subpage-nav__left">
            <button type="button" className="icon-btn icon-btn--glass" onClick={onBack} aria-label="Cancel joining">
              <ArrowLeft size={20} />
            </button>
            <Logo size={38} />
          </div>
        </header>
        <main className="lobby-joining">
          <div className="lobby-joining__card">
            <span className="lobby-joining__pulse">
              <Loader2 size={30} className="spin" />
            </span>
            <span className="eyebrow">
              <Link2 size={14} /> INVITE LINK
            </span>
            <h1>{connected ? 'Joining the room…' : 'Connecting to the game server…'}</h1>
            <div className="lobby-joining__code">{joiningCode}</div>
            <p>
              {connected
                ? 'Taking your seat at the table. You will enter the waiting room in a moment.'
                : 'You followed an invite link. As soon as the server is reachable, you will be seated automatically.'}
            </p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
              Cancel and go home
            </button>
          </div>
        </main>
      </div>
    );
  }

  /* ------------------------------------------------------------ */
  /* Waiting room                                                   */
  /* ------------------------------------------------------------ */
  if (room) {
    const isHost = room.hostId === profile.id;
    const seats = room.seats;
    const seatedCount = seats.filter(Boolean).length;
    const isFull = seatedCount >= 4;
    const hostSeat = seats.find((s) => s && s.profileId === room.hostId) ?? null;
    const connectedCount = seats.filter((s) => s && s.connected).length;

    const handleStart = async () => {
      if (!isHost || !isFull || starting) return;
      setStarting(true);
      setStartError(null);
      const error = await onStart();
      if (error) {
        setStartError(error);
        setStarting(false);
      }
    };

    const handleLeave = async () => {
      if (leaving) return;
      setLeaving(true);
      await onLeave();
    };

    return (
      <div className="subpage lobby-page">
        <div className="home-bg" aria-hidden="true">
          <span className="orb orb--red" />
          <span className="orb orb--green" />
          <span className="orb orb--yellow" />
          <span className="orb orb--blue" />
          <span className="grid-glow" />
        </div>

        <header className="subpage-nav">
          <div className="subpage-nav__left">
            <button type="button" className="icon-btn icon-btn--glass" onClick={handleLeave} disabled={leaving} aria-label="Leave room">
              <ArrowLeft size={20} />
            </button>
            <Logo size={38} />
          </div>
          <div className="subpage-nav__right">
            <span className={cx('server-pill', connected ? 'server-pill--online' : 'server-pill--offline')}>
              {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
              <span>{connected ? 'Private room' : 'Reconnecting…'}</span>
            </span>
          </div>
        </header>

        <main className="lobby-main">
          <div className="lobby-head">
            <span className="eyebrow">
              <UsersRound size={14} /> PLAY WITH FRIENDS · WAITING ROOM
            </span>
            <h1>Gather your squad</h1>
            <p>
              Share the code or invite link. The match starts once all four seats are filled and the host hits start.
            </p>
          </div>

          <div className="lobby-layout">
            <section className="lobby-panel">
              <div className="lobby-code-card">
                <div className="lobby-code-card__label">
                  <KeyRound size={15} /> Room code
                </div>
                <div className="lobby-code-card__row">
                  <strong className="lobby-code" data-testid="room-code">
                    {room.code.split('').map((char, i) => (
                      <span key={i}>{char}</span>
                    ))}
                  </strong>
                  <div className="lobby-code-card__actions">
                    <button
                      type="button"
                      className={cx('btn btn--primary btn--sm', copied === 'code' && 'btn--success')}
                      onClick={() => copyText(room.code, 'code')}
                    >
                      {copied === 'code' ? <Check size={15} /> : <Copy size={15} />}
                      {copied === 'code' ? 'Copied' : 'Copy code'}
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={shareInvite}>
                      <Link2 size={15} /> Share invite
                    </button>
                  </div>
                </div>
                <div className="lobby-invite-link">
                  <Link2 size={14} />
                  <span title={roomInviteLink(room.code)}>{roomInviteLink(room.code)}</span>
                  <button
                    type="button"
                    className="lobby-invite-link__copy"
                    onClick={() => copyText(roomInviteLink(room.code), 'link')}
                    aria-label="Copy invite link"
                  >
                    {copied === 'link' ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
              </div>

              <div className="lobby-seats-head">
                <span className="setup-label">Players at the table</span>
                <span className={cx('seat-count-pill', isFull && 'is-full')}>{seatedCount}/4 seated</span>
              </div>

              <div className="lobby-seats">
                {SEAT_COLORS.map((color, index) => {
                  const seat = seats[index] as SeatView | null | undefined;
                  return (
                    <article
                      key={color}
                      className={cx(
                        'seat-card',
                        `seat-card--${color}`,
                        seat && 'is-filled',
                        seat?.profileId === profile.id && 'is-you',
                        !seat && 'is-empty',
                      )}
                      data-testid={`seat-${color}`}
                    >
                      <div className="seat-card__seat">
                        <span className="seat-card__num">{index + 1}</span>
                        <span className="seat-card__color-name">{COLOR_BLURB[color]}</span>
                        <span className="seat-card__team">with {COLOR_LABEL[teammateColor(color)]}</span>
                      </div>
                      {seat ? (
                        <div className="seat-card__player">
                          <div className="seat-card__avatar-wrap">
                            <Avatar avatar={seat.avatar} color={color} size={58} />
                            {seat.isHost && (
                              <span className="seat-card__host" title="Room host">
                                <Crown size={13} />
                              </span>
                            )}
                          </div>
                          <div className="seat-card__identity">
                            <strong>
                              {seat.name}
                              {seat.profileId === profile.id && <em className="you-tag">YOU</em>}
                            </strong>
                            <div className="seat-card__tags">
                              {seat.isHost && <span className="mini-tag mini-tag--gold">Host</span>}
                              {seat.aiControlled && seat.connected ? (
                                <span className="mini-tag mini-tag--amber">AI assist</span>
                              ) : seat.connected ? (
                                <span className="mini-tag mini-tag--mint">
                                  <span className="pulse-dot" /> Ready
                                </span>
                              ) : (
                                <span className="mini-tag mini-tag--muted">Reconnecting…</span>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="seat-card__open">
                          <span className="seat-card__open-icon">
                            <UserPlus size={22} />
                          </span>
                          <div>
                            <strong>Open seat</strong>
                            <span>Waiting for a friend to join…</span>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="lobby-actions">
                {isHost ? (
                  <>
                    <button
                      type="button"
                      className="btn btn--primary btn--lg lobby-start"
                      onClick={handleStart}
                      disabled={!isFull || starting || !connected}
                      data-testid="start-match"
                    >
                      {starting ? <Loader2 size={19} className="spin" /> : <Play size={19} fill="currentColor" />}
                      {starting ? 'Starting…' : !isFull ? `Waiting for ${4 - seatedCount} more player${4 - seatedCount === 1 ? '' : 's'}…` : 'Start match'}
                    </button>
                    <p className="lobby-actions__hint">
                      {isFull
                        ? connected
                          ? 'All four seats are filled. You are the host — start when everyone is ready!'
                          : 'Reconnecting to the server…'
                        : 'Seats are assigned automatically. Each new player takes the next open color.'}
                    </p>
                  </>
                ) : (
                  <div className="lobby-waiting-host">
                    {isFull && connected ? (
                      <>
                        <Loader2 size={19} className="spin" />
                        <div>
                          <strong>Waiting for {hostSeat?.name ?? 'the host'} to start…</strong>
                          <span>The match begins the moment the host hits start.</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <Clock3 size={19} />
                        <div>
                          <strong>{hostSeat?.name ?? 'The host'} is waiting for {Math.max(0, 4 - seatedCount)} more player{4 - seatedCount === 1 ? '' : 's'}…</strong>
                          <span>Invite a friend with the room code above.</span>
                        </div>
                      </>
                    )}
                  </div>
                )}
                {startError && <p className="form-error">{startError}</p>}
                <button type="button" className="btn btn--ghost btn--sm lobby-leave" onClick={handleLeave} disabled={leaving}>
                  {leaving ? <Loader2 size={16} className="spin" /> : <LogOut size={16} />}
                  Leave room
                </button>
              </div>
            </section>

            <aside className="lobby-side">
              <div className="side-card">
                <div className="side-card__head">
                  <span>
                    <ShieldCheck size={15} /> Teams &amp; victory
                  </span>
                </div>
                <div className="lobby-teams">
                  {([1, 2] as const).map((pair) => {
                    const indices = pair === 1 ? [0, 2] : [1, 3];
                    const pairColors = indices.map((idx) => SEAT_COLORS[idx]);
                    return (
                      <div key={pair} className={`lobby-team lobby-team--pair${pair}`}>
                        <div className="lobby-team__title">
                          {pairColors.map((color) => (
                            <span key={color} className="dot" style={{ background: COLOR_HEX[color] }} />
                          ))}
                          {COLOR_LABEL[pairColors[0]]} + {COLOR_LABEL[pairColors[1]]}
                        </div>
                        {indices.map((idx) => {
                          const seat = seats[idx];
                          return (
                            <div key={idx} className="lobby-team__row">
                              <span className={`dot dot--${SEAT_COLORS[idx]}`} />
                              <span className="lobby-team__slot">{seat ? seat.name : 'Open seat'}</span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
                <p className="side-card__note">
                  Teammates sit opposite each other. The first team to bring all 8 of its tokens home wins.
                </p>
              </div>

              <div className="side-card">
                <div className="side-card__head">
                  <span>
                    <SlidersHorizontal size={15} /> House rules
                  </span>
                  <small>{room.rules.maxConsecutiveSixes > 0 ? `${room.rules.maxConsecutiveSixes} sixes limit` : 'No sixes limit'}</small>
                </div>
                <ul className="lobby-rules">
                  <li>
                    <Check size={13} /> {RULE_MODE_LABEL[room.ruleMode ?? 'classic']} mode
                  </li>
                  {rulesToSummary(room.rules).map((line) => (
                    <li key={line}>
                      <Check size={13} /> {line}
                    </li>
                  ))}
                  <li>
                    <Check size={13} /> Turn timer: {room.turnSeconds}s per turn
                  </li>
                </ul>
              </div>

              <div className="side-card side-card--muted">
                <div className="side-card__head">
                  <span>
                    <Sparkles size={15} /> Room status
                  </span>
                </div>
                <div className="lobby-status">
                  <span>
                    <Wifi size={14} /> {connectedCount} of {seatedCount} players online
                  </span>
                  <span>Mode · Private room · {RULE_MODE_LABEL[room.ruleMode ?? 'classic']}</span>
                  <span>Max players · 4</span>
                </div>
              </div>
            </aside>
          </div>
        </main>
      </div>
    );
  }

  /* ------------------------------------------------------------ */
  /* Entry: create or join a private room                           */
  /* ------------------------------------------------------------ */
  const normalized = code.trim().toUpperCase();
  const canJoin = normalized.length === 6 && !joining && connected;

  const handleCreate = async () => {
    if (creating) return;
    setCreating(true);
    const error = await onCreate(rules, ruleMode);
    if (error) {
      setCreating(false);
      onToast(error, 'error');
    }
  };

  const handleJoin = async () => {
    if (!canJoin) {
      if (!connected) setJoinError('You are offline. Reconnect to join a private room.');
      else if (normalized.length !== 6) setJoinError('Room codes are 6 characters long.');
      return;
    }
    setJoining(true);
    setJoinError(null);
    const error = await onJoin(normalized);
    if (error) {
      setJoinError(error);
      setJoining(false);
    }
  };

  return (
    <div className="subpage lobby-page">
      <div className="home-bg" aria-hidden="true">
        <span className="orb orb--red" />
        <span className="orb orb--green" />
        <span className="orb orb--yellow" />
        <span className="orb orb--blue" />
        <span className="grid-glow" />
      </div>

      <header className="subpage-nav">
        <div className="subpage-nav__left">
          <button type="button" className="icon-btn icon-btn--glass" onClick={onBack} aria-label="Back to home">
            <ArrowLeft size={20} />
          </button>
          <Logo size={38} onClick={onBack} />
        </div>
        <div className="subpage-nav__right">
          <span className={cx('server-pill', connected ? 'server-pill--online' : 'server-pill--offline')}>
            {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
            <span>{connected ? 'Ready to host' : 'Offline'}</span>
          </span>
        </div>
      </header>

      <main className="friends-main">
        <div className="friends-head">
          <span className="eyebrow">
            <UsersRound size={14} /> PLAY WITH FRIENDS
          </span>
          <h1>Private rooms, real rivals</h1>
          <p>Create a room and invite up to three friends, or enter a room code someone shared with you.</p>
        </div>

        <div className="friends-grid">
          <section className="friends-card friends-card--create">
            <div className="friends-card__glow" />
            <div className="friends-card__top">
              <span className="mode-icon mode-icon--online">
                <Plus size={24} />
              </span>
              <div>
                <h2>Create a room</h2>
                <p>You become the host. A unique 6-character code and invite link are generated instantly.</p>
              </div>
            </div>

            <ul className="friends-perks">
              <li>
                <Check size={15} /> 4 seats — you + up to 3 friends
              </li>
              <li>
                <Check size={15} /> Automatic teams: Red + Yellow vs Green + Blue
              </li>
              <li>
                <Check size={15} /> You choose Classic or Arrow rules and start the match
              </li>
            </ul>

            <div className="setup-section lobby-rule-mode">
              <span className="setup-label">Rules mode</span>
              <div className="rule-mode-row rule-mode-row--compact" role="radiogroup" aria-label="Rules mode">
                {(
                  [
                    { id: 'classic', title: 'Classic', desc: 'Standard Ludo, no shortcuts', Icon: Dices },
                    { id: 'arrow', title: 'Arrow', desc: 'Curved arrows jump into your home lane', Icon: ArrowUpRight },
                  ] as const
                ).map(({ id, title, desc, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={ruleMode === id}
                    className={cx('rule-mode-card', `rule-mode-card--${id}`, ruleMode === id && 'is-active')}
                    onClick={() => setRuleMode(id)}
                    data-testid={`lobby-rule-mode-${id}`}
                  >
                    <span className="rule-mode-card__icon">
                      <Icon size={19} />
                    </span>
                    <span className="rule-mode-card__text">
                      <strong>{title}</strong>
                      <small>{desc}</small>
                    </span>
                    {ruleMode === id && (
                      <span className="rule-mode-card__check">
                        <Check size={13} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className={cx('rules-accordion', rulesOpen && 'is-open')}>
              <button
                type="button"
                className="rules-accordion__toggle"
                onClick={() => setRulesOpen((v) => !v)}
                aria-expanded={rulesOpen}
              >
                <span className="rules-accordion__title">
                  <SlidersHorizontal size={17} />
                  <span>
                    <strong>House rules</strong>
                    <small>{customCount === 0 ? 'Classic Ludo Nova rules' : `${customCount} custom rule${customCount > 1 ? 's' : ''} active`}</small>
                  </span>
                </span>
                <ChevronDown size={18} className="rules-accordion__chevron" />
              </button>
              {rulesOpen && (
                <div className="rules-accordion__body">
                  <div className="rule-toggle">
                    <div className="rule-toggle__text">
                      <strong>A 6 releases a token</strong>
                      <span>Turned off: any roll can bring a token out of base.</span>
                    </div>
                    <Switch checked={rules.sixToEnter} onChange={(v) => patchRule('sixToEnter', v)} label="A 6 releases a token" tone="mint" />
                  </div>
                  <div className="rule-toggle">
                    <div className="rule-toggle__text">
                      <strong>A 6 grants another roll</strong>
                      <span>Rolling a 6 keeps the dice with the same player.</span>
                    </div>
                    <Switch checked={rules.sixGrantsExtraTurn} onChange={(v) => patchRule('sixGrantsExtraTurn', v)} label="A 6 grants another roll" tone="mint" />
                  </div>
                  <div className="rule-toggle">
                    <div className="rule-toggle__text">
                      <strong>Three sixes forfeit the turn</strong>
                      <span>Turned off: unlimited consecutive sixes are allowed.</span>
                    </div>
                    <Switch
                      checked={rules.maxConsecutiveSixes === 3}
                      onChange={(v) => patchRule('maxConsecutiveSixes', v ? 3 : 0)}
                      label="Three sixes forfeit the turn"
                      tone="mint"
                    />
                  </div>
                  <div className="rule-toggle">
                    <div className="rule-toggle__text">
                      <strong>Captures grant another roll</strong>
                      <span>Sending an opponent home earns a bonus roll.</span>
                    </div>
                    <Switch
                      checked={rules.captureGrantsExtraTurn}
                      onChange={(v) => patchRule('captureGrantsExtraTurn', v)}
                      label="Captures grant another roll"
                      tone="mint"
                    />
                  </div>
                  <div className="rule-toggle">
                    <div className="rule-toggle__text">
                      <strong>Exact roll required to finish</strong>
                      <span>Turned off: overshooting the center still finishes the token.</span>
                    </div>
                    <Switch
                      checked={rules.exactRollToFinish}
                      onChange={(v) => patchRule('exactRollToFinish', v)}
                      label="Exact roll required to finish"
                      tone="mint"
                    />
                  </div>
                  <div className="rule-toggle">
                    <div className="rule-toggle__text">
                      <strong>Stars &amp; colored starts are safe</strong>
                      <span>Turned off: opponents can capture on any main-track square.</span>
                    </div>
                    <Switch checked={rules.safeCells} onChange={(v) => patchRule('safeCells', v)} label="Stars and colored starts are safe" tone="mint" />
                  </div>
                  <button type="button" className="btn btn--ghost btn--xs rules-reset" onClick={() => setRules({ ...DEFAULT_RULES })}>
                    Reset to classic rules
                  </button>
                </div>
              )}
            </div>

            <button type="button" className="btn btn--primary btn--lg friends-create-btn" onClick={handleCreate} disabled={creating || !connected} data-testid="create-room">
              {creating ? <Loader2 size={19} className="spin" /> : <Plus size={19} />}
              {creating ? 'Creating room…' : 'Create private room'}
            </button>
            {!connected && <p className="friends-offline-note">The game server is unreachable. Private rooms need a connection — offline modes are always available.</p>}
          </section>

          <section className="friends-card friends-card--join">
            <div className="friends-card__top">
              <span className="mode-icon mode-icon--friends">
                <KeyRound size={24} />
              </span>
              <div>
                <h2>Join with a code</h2>
                <p>Got a code from a friend? Enter it below and grab the next open seat.</p>
              </div>
            </div>

            <label className="field-label" htmlFor="room-code-input">
              Room code
            </label>
            <div className="code-input-wrap">
              <input
                id="room-code-input"
                className="code-input"
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
                  setJoinError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void handleJoin();
                }}
                placeholder="ABC123"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={6}
                aria-invalid={Boolean(joinError)}
                data-testid="join-code-input"
              />
              <span className="code-input__count">{normalized.length}/6</span>
            </div>
            {joinError && <p className="form-error">{joinError}</p>}

            <button type="button" className="btn btn--primary btn--lg friends-join-btn" onClick={handleJoin} disabled={!canJoin} data-testid="join-room">
              {joining ? <Loader2 size={19} className="spin" /> : <ArrowRight size={19} />}
              {joining ? 'Joining room…' : 'Join room'}
            </button>

            <div className="friends-steps">
              <div className="friends-steps__title">How private rooms work</div>
              <ol>
                <li>
                  <span>1</span>
                  <div>
                    <strong>Create or join</strong>
                    <p>The first open seat is yours. Colors are assigned in seating order.</p>
                  </div>
                </li>
                <li>
                  <span>2</span>
                  <div>
                    <strong>Share the code or link</strong>
                    <p>Friends open the link on any device — phone, tablet or desktop.</p>
                  </div>
                </li>
                <li>
                  <span>3</span>
                  <div>
                    <strong>Host starts the match</strong>
                    <p>Once all four seats are filled, the host launches a synchronized 2v2 game.</p>
                  </div>
                </li>
              </ol>
            </div>

            {!connected && (
              <p className="friends-reconnect-note">
                <WifiOff size={15} /> Reconnecting to the game server…
              </p>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
