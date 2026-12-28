import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AI_NAMES,
  COLORS,
  COLOR_LABEL,
  TEAM_OF,
  applyMove,
  applyRoll,
  chooseAIMove,
  countTeamHome,
  createGame,
  type Color,
  type GameState,
  type PlayerConfig,
} from '@ludo/shared';
import { playSfx } from '../lib/audio';
import { DIFFICULTY_LABEL } from '../lib/format';
import {
  recordOfflineResult,
  type AppSettings,
  type LocalProfile,
  type OfflineStats,
} from '../lib/storage';
import { GameScreen } from './GameScreen';
import type { OfflineStartConfig } from './OfflineSetup';

const AI_AVATARS: Record<Color, string> = {
  red: '🦁',
  green: '🐵',
  yellow: '🐨',
  blue: '🦉',
};

const LOCAL_AVATARS: Record<Color, string> = {
  red: '🦊',
  green: '🐼',
  yellow: '🐯',
  blue: '🐸',
};

interface OfflineGameProps {
  config: OfflineStartConfig;
  profile: LocalProfile;
  settings: AppSettings;
  onExit: () => void;
  onOfflineStats: (stats: OfflineStats) => void;
  onToggleSound: () => void;
}

function buildPlayers(config: OfflineStartConfig, profile: LocalProfile): PlayerConfig[] {
  return COLORS.map((color) => {
    const team = TEAM_OF[color];
    if (config.mode === 'local') {
      return {
        color,
        name: `${COLOR_LABEL[color]} Player`,
        avatar: LOCAL_AVATARS[color],
        team,
        isAI: false,
      };
    }
    if (color === config.humanColor) {
      return {
        color,
        name: profile.username,
        avatar: profile.avatar,
        team,
        isAI: false,
      };
    }
    return {
      color,
      name: AI_NAMES[color],
      avatar: AI_AVATARS[color],
      team,
      isAI: true,
      difficulty: config.difficulty,
    };
  });
}

function newOfflineGame(config: OfflineStartConfig, profile: LocalProfile): GameState {
  return createGame({
    mode: config.mode,
    ruleMode: config.ruleMode,
    rules: config.rules,
    players: buildPlayers(config, profile),
  });
}

/**
 * Runs an offline match fully in the browser using the shared engine.
 * Handles AI turns, local pass-and-play gates, restarts and local stat recording.
 */
