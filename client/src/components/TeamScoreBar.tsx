import { TEAMS, countTeamHome, type GameState, type TeamId } from '@ludo/shared';
import { COLOR_HEX, cx, teamColorLabel } from '../lib/format';

interface TeamScoreBarProps {
  state: GameState;
}

export function TeamScoreBar({ state }: TeamScoreBarProps) {
  const score1 = countTeamHome(state.tokens, 1);
  const score2 = countTeamHome(state.tokens, 2);
  const renderTeam = (team: TeamId, score: number) => {
    const info = TEAMS[team];
    const label = teamColorLabel(team);
    const winning = state.phase === 'finished' && state.winnerTeam === team;
    const leading = score > (team === 1 ? score2 : score1);
    return (
      <div className={cx('team-score', `team-score--team-${team}`, winning && 'is-winner', leading && 'is-leading')}>
        <span className="team-score__emblem" aria-hidden="true">
          {info.colors.map((color) => (
            <i key={color} className="team-score__emblem-dot" style={{ background: COLOR_HEX[color] }} />
          ))}
        </span>
        <div className="team-score__body">
          <div className="team-score__title">
            <strong>{label}</strong>
            <span className="team-score__colors">
              {info.colors.map((color) => (
                <i key={color} className={`dot dot--${color}`} />
              ))}
            </span>
          </div>
          <div className="team-score__dots" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} className={cx('team-pip', `team-pip--${info.colors[i % 2]}`, i < score && 'is-filled')} />
            ))}
          </div>
        </div>
        <span className="team-score__num">
          {score}
          <small>/8</small>
        </span>
      </div>
    );
  };

  return (
    <div
      className="team-scorebar"
      aria-label={`${teamColorLabel(1)} ${score1} of 8, ${teamColorLabel(2)} ${score2} of 8`}
    >
      {renderTeam(1, score1)}
      <div className="team-scorebar__vs">VS</div>
      {renderTeam(2, score2)}
    </div>
  );
}
