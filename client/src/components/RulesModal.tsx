import type { RuleMode } from '@ludo/shared';
import { ArrowUpRight, Dices, Flag, Home, Shield, Sparkles, Star, Users } from 'lucide-react';
import { RULE_MODE_LABEL } from '../lib/format';
import { Modal } from './Modal';

interface RulesModalProps {
  open: boolean;
  onClose: () => void;
  ruleMode?: RuleMode;
}

export function RulesContent({ ruleMode = 'classic' }: { ruleMode?: RuleMode }) {
  return (
    <div className="rules-content">
      <section className="rules-hero">
        <div className="rules-hero__icon">
          <Flag size={24} />
        </div>
        <div>
          <h3>2v2 Team Ludo · {RULE_MODE_LABEL[ruleMode]} Mode</h3>
          <p>
            The board is played in two fixed partnerships: <strong>Red + Yellow</strong> face{' '}
            <strong>Green + Blue</strong>. Teammates sit opposite each other, each color keeps its own four tokens, and
            partners combine their home totals.
          </p>
        </div>
      </section>

      <div className="rules-grid">
        <article className="rule-card">
          <div className="rule-card__icon rule-card__icon--gold">
            <Dices size={20} />
          </div>
          <h4>Roll &amp; release</h4>
          <p>
            Roll a <strong>6</strong> to move a token out of your base onto your colored start square. Then move any
            legal token clockwise by the number rolled.
          </p>
        </article>
        <article className="rule-card">
          <div className="rule-card__icon rule-card__icon--mint">
            <Sparkles size={20} />
          </div>
          <h4>Bonus rolls</h4>
          <p>
            Rolling a <strong>6</strong> or capturing an opponent earns another roll. But{' '}
            <strong>three sixes in a row</strong> forfeits the turn. No legal move? Your turn passes automatically.
          </p>
        </article>
        <article className="rule-card">
          <div className="rule-card__icon rule-card__icon--red">
            <Shield size={20} />
          </div>
          <h4>Captures &amp; safety</h4>
          <p>
            Land on opponent tokens on a normal square to send them back to base. Colored start squares and{' '}
            <strong>star squares</strong> are safe. Teammates never capture each other and can share a square.
          </p>
        </article>
        <article className="rule-card">
          <div className="rule-card__icon rule-card__icon--blue">
            <Home size={20} />
          </div>
          <h4>Home stretch</h4>
          <p>
            Turn into your colored home lane after a full lap. You need the <strong>exact number</strong> to land in
            the center — overshooting is not allowed. Home-lane tokens cannot be captured.
          </p>
        </article>
      </div>

      {ruleMode === 'arrow' && (
        <section className="rules-arrow-note" aria-label="Arrow Mode rules">
          <h4>
            <ArrowUpRight size={18} /> Arrow Mode shortcuts
          </h4>
          <p>
            Arrow squares on the shared track are shortcuts. After your dice move ends on an arrow square, that token
            immediately follows the arrow to its destination. If it lands on another arrow, it follows that arrow too
            (chains are capped and can never loop). Captures and safety are checked on the <strong>final</strong> square
            where the token stops.
          </p>
          <p>
            Arrows never start on colored start squares, safe stars, home-lane entries or home lanes, and an arrow jump
            is ignored if it would enter a home lane. Dice, bonus rolls and turn order work exactly as in Classic.
          </p>
          <div className="rules-arrow-diagram" aria-label="Arrow shortcut pattern relative to each color's start">
            <span>
              <strong>+2</strong> <ArrowUpRight size={13} /> <strong>+5</strong> <ArrowUpRight size={13} />{' '}
              <strong>+8</strong> <em>(chain to the safe star)</em>
            </span>
            <span>
              <strong>+10</strong> <ArrowUpRight size={13} /> <strong>+12</strong> <em>(plain square)</em>
            </span>
          </div>
          <p className="rules-arrow-caveat">
            House-rule note: the authentic Ludo Star Arrow Mode layout could not be verified while building this
            version, so Arrow Mode here uses this documented, symmetric shortcut layout on the Ludo Nova board. All
            other rules are identical to Classic.
          </p>
        </section>
      )}

      <section className="rules-team-note">
        <div className="rules-team-note__row">
          <div className="rules-team-pill rules-team-pill--pair1">
            <span className="dot dot--red" />
            <span className="dot dot--yellow" />
            Red + Yellow
          </div>
          <span className="rules-vs">VS</span>
          <div className="rules-team-pill rules-team-pill--pair2">
            <span className="dot dot--green" />
            <span className="dot dot--blue" />
            Green + Blue
          </div>
        </div>
        <p>
          <Users size={16} />
          <span>
            <strong>Team victory:</strong> both teammates must bring all four of their tokens home. The first team with
            all <strong>8 tokens</strong> in the center wins. When one player finishes all four tokens, their turns are
            skipped while their teammate keeps playing.
          </span>
        </p>
      </section>

      <section className="rules-tips">
        <h4>
          <Star size={16} /> Quick tips
        </h4>
        <ul>
          <li>Hover or tap a highlighted token (or use the target rings) to see where it will land.</li>
          <li>Safe squares are great parking spots — especially when an opponent is close behind you.</li>
          <li>In 2v2, protect your partner&apos;s tokens by threatening the squares behind them.</li>
          <li>Online matches have a turn timer. If time runs out, a sensible auto-move is played for you.</li>
        </ul>
      </section>
    </div>
  );
}

export function RulesModal({ open, onClose, ruleMode = 'classic' }: RulesModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="How to Play"
      subtitle={`Everything you need to rule the board · ${RULE_MODE_LABEL[ruleMode]} Mode`}
      size="lg"
    >
      <RulesContent ruleMode={ruleMode} />
    </Modal>
  );
}