export function OfflineGame({
  config,
  profile,
  settings,
  onExit,
  onOfflineStats,
  onToggleSound,
}: OfflineGameProps) {
  const [state, setState] = useState<GameState>(() => newOfflineGame(config, profile));
  const stateRef = useRef(state);
  stateRef.current = state;

  const [sceneBusy, setSceneBusy] = useState(false);
  const sceneBusyRef = useRef(false);
  const handleSceneBusy = useCallback((busy: boolean) => {
    sceneBusyRef.current = busy;
    setSceneBusy(busy);
  }, []);

  const [acknowledged, setAcknowledged] = useState<Set<string>>(() => new Set());
  const recordedRef = useRef<Set<string>>(new Set());
  const startSoundRef = useRef(false);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const isLocal = config.mode === 'local';
  const humanColor = config.humanColor;
  const humanTeam = TEAM_OF[humanColor];

  useEffect(() => {
    if (startSoundRef.current) return;
    startSoundRef.current = true;
    playSfx('start');
  }, []);

  const restart = useCallback(() => {
    playSfx('start');
    setAcknowledged(new Set());
    setState(newOfflineGame(config, profileRef.current));
  }, [config]);

  const rollForCurrent = useCallback(() => {
    setState((prev) => {
      if (prev.phase !== 'awaiting_roll') return prev;
      const player = prev.players.find((p) => p.color === prev.currentColor);
      if (player?.isAI) return prev;
      try {
        return applyRoll(prev, 1 + Math.floor(Math.random() * 6)).state;
      } catch {
        return prev;
      }
    });
  }, []);

  const moveForCurrent = useCallback((tokenId: string) => {
    setState((prev) => {
      if (prev.phase !== 'awaiting_move') return prev;
      const player = prev.players.find((p) => p.color === prev.currentColor);
      if (player?.isAI) return prev;
      try {
        return applyMove(prev, tokenId).state;
      } catch {
        return prev;
      }
    });
  }, []);

  // Pass-and-play gate: one overlay per new turn, never for bonus rolls by the same player.
  const turnKey = `${state.gameId}:${state.currentColor}:${state.turnNumber}`;
  const passOverlay = useMemo(() => {
    if (!isLocal || state.phase === 'finished' || acknowledged.has(turnKey)) return null;
    const player = state.players.find((p) => p.color === state.currentColor)!;
    return {
      color: state.currentColor,
      name: player.name,
      avatar: player.avatar,
      onContinue: () => {
        playSfx('pass');
        setAcknowledged((prev) => {
          const next = new Set(prev);
          next.add(turnKey);
          return next;
        });
      },
    };
  }, [isLocal, state.phase, state.currentColor, state.turnNumber, state.players, acknowledged, turnKey]);

  // AI turns: roll automatically, then pick a strategic legal move once animations are idle.
  useEffect(() => {
    if (state.phase === 'finished' || passOverlay) return;
    const current = state.players.find((p) => p.color === state.currentColor);
    if (!current?.isAI) return;
    if (sceneBusy) return;

    const delay = state.phase === 'awaiting_roll' ? 620 : 480;
    const timer = window.setTimeout(() => {
      if (sceneBusyRef.current) return;
      const cur = stateRef.current;
      if (cur.phase === 'finished' || cur.currentColor !== current.color) return;
      const player = cur.players.find((p) => p.color === cur.currentColor);
      if (!player?.isAI) return;
      try {
        if (cur.phase === 'awaiting_roll') {
          const dice = 1 + Math.floor(Math.random() * 6);
          setState(applyRoll(cur, dice).state);
        } else if (cur.phase === 'awaiting_move') {
          const move = chooseAIMove(cur, player.difficulty ?? 'medium');
          setState(applyMove(cur, move.tokenId).state);
        }
      } catch {
        /* engine guards should make this unreachable; never crash the UI */
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [state, sceneBusy, passOverlay]);

  // Record Vs Computer results locally once per game.
  useEffect(() => {
    if (config.mode !== 'ai' || state.phase !== 'finished' || state.winnerTeam === null) return;
    if (recordedRef.current.has(state.gameId)) return;
    recordedRef.current.add(state.gameId);
    const stats = recordOfflineResult({
      mode: 'ai',
      ruleMode: state.ruleMode,
      difficulty: config.difficulty,
      won: humanTeam === state.winnerTeam,
      humanColor,
      teamScores: {
        team1: countTeamHome(state.tokens, 1),
        team2: countTeamHome(state.tokens, 2),
      },
      durationSeconds: Math.max(0, Math.round(((state.finishedAt ?? Date.now()) - state.startedAt) / 1000)),
    });
    onOfflineStats(stats);
  }, [state, config.mode, config.difficulty, humanColor, humanTeam, onOfflineStats]);

  const controllableColors: Color[] = isLocal ? [...COLORS] : [humanColor];
  const viewerColor = isLocal ? null : humanColor;
  const modeLabel = isLocal ? 'Pass & Play' : config.mode === 'practice' ? 'Practice Mode' : `Vs Computer · ${DIFFICULTY_LABEL[config.difficulty]}`;

  return (
    <GameScreen
      state={state}
      modeLabel={modeLabel}
      viewerColor={viewerColor}
      controllableColors={controllableColors}
      onRoll={() => {
        if (passOverlay) return;
        rollForCurrent();
      }}
      onMove={(tokenId) => {
        if (passOverlay) return;
        moveForCurrent(tokenId);
      }}
      onLeave={onExit}
      onAnimationBusyChange={handleSceneBusy}
      onPlayAgain={restart}
      passOverlay={passOverlay}
      coachMode={config.mode === 'practice'}
      showTargetHints={settings.hints}
      soundEnabled={settings.sound}
      onToggleSound={onToggleSound}
    />
  );
}
