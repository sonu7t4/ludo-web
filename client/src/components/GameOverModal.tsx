import type { CSSProperties } from 'react';
import {
  COLORS,
  TEAMS,
  countPlayerHome,
  countTeamHome,
  type Color,
  type GameState,
  type SeatView,
} from '@ludo/shared';
import { Clock3, Home, RotateCcw, Swords, Trophy, Users } from 'lucide-react';
import { COLOR_HEX, COLOR_LABEL, RULE_MODE_LABEL, cx, formatDuration, teamColorLabel } from '../lib/format';
import { Avatar } from './Avatar';
import { Modal } from './Modal';

interface GameOverModalProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  viewerColor: Color | null;
  isOnline: boolean;
  seats?: Array<SeatView | null>;
  rematchVotes?: Color[];
  roomCode?: string | null;
  onRematch?: () => void;
  onPlayAgain?: () => void;
  onLeave: () => void;
}

const CONFETTI_COLORS = ['#ff4d6d', '#ffc531', '#18c47c', '#3d8bff', '#b18cff', '#ffffff'];

export function GameOverModal({
  open,
  onClose,
  state,
  viewerColor,
  isOnline,
  seats,
  rematchVotes = [],
  roomCode,
  onRematch,
  onPlayAgain,
  onLeave,
}: GameOverModalProps) {
  if (state.winnerTeam === null) return null;
  const winnerTeam = state.winnerTeam;
  const teamInfo = TEAMS[winnerTeam];
  const winnerLabel = teamColorLabel(winnerTeam);
  const score1 = countTeamHome(state.tokens, 1);
  const score2 = countTeamHome(state.tokens, 2);
  const outcome = viewerColor ? (TEAMS[winnerTeam].colors.includes(viewerColor) ? 'victory' : 'defeat') : 'team';
  const headline = outcome === 'victory' ? 'Victory!' : outcome === 'defeat' ? 'Defeat' : `${winnerLabel} win!`;
  const subline =
    outcome === 'victory'
      ? 'Your team brought all eight tokens home. What a performance!'
      : outcome === 'defeat'
        ? `${winnerLabel} got all eight tokens home first. Rematch and take the crown back!`
        : `All eight tokens are home for ${winnerLabel}. What a match!`;

  const finishedAt = state.finishedAt ?? Date.now();
  const duration = Math.max(0, Math.round((finishedAt - state.startedAt) / 1000));

  const connectedSeats = (seats ?? []).filter((s): s is SeatView => Boolean(s && s.connected));
  const totalVoters = isOnline ? Math.max(connectedSeats.length, 1) : 0;
  const votedCount = isOnline ? connectedSeats.filter((s) => rematchVotes.includes(s.color)).length : 0;
  const viewerVoted = viewerColor ? rematchVotes.includes(viewerColor) : false;

  return (
    <Modal open={open} onClose={onClose} size="lg" className={cx('gameover-modal', `gameover-modal--${outcome}`)} hideClose={false}>
      <div className="gameover">
        <div className="gameover__confetti" aria-hidden="true">
          {Array.from({ length: 30 }, (_, i) => {
            const style: CSSProperties = {
              left: `${(i * 37 + 11) % 100}%`,
              animationDelay: `${(i % 10) * 0.32}s`,
              animationDuration: `${2.6 + (i % 5) * 0.45}s`,
              background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
              width: `${6 + (i % 4) * 2}px`,
              height: `${10 + (i % 4) * 3}px`,
              borderRadius: i % 3 === 0 ? '50%' : '2px',
            };
            return <span key={i} className="confetti-piece" style={style} />;
          })}
        </div>

        <div className="gameover__head">
          <span className={cx('gameover__medal', `gameover__medal--${outcome}`)}>
            {outcome === 'defeat' ? <Swords size={34} /> : <Trophy size={36} />}
          </span>
          <span className="eyebrow">
            {isOnline ? `ROOM ${roomCode ?? ''} · MATCH COMPLETE` : 'MATCH COMPLETE'}
          </span>
          <h2>{headline}</h2>
          <p>{subline}</p>
        </div>

        <div className="final-score">
          {([1, 2] as const).map((team) => {
            const info = TEAMS[team];
            const score = team === 1 ? score1 : score2;
            const isWinner = team === winnerTeam;
            return (
              <div key={team} className={cx('final-team', `final-team--${team}`, isWinner && 'is-winner')}>
                <div className="final-team__top">
                  <span className="final-team__emblem" aria-hidden="true">
                    {info.colors.map((color) => (
                      <i key={color} className="final-team__emblem-dot" style={{ background: COLOR_HEX[color] }} />
                    ))}
                  </span>
                  <div>
                    <strong>{teamColorLabel(team)}</strong>
                    <small>
                      {COLOR_LABEL[info.colors[0]]} &amp; {COLOR_LABEL[info.colors[1]]} teammates
                    </small>
                  </div>
                  {isWinner && (
                    <span className="final-team__crown">
                      <Trophy size={14} /> Winners
                    </span>
                  )}
                </div>
                <div className="final-team__score">
                  <span>{score}</span>
                  <small>/8 tokens home</small>
                </div>
              </div>
            );
          })}
        </div>

        <div className="final-roster">
          {COLORS.map((color) => {
            const player = state.players.find((p) => p.color === color);
            if (!player) return null;
            const home = countPlayerHome(state.tokens, color);
            const isWinner = teamInfo.colors.includes(color);
            return (
              <div key={color} className={cx('final-player', isWinner && 'is-winner')}>
                <Avatar avatar={player.avatar} color={color} size={36} />
                <div className="final-player__text">
                  <strong>{player.name}</strong>
                  <span>
                    <i style={{ background: COLOR_HEX[color] }} /> {COLOR_LABEL[color]} · {home}/4 home
                  </span>
                </div>
                {home === 4 && (
                  <span className="final-player__home">
                    <Home size={14} /> All home
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="gameover__meta">
          <span>
            <Clock3 size={14} /> {formatDuration(duration || Math.max(0, (Date.now() - state.startedAt) / 1000))}
          </span>
          <span>
            <Users size={14} /> {RULE_MODE_LABEL[state.ruleMode]} · 2v2 Team Ludo
          </span>
          <span>
            <RotateCcw size={14} /> {state.turnNumber} turns
          </span>
        </div>

        {isOnline ? (
          <div className="gameover__actions">
            <button
              type="button"
              className="btn btn--primary btn--lg"
              onClick={onRematch}
              disabled={!onRematch || viewerVoted}
            >
              {viewerVoted ? (
                <>
                  <span className="spinner-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  Waiting for others ({votedCount}/{totalVoters})
                </>
              ) : (
                <>
                  <RotateCcw size={18} /> Rematch ({votedCount}/{totalVoters} ready)
                </>
              )}
            </button>
            <button type="button" className="btn btn--ghost btn--lg" onClick={onLeave}>
              Leave room
            </button>
            <p className="gameover__note">
              {viewerVoted
                ? 'A rematch starts automatically as soon as every online player agrees.'
                : 'Rematch starts when every online player agrees. Seats and teammates stay the same.'}
            </p>
          </div>
        ) : (
          <div className="gameover__actions">
            <button type="button" className="btn btn--primary btn--lg" onClick={onPlayAgain}>
              <RotateCcw size={18} /> Play again
            </button>
            <button type="button" className="btn btn--ghost btn--lg" onClick={onLeave}>
              Change mode
            </button>
            <p className="gameover__note">Same seats, fresh board — your colors and teammate stay put.</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
