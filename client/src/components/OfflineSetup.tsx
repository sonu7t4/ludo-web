import { useMemo, useState } from 'react';
import {
  AI_NAMES,
  COLOR_LABEL,
  COLORS,
  DEFAULT_RULES,
  RULE_MODE_LABEL,
  TEAM_OF,
  TEAMS,
  getTeammate,
  type Color,
  type Difficulty,
  type RuleMode,
  type RuleSet,
} from '@ludo/shared';
import {
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  Cpu,
  Dices,
  Flame,
  Gauge,
  GraduationCap,
  Info,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { COLOR_HEX, DIFFICULTY_DESCRIPTION, DIFFICULTY_LABEL, cx, teamColorLabel } from '../lib/format';
import { ruleModeToSummary, rulesToSummary, type LocalProfile } from '../lib/storage';
import { Avatar } from './Avatar';
import { Logo } from './Logo';
import { Switch } from './Switch';

export type OfflineMode = 'ai' | 'practice' | 'local';

export interface OfflineStartConfig {
  mode: OfflineMode;
  ruleMode: RuleMode;
  difficulty: Difficulty;
  humanColor: Color;
  rules: RuleSet;
}

interface OfflineSetupProps {
  initialMode: OfflineMode;
  profile: LocalProfile;
  onStart: (config: OfflineStartConfig) => void;
  onBack: () => void;
}

const MODE_CARDS: Array<{
  id: OfflineMode;
  title: string;
  desc: string;
  icon: typeof Bot;
}> = [
  { id: 'ai', title: 'Vs Computer', desc: 'You + 3 strategic bots', icon: Bot },
  { id: 'local', title: 'Pass & Play', desc: '4 friends, one device', icon: UsersRound },
  { id: 'practice', title: 'Practice', desc: 'Guided game, coach tips', icon: GraduationCap },
];

const RULE_MODE_CARDS: Array<{
  id: RuleMode;
  title: string;
  desc: string;
  icon: typeof Dices;
}> = [
  { id: 'classic', title: 'Classic', desc: 'Standard Ludo — no shortcuts', icon: Dices },
  { id: 'arrow', title: 'Arrow', desc: 'Directional arrow shortcuts on the track', icon: ArrowUpRight },
];

const DIFFICULTY_ICONS: Record<Difficulty, typeof Smile> = {
  easy: Smile,
  medium: Gauge,
  hard: Flame,
};

const COLOR_GRADIENT: Record<Color, string> = {
  red: 'linear-gradient(135deg,#ff7a90,#ef2b55)',
  green: 'linear-gradient(135deg,#42e3a4,#0da763)',
  yellow: 'linear-gradient(135deg,#ffdd63,#f0a400)',
  blue: 'linear-gradient(135deg,#62a9ff,#2262e8)',
};

export function OfflineSetup({ initialMode, profile, onStart, onBack }: OfflineSetupProps) {
  const [mode, setMode] = useState<OfflineMode>(initialMode);
  const [ruleMode, setRuleMode] = useState<RuleMode>('classic');
  const [difficulty, setDifficulty] = useState<Difficulty>(initialMode === 'practice' ? 'easy' : 'medium');
  const [humanColor, setHumanColor] = useState<Color>('red');
  const [rules, setRules] = useState<RuleSet>({ ...DEFAULT_RULES });
  const [rulesOpen, setRulesOpen] = useState(false);

  const patchRule = <K extends keyof RuleSet>(key: K, value: RuleSet[K]) => {
    setRules((prev) => ({ ...prev, [key]: value }));
  };

  const isLocal = mode === 'local';
  const myTeam = TEAM_OF[humanColor];
  const teammateColor = getTeammate(humanColor);
  const ruleSummary = useMemo(() => [...rulesToSummary(rules), ruleModeToSummary(ruleMode)], [rules, ruleMode]);
  const customCount = useMemo(() => {
    return (Object.keys(DEFAULT_RULES) as Array<keyof RuleSet>).filter((key) => rules[key] !== DEFAULT_RULES[key]).length;
  }, [rules]);

  const title = mode === 'practice' ? 'Practice Mode' : mode === 'local' ? 'Pass & Play' : 'Play Offline';
  const subtitle =
    mode === 'practice'
      ? 'Learn the flow of 2v2 Ludo with live coach tips. Nothing counts against your record.'
      : mode === 'local'
        ? 'Four friends, four corners, one device. Hand the screen to the next player after every turn.'
        : 'Choose your difficulty, pick a color and face three computer-controlled rivals.';

  const startLabel = mode === 'practice' ? 'Start Practice' : mode === 'local' ? 'Start Pass & Play' : 'Start Match';

  const start = () => {
    onStart({
      mode,
      ruleMode,
      difficulty: isLocal ? 'medium' : difficulty,
      humanColor: isLocal ? 'red' : humanColor,
      rules,
    });
  };

  const renderTeam = (team: 1 | 2) => {
    const colors = TEAMS[team].colors;
    return (
      <div className={cx('lineup-team', `lineup-team--pair${team}`)}>
        <div className="lineup-team__head">
          <span className="lineup-team__colors">
            <span className="dot" style={{ background: COLOR_HEX[colors[0]] }} />
            <span className="dot" style={{ background: COLOR_HEX[colors[1]] }} />
          </span>
          <span>{teamColorLabel(team)}</span>
        </div>
        <div className="lineup-team__players">
          {colors.map((color) => {
            const isHuman = isLocal || color === humanColor;
            const name = isHuman ? (isLocal ? `${COLOR_LABEL[color]} Player` : profile.username) : AI_NAMES[color];
            const avatar = isHuman ? (isLocal ? ['🦊', '🐼', '🐯', '🐸'][COLORS.indexOf(color)] : profile.avatar) : ['🦁', '🐵', '🐨', '🦉'][COLORS.indexOf(color)];
            return (
              <div key={color} className="lineup-player">
                <Avatar avatar={avatar} color={color} size={34} />
                <div className="lineup-player__text">
                  <strong>
                    {name}
                    {isHuman && !isLocal && <em>You</em>}
                  </strong>
                  <span>{COLOR_LABEL[color]}</span>
                </div>
                <span className={cx('lineup-player__tag', isHuman ? 'is-human' : 'is-ai')}>
                  {isHuman ? <UserRound size={12} /> : <Cpu size={12} />}
                  {isHuman ? (isLocal ? 'Human' : 'You') : mode === 'practice' ? 'Coach bot' : DIFFICULTY_LABEL[difficulty]}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="subpage setup-page">
      <div className="home-bg" aria-hidden="true">
        <span className="orb orb--red" />
        <span className="orb orb--blue" />
        <span className="orb orb--green" />
        <span className="grid-glow" />
      </div>

      <header className="subpage-nav">
        <div className="subpage-nav__left">
          <button type="button" className="icon-btn icon-btn--glass" onClick={onBack} aria-label="Back to home">
            <ArrowLeft size={20} />
          </button>
          <Logo size={38} onClick={onBack} />
        </div>
        <span className="subpage-nav__pill">
          <ShieldCheck size={15} /> Works offline
        </span>
      </header>

      <main className="setup-main">
        <div className="setup-heading">
          <span className="eyebrow">
            {mode === 'practice' ? <GraduationCap size={14} /> : <ShieldCheck size={14} />}
            {mode === 'practice' ? 'LEARN AT YOUR OWN PACE' : 'NO CONNECTION REQUIRED'}
          </span>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>

        <div className="setup-layout">
          <section className="setup-panel">
            <div className="setup-section">
              <span className="setup-label">Mode</span>
              <div className="offline-mode-row" role="radiogroup" aria-label="Offline mode">
                {MODE_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      role="radio"
                      aria-checked={mode === card.id}
                      className={cx('offline-mode-card', mode === card.id && 'is-active')}
                      onClick={() => setMode(card.id)}
                    >
                      <span className="offline-mode-card__icon">
                        <Icon size={20} />
                      </span>
                      <span className="offline-mode-card__text">
                        <strong>{card.title}</strong>
                        <small>{card.desc}</small>
                      </span>
                      {mode === card.id && (
                        <span className="offline-mode-card__check">
                          <Check size={13} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="setup-section">
              <span className="setup-label">Rules mode</span>
              <div className="rule-mode-row" role="radiogroup" aria-label="Rules mode">
                {RULE_MODE_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      role="radio"
                      aria-checked={ruleMode === card.id}
                      className={cx('rule-mode-card', `rule-mode-card--${card.id}`, ruleMode === card.id && 'is-active')}
                      onClick={() => setRuleMode(card.id)}
                      data-testid={`rule-mode-${card.id}`}
                    >
                      <span className="rule-mode-card__icon">
                        <Icon size={19} />
                      </span>
                      <span className="rule-mode-card__text">
                        <strong>{card.title}</strong>
                        <small>{card.desc}</small>
                      </span>
                      {ruleMode === card.id && (
                        <span className="rule-mode-card__check">
                          <Check size={13} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {!isLocal && (
              <>
                <div className="setup-section">
                  <span className="setup-label">AI difficulty</span>
                  <div className="difficulty-row" role="radiogroup" aria-label="AI difficulty">
                    {(['easy', 'medium', 'hard'] as Difficulty[]).map((level) => {
                      const Icon = DIFFICULTY_ICONS[level];
                      return (
                        <button
                          key={level}
                          type="button"
                          role="radio"
                          aria-checked={difficulty === level}
                          className={cx('difficulty-card', `difficulty-card--${level}`, difficulty === level && 'is-active')}
                          onClick={() => setDifficulty(level)}
                        >
                          <span className="difficulty-card__icon">
                            <Icon size={20} />
                          </span>
                          <strong>{DIFFICULTY_LABEL[level]}</strong>
                          <small>{DIFFICULTY_DESCRIPTION[level]}</small>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="setup-section">
                  <div className="setup-label-row">
                    <span className="setup-label">Your color</span>
                    <span className="setup-label-hint">
                      Teammate: {COLOR_LABEL[teammateColor]} · {teamColorLabel(myTeam)}
                    </span>
                  </div>
                  <div className="color-row" role="radiogroup" aria-label="Your color">
                    {COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        role="radio"
                        aria-checked={humanColor === color}
                        className={cx('color-pick', `color-pick--${color}`, humanColor === color && 'is-active')}
                        onClick={() => setHumanColor(color)}
                      >
                        <span className="color-pick__token" style={{ background: COLOR_GRADIENT[color] }} />
                        <span className="color-pick__text">
                          <strong>{COLOR_LABEL[color]}</strong>
                          <small>{teamColorLabel(TEAM_OF[color])}</small>
                        </span>
                        {humanColor === color && (
                          <span className="color-pick__check">
                            <Check size={13} />
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {isLocal && (
              <div className="setup-note">
                <UsersRound size={20} />
                <div>
                  <strong>One device, four players</strong>
                  <p>
                    Before each turn a pass screen hides the board and asks for the next player. Partners are fixed:{' '}
                    <strong>Red + Yellow</strong> versus <strong>Green + Blue</strong>.
                  </p>
                </div>
              </div>
            )}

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
                    <small>
                      {customCount === 0 ? 'Classic Ludo Nova rules' : `${customCount} custom rule${customCount > 1 ? 's' : ''} active`}
                    </small>
                  </span>
                </span>
                <ChevronDown size={18} className="rules-accordion__chevron" />
              </button>
              {rulesOpen && (
                <div className="rules-accordion__body">
                  <RuleToggle
                    label="A 6 releases a token"
                    hint="Turned off: any roll can bring a token out of base."
                    checked={rules.sixToEnter}
                    onChange={(v) => patchRule('sixToEnter', v)}
                  />
                  <RuleToggle
                    label="A 6 grants another roll"
                    hint="Rolling a 6 keeps the dice with the same player."
                    checked={rules.sixGrantsExtraTurn}
                    onChange={(v) => patchRule('sixGrantsExtraTurn', v)}
                  />
                  <RuleToggle
                    label="Three sixes forfeit the turn"
                    hint="Turned off: unlimited consecutive sixes are allowed."
                    checked={rules.maxConsecutiveSixes === 3}
                    onChange={(v) => patchRule('maxConsecutiveSixes', v ? 3 : 0)}
                  />
                  <RuleToggle
                    label="Captures grant another roll"
                    hint="Sending an opponent home earns a bonus roll."
                    checked={rules.captureGrantsExtraTurn}
                    onChange={(v) => patchRule('captureGrantsExtraTurn', v)}
                  />
                  <RuleToggle
                    label="Exact roll required to finish"
                    hint="Turned off: overshooting the center still finishes the token."
                    checked={rules.exactRollToFinish}
                    onChange={(v) => patchRule('exactRollToFinish', v)}
                  />
                  <RuleToggle
                    label="Stars & colored starts are safe"
                    hint="Turned off: opponents can capture on any main-track square."
                    checked={rules.safeCells}
                    onChange={(v) => patchRule('safeCells', v)}
                  />
                  <button type="button" className="btn btn--ghost btn--xs rules-reset" onClick={() => setRules({ ...DEFAULT_RULES })}>
                    Reset to classic rules
                  </button>
                </div>
              )}
            </div>

            <button type="button" className="btn btn--primary btn--lg setup-start" onClick={start}>
              <Play size={19} fill="currentColor" />
              {startLabel}
            </button>
          </section>

          <aside className="setup-summary">
            <div className="setup-summary__head">
              <span className="setup-label">Match lineup</span>
              <span className="setup-summary__badge">
                {isLocal ? '4 humans' : mode === 'practice' ? 'Practice' : DIFFICULTY_LABEL[difficulty]} ·{' '}
                {RULE_MODE_LABEL[ruleMode]}
              </span>
            </div>

            {isLocal ? (
              <>
                {renderTeam(1)}
                <div className="lineup-vs">
                  <span /> VS <span />
                </div>
                {renderTeam(2)}
              </>
            ) : (
              <>
                {renderTeam(myTeam)}
                <div className="lineup-vs">
                  <span /> VS <span />
                </div>
                {renderTeam(myTeam === 1 ? 2 : 1)}
              </>
            )}

            <div className="setup-summary__rules">
              <div className="setup-summary__rules-head">
                <Info size={15} /> Rules in play
              </div>
              <ul>
                {ruleSummary.map((line) => (
                  <li key={line}>
                    <Check size={13} /> {line}
                  </li>
                ))}
              </ul>
            </div>

            {mode === 'practice' && (
              <div className="setup-coach-note">
                <GraduationCap size={18} />
                <p>
                  <strong>Coach mode:</strong> live tips explain your options, highlight good moves and remind you how
                  captures, safe squares and bonus rolls work.
                </p>
              </div>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}

function RuleToggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="rule-toggle">
      <div className="rule-toggle__text">
        <strong>{label}</strong>
        <span>{hint}</span>
      </div>
      <Switch checked={checked} onChange={onChange} label={label} tone="mint" />
    </div>
  );
}
