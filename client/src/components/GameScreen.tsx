import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  EMOTES,
  type Color,
  type Difficulty,
  type EmoteEvent,
  type GameState,
  type LegalMove,
  type SeatView,
  type TokenState,
} from '@ludo/shared';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Clock3,
  Copy,
  GraduationCap,
  LogOut,
  ShieldCheck,
  Trophy,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { playSfx } from '../lib/audio';
import { COLOR_HEX, COLOR_LABEL, DIFFICULTY_LABEL, RULE_MODE_LABEL, clamp, cx, teamColorLabel } from '../lib/format';
import { useCountdown } from '../hooks/useCountdown';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { DiceVisual } from './Dice';
import { EmotePanel } from './EmotePanel';
import { GameOverModal } from './GameOverModal';
import { Logo } from './Logo';
import { LudoBoard } from './LudoBoard';
import { Modal } from './Modal';
import { PassOverlay } from './PassOverlay';
import { PlayerPanel, type PlayerStatusTone } from './PlayerPanel';
import { RulesModal } from './RulesModal';
import { TeamScoreBar } from './TeamScoreBar';

const DICE_ROLL_MS = 760;
const TIMER_CIRCUMFERENCE = 2 * Math.PI * 18;
const SHORTCUT_PAUSE_MS = 280;
const SHORTCUT_JUMP_MS = 360;

export interface PassOverlayInfo {
  color: Color;
  name: string;
  avatar: string;
  onContinue: () => void;
}

interface BoardNotice {
  text: string;
  tone: 'arrow' | 'forfeit';
}

export interface GameScreenProps {
  state: GameState;
  modeLabel: string;
  roomCode?: string | null;
  viewerColor?: Color | null;
  viewerProfileId?: string;
  controllableColors: Color[];
  seats?: Array<SeatView | null>;
  turnDeadline?: number | null;
  turnSeconds?: number;
  pausedRemainingMs?: number | null;
  serverOffsetMs?: number;
  paused?: boolean;
  pausedMessage?: string | null;
  rematchVotes?: Color[];
  onRoll: () => void;
  onMove: (tokenId: string) => void;
  onLeave: () => void;
  onAnimationBusyChange?: (busy: boolean) => void;
  onPlayAgain?: () => void;
  onRematch?: () => void;
  onEmote?: (emoteId: string) => void;
  emotes?: EmoteEvent[];
  passOverlay?: PassOverlayInfo | null;
  coachMode?: boolean;
  showTargetHints?: boolean;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
}

function cloneTokens(tokens: TokenState[]): TokenState[] {
  return tokens.map((t) => ({ ...t }));
}

function getMoveMeta(legalMoves: LegalMove[]) {
  return {
    hasCapture: legalMoves.some((m) => m.captures.length > 0),
    hasFinish: legalMoves.some((m) => m.finishes),
    hasEnter: legalMoves.some((m) => m.from < 0),
    hasLaneEntry: legalMoves.some((m) => m.to >= 51 && m.to < 56 && m.shortcuts.length === 0),
    hasShortcut: legalMoves.some((m) => m.shortcuts.length > 0),
  };
}

export function GameScreen({
  state,
  modeLabel,
  roomCode,
  viewerColor = null,
  viewerProfileId,
  controllableColors,
  seats,
  turnDeadline,
  turnSeconds,
  pausedRemainingMs,
  serverOffsetMs = 0,
  paused = false,
  pausedMessage,
  rematchVotes = [],
  onRoll,
  onMove,
  onLeave,
  onAnimationBusyChange,
  onPlayAgain,
  onRematch,
  onEmote,
  emotes = [],
  passOverlay,
  coachMode = false,
  showTargetHints = true,
  soundEnabled = true,
  onToggleSound,
}: GameScreenProps) {
  const compactLayout = useMediaQuery('(max-width: 1119px)');
  const [displayTokens, setDisplayTokens] = useState<TokenState[]>(() => cloneTokens(state.tokens));
  const [diceFace, setDiceFace] = useState<number | null>(() => state.lastAction?.dice ?? null);
  const [diceRolling, setDiceRolling] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [pending, setPending] = useState(false);
  const [showResult, setShowResult] = useState(false);
  const [resultDismissed, setResultDismissed] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [boardNotice, setBoardNotice] = useState<BoardNotice | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const lastGameIdRef = useRef(state.gameId);
  const lastSeqRef = useRef(state.actionSeq);
  const pendingTimerRef = useRef<number | null>(null);
  const busyCbRef = useRef(onAnimationBusyChange);
  busyCbRef.current = onAnimationBusyChange;
  const resultSoundRef = useRef('');
  const copiedTimerRef = useRef<number | null>(null);

  const controllableSet = useMemo(() => new Set(controllableColors), [controllableColors]);
  const isOnlineMatch = state.mode === 'online' || state.mode === 'private';
  const finished = state.phase === 'finished';
  const busy = animating || diceRolling;

  /* ------------------------------------------------------------ */
  /* Server clock / turn timer                                     */
  /* ------------------------------------------------------------ */
  const remainingMs = useCountdown(paused ? null : (turnDeadline ?? null), serverOffsetMs);
  const timerAvailable = !finished && (paused || typeof turnDeadline === 'number');
  const displayRemainingMs = paused ? (pausedRemainingMs ?? 0) : remainingMs;
  const timerSecondsLeft = Math.ceil(displayRemainingMs / 1000);
  const timerFraction = turnSeconds && turnSeconds > 0 ? clamp(displayRemainingMs / (turnSeconds * 1000), 0, 1) : 0;
  const timerUrgent = !paused && displayRemainingMs <= 10_000;

  /* ------------------------------------------------------------ */
  /* Animated token / dice choreography                            */
  /* ------------------------------------------------------------ */
  useEffect(() => {
    const cur = stateRef.current;
    const timers: number[] = [];

    const stopPending = () => {
      setPending(false);
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };

    // Whole new match (rematch, restart): reset the board and UI state.
    if (cur.gameId !== lastGameIdRef.current) {
      lastGameIdRef.current = cur.gameId;
      lastSeqRef.current = cur.actionSeq;
      stopPending();
      setDisplayTokens(cloneTokens(cur.tokens));
      setDiceFace(cur.lastAction?.dice ?? null);
      setDiceRolling(false);
      setAnimating(false);
      setShowResult(false);
      setResultDismissed(false);
      setConfirmLeave(false);
      setBoardNotice(null);
      return;
    }

    if (cur.actionSeq === lastSeqRef.current) return;

    // Missed an action (reconnect, long stall): snap to the authoritative state.
    if (cur.actionSeq !== lastSeqRef.current + 1) {
      lastSeqRef.current = cur.actionSeq;
      stopPending();
      setDisplayTokens(cloneTokens(cur.tokens));
      setDiceRolling(false);
      setAnimating(false);
      setBoardNotice(null);
      if (cur.lastAction?.dice) setDiceFace(cur.lastAction.dice);
      return;
    }

    const action = cur.lastAction;
    lastSeqRef.current = cur.actionSeq;
    stopPending();
    if (!action) return;

    if (action.type === 'roll') {
      const finalDice = action.dice ?? 1;
      setDisplayTokens(cloneTokens(cur.tokens));
      setBoardNotice(null);
      setDiceRolling(true);
      setAnimating(true);
      setDiceFace(1 + Math.floor(Math.random() * 6));
      playSfx('dice');
      const interval = window.setInterval(() => {
        setDiceFace(1 + Math.floor(Math.random() * 6));
      }, 76);
      timers.push(interval);
      const endTimer = window.setTimeout(() => {
        window.clearInterval(interval);
        setDiceFace(finalDice);
        setDiceRolling(false);
        setAnimating(false);
        if (action.events.includes('three_sixes')) {
          playSfx('error');
          setBoardNotice({ text: 'Three consecutive sixes! Turn forfeited.', tone: 'forfeit' });
          const noticeTimer = window.setTimeout(() => {
            setBoardNotice((current) => (current?.tone === 'forfeit' ? null : current));
          }, 2800);
          timers.push(noticeTimer);
        }
      }, DICE_ROLL_MS);
      timers.push(endTimer);
    } else if (action.type === 'move' && action.tokenId) {
      const movingToken = cur.tokens.find((t) => t.id === action.tokenId);
      setDiceRolling(false);
      if (action.dice) setDiceFace(action.dice);
      if (!movingToken) {
        setDisplayTokens(cloneTokens(cur.tokens));
        setAnimating(false);
        return;
      }
      setAnimating(true);

      const from = action.from ?? -1;
      const to = action.to ?? movingToken.pos;
      const shortcuts = action.shortcuts ?? [];
      // Authoritative path from the engine: dice steps followed by every shortcut hop.
      // Older/simplified states without a path fall back to the classic step walk.
      const fallbackSteps: number[] = [];
      if (from < 0) fallbackSteps.push(to);
      else for (let p = from + 1; p <= to; p += 1) fallbackSteps.push(p);
      const steps = action.path && action.path.length > 0 ? action.path : fallbackSteps;
      const hopStart = Math.max(0, steps.length - shortcuts.length);
      const isHopStep = (index: number) =>
        index >= hopStart && shortcuts[index - hopStart]?.toPos === steps[index];

      if (shortcuts.length > 0) {
        setBoardNotice({ text: 'Arrow shortcut! Extra turn.', tone: 'arrow' });
      } else {
        setBoardNotice(null);
      }

      const stepMs = steps.length > 4 ? 82 : 100;
      let elapsed = 0;
      let lastStepDuration = stepMs;

      steps.forEach((pos, index) => {
        const hop = isHopStep(index);
        if (hop) elapsed += SHORTCUT_PAUSE_MS;
        const delay = elapsed;
        const duration = hop ? SHORTCUT_JUMP_MS : stepMs;
        const timer = window.setTimeout(() => {
          setDisplayTokens((prev) => prev.map((tok) => (tok.id === action.tokenId ? { ...tok, pos } : tok)));
          playSfx(hop ? 'pop' : 'move');
        }, delay);
        timers.push(timer);
        elapsed += duration;
        lastStepDuration = duration;
      });

      const captures = action.captured ?? [];
      if (captures.length > 0) {
        const captureTimer = window.setTimeout(() => {
          setDisplayTokens((prev) => prev.map((tok) => (captures.includes(tok.id) ? { ...tok, pos: -1 } : tok)));
          playSfx('capture');
        }, elapsed + 140);
        timers.push(captureTimer);
      }

      if (action.events.includes('home')) {
        const homeTimer = window.setTimeout(() => playSfx('home'), Math.max(0, elapsed - lastStepDuration + 70));
        timers.push(homeTimer);
      }

      const settleDelay = elapsed + (captures.length > 0 ? 620 : 430);
      const doneTimer = window.setTimeout(() => {
        const latest = stateRef.current;
        setDisplayTokens(cloneTokens(latest.tokens));
        setAnimating(false);
        setBoardNotice(null);
      }, settleDelay);
      timers.push(doneTimer);
    }

    return () => {
      for (const id of timers) {
        window.clearInterval(id);
        window.clearTimeout(id);
      }
    };
  }, [state.gameId, state.actionSeq]);

  useEffect(() => {
    busyCbRef.current?.(animating);
  }, [animating]);

  useEffect(
    () => () => {
      busyCbRef.current?.(false);
      if (pendingTimerRef.current !== null) window.clearTimeout(pendingTimerRef.current);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  // Show the result screen once the winning move's animation has settled.
  useEffect(() => {
    if (state.phase !== 'finished') {
      setShowResult(false);
      return;
    }
    if (animating) return;
    if (resultDismissed) return;
    const timer = window.setTimeout(() => {
      setShowResult(true);
      const key = `${state.gameId}:${state.actionSeq}`;
      if (resultSoundRef.current !== key) {
        resultSoundRef.current = key;
        const viewerTeam = viewerColor ? (viewerColor === 'red' || viewerColor === 'yellow' ? 1 : 2) : null;
        if (viewerTeam !== null && state.winnerTeam !== viewerTeam) playSfx('lose');
        else playSfx('win');
      }
    }, 380);
    return () => window.clearTimeout(timer);
  }, [state.phase, state.gameId, state.actionSeq, state.winnerTeam, animating, viewerColor, resultDismissed]);

  /* ------------------------------------------------------------ */
  /* Player state / statuses                                       */
  /* ------------------------------------------------------------ */
  const getSeat = (color: Color): SeatView | null => seats?.find((s) => s && s.color === color) ?? null;

  const seatForCurrent = getSeat(state.currentColor);
  const currentIsAI = seatForCurrent ? seatForCurrent.aiControlled || !seatForCurrent.connected : false;
  const currentPlayerIsAI =
    state.players.find((p) => p.color === state.currentColor)?.isAI ?? false;
  const currentIsAutomated = currentIsAI || currentPlayerIsAI || Boolean(seatForCurrent?.aiControlled);

  const baseActionable = !finished && !paused && !busy && !pending && !passOverlay;
  const canRoll = baseActionable && state.phase === 'awaiting_roll' && controllableSet.has(state.currentColor) && !currentIsAutomated;
  const canSelectToken = baseActionable && state.phase === 'awaiting_move' && controllableSet.has(state.currentColor) && !currentIsAutomated;

  const movableIds = useMemo(() => {
    if (state.phase !== 'awaiting_move') return new Set<string>();
    return new Set(state.legalMoves.map((m) => m.tokenId));
  }, [state.phase, state.legalMoves]);

  const moveMeta = useMemo(() => getMoveMeta(state.legalMoves), [state.legalMoves]);

  const panelInfo = (color: Color) => {
    const player = state.players.find((p) => p.color === color)!;
    const seat = getSeat(color);
    const tokensHome = state.tokens.filter((t) => t.color === color && t.pos === 56).length;
    const isCurrent = state.currentColor === color && !finished;
    const isViewer = viewerColor === color;
    const aiTakingOver = Boolean(seat ? seat.aiControlled : player.isAI);
    const disconnectedWaiting = Boolean(seat && !seat.connected && !seat.aiControlled);
    const isAI = aiTakingOver;
    const team = color === 'red' || color === 'yellow' ? 1 : 2;

    let status = 'Waiting';
    let tone: PlayerStatusTone = 'idle';

    if (finished) {
      if (state.winnerTeam === team) {
        status = 'Champions!';
        tone = 'good';
      } else if (tokensHome === 4) {
        status = 'All 4 tokens home';
        tone = 'good';
      } else {
        status = 'Match complete';
      }
    } else if (tokensHome === 4) {
      status = 'All 4 tokens home!';
      tone = 'good';
    } else if (disconnectedWaiting) {
      status = isCurrent ? 'Reconnecting…' : 'Reconnecting…';
      tone = 'warn';
    } else if (isCurrent && paused) {
      status = 'Match paused';
      tone = 'warn';
    } else if (isCurrent) {
      const isLocalActor = controllableSet.has(color) && !aiTakingOver;
      tone = aiTakingOver ? 'ai' : 'active';
      if (animating) {
        if (diceRolling) status = 'Rolling the dice…';
        else status = 'On the move…';
      } else if (state.phase === 'awaiting_move') {
        status = aiTakingOver ? 'Choosing a move…' : isLocalActor ? 'Choose a token' : 'Choosing a move…';
      } else {
        status = aiTakingOver ? 'Rolling the dice…' : isLocalActor ? 'Your turn — roll!' : 'Rolling the dice…';
      }
    } else if (seat && seat.aiControlled && !seat.connected) {
      status = 'AI assisting';
      tone = 'ai';
    }

    const aiLabel = seat
      ? seat.aiControlled && !seat.connected
        ? 'AI assist'
        : seat.aiControlled
          ? 'AI'
          : null
      : player.isAI
        ? `CPU · ${DIFFICULTY_LABEL[(player.difficulty ?? 'medium') as Difficulty]}`
        : null;

    return { player, tokensHome, isCurrent, isViewer, status, tone, aiLabel, isAI };
  };

  /* ------------------------------------------------------------ */
  /* Prompts, coach tips and input handlers                        */
  /* ------------------------------------------------------------ */
  const currentPlayer = state.players.find((p) => p.color === state.currentColor)!;
  const bonusReasons = state.bonusReasons ?? [];
  const controlsCurrent = controllableSet.has(state.currentColor) && !currentIsAutomated;
  const bonusPending = state.phase === 'awaiting_roll' && bonusReasons.length > 0;
  const lastMoveUnlocked = state.lastAction?.type === 'move' && (state.lastAction.from ?? 0) < 0;
  const lastActionWasForfeit =
    state.lastAction?.type === 'roll' && state.lastAction.events.includes('three_sixes');
  const bonusHasArrow = bonusReasons.includes('arrow');
  const bonusHasSix = bonusReasons.includes('six');
  const bonusHasCapture = bonusReasons.includes('capture');
  let promptKicker = '';
  let promptTitle = '';
  let promptSub = '';

  if (paused) {
    promptKicker = 'PAUSED';
    promptTitle = 'Match paused';
    promptSub = pausedMessage ?? 'Waiting for a player to reconnect…';
  } else if (finished) {
    promptKicker = 'MATCH COMPLETE';
    promptTitle = `${teamColorLabel(state.winnerTeam ?? 1)} win!`;
    promptSub = 'Open the results or review the final board.';
  } else if (controlsCurrent && bonusPending) {
    promptKicker = `BONUS ROLL · ${COLOR_LABEL[state.currentColor].toUpperCase()}`;
    if (bonusHasArrow) {
      promptTitle = 'Arrow shortcut! Extra turn.';
      promptSub = bonusHasSix
        ? 'You also rolled a 6 — one bonus roll. Tap the dice to roll again.'
        : bonusHasCapture
          ? 'You also captured a token — one bonus roll. Tap the dice to roll again.'
          : 'Tap the dice to roll again.';
    } else if (bonusHasSix) {
      promptTitle = lastMoveUnlocked ? 'Token unlocked! Roll again.' : 'You rolled a 6! Roll again.';
      promptSub = bonusHasCapture
        ? 'Capture bonus too — one bonus roll. Tap the dice to roll again.'
        : 'Tap the dice to roll again.';
    } else if (bonusHasCapture) {
      promptTitle = 'Capture! Roll again.';
      promptSub = 'Tap the dice to roll again.';
    } else {
      promptTitle = 'Bonus roll!';
      promptSub = 'Tap the dice to roll again.';
    }
  } else if (canRoll) {
    promptKicker = 'YOUR TURN';
    promptTitle = 'Your turn.';
    promptSub = lastActionWasForfeit ? 'Three consecutive sixes! Turn forfeited.' : 'Tap the dice to roll';
  } else if (state.phase === 'awaiting_roll' && controlsCurrent) {
    promptKicker = 'YOUR TURN';
    promptTitle = lastActionWasForfeit ? 'Three consecutive sixes! Turn forfeited.' : 'Your turn.';
    promptSub = busy ? 'Resolving the action…' : 'Tap the dice to roll';
  } else if (state.phase === 'awaiting_roll') {
    promptKicker = `${COLOR_LABEL[state.currentColor]} · ${currentPlayer.name}`;
    promptTitle = currentIsAutomated ? `${currentPlayer.name} is rolling…` : `Waiting for ${currentPlayer.name} to roll`;
    if (bonusPending) {
      promptSub = bonusHasArrow
        ? 'Arrow shortcut! Extra turn — rolling again.'
        : bonusHasSix
          ? 'Bonus roll from a 6 — rolling again.'
          : bonusHasCapture
            ? 'Capture bonus — rolling again.'
            : 'Bonus roll — rolling again.';
    } else {
      promptSub = currentIsAutomated ? 'The AI is taking its turn' : 'The dice are coming…';
    }
  } else if (canSelectToken) {
    promptKicker = `YOUR MOVE · ROLLED ${state.dice}`;
    promptTitle = `Move ${state.dice} step${state.dice === 1 ? '' : 's'}`;
    promptSub = moveMeta.hasCapture
      ? 'Capture available — pick a glowing token'
      : moveMeta.hasShortcut
        ? 'Arrow shortcut available — pick a glowing token for an extra turn'
        : moveMeta.hasFinish
          ? 'Finish available — pick a glowing token'
          : state.dice === 6 && state.rules.sixGrantsExtraTurn
            ? 'Rolled a 6 — pick a glowing token, then roll again'
            : moveMeta.hasEnter
              ? 'Unlock a token — pick a glowing token, then roll again'
              : 'Tap a glowing token on the board';
  } else {
    promptKicker = `${COLOR_LABEL[state.currentColor]} · ${currentPlayer.name}`;
    promptTitle = `${currentPlayer.name} is choosing a move`;
    promptSub = currentIsAutomated ? 'The AI is picking its best option' : 'Watch the target rings on the board';
  }

  const coachTip = (() => {
    if (finished) return 'Match complete! Open the results or play again to test what you learned.';
    if (paused) return 'The turn timer is paused while a player reconnects. AI will cover their turns if they do not return in time.';
    if (passOverlay) return 'Pass the device to the next player. The board is hidden until they are ready.';
    const player = currentPlayer;
    if (controllableSet.has(state.currentColor) && !currentIsAutomated) {
      if (state.phase === 'awaiting_roll') {
        if (bonusPending) {
          if (bonusHasArrow) {
            return 'Arrow shortcut bonus! The shortcut dropped your token into its home lane and you get to roll again.';
          }
          if (bonusHasSix) {
            return 'Bonus roll from your 6! Roll again — but three consecutive sixes forfeits the turn.';
          }
          if (bonusHasCapture) {
            return 'Capture bonus! Send another token moving with this free roll.';
          }
        }
        const myTokens = state.tokens.filter((t) => t.color === state.currentColor);
        if (myTokens.every((t) => t.pos < 0)) {
          return state.rules.sixToEnter
            ? 'Roll a 6 to bring a token out of base. A 6 also earns you another roll!'
            : 'Roll the dice to bring a token out of base.';
        }
        if (myTokens.some((t) => t.pos >= 51 && t.pos < 56)) {
          return 'You have a token in the home lane. Roll the exact number to land in the center.';
        }
        return 'Roll the dice. A 6 can release another token or push one closer to home.';
      }
      if (moveMeta.hasFinish && moveMeta.hasCapture) {
        return 'Big choice! You can finish a token or capture an opponent. Check both target rings before deciding.';
      }
      if (moveMeta.hasFinish) {
        return 'Exact roll! Send a glowing token into the center — every finished token helps your team.';
      }
      if (moveMeta.hasCapture) {
        return 'Capture time! Landing on a glowing opponent sends it back to base and earns you another roll.';
      }
      if (moveMeta.hasEnter) {
        const canAdvance = state.legalMoves.some((m) => m.from >= 0);
        return canAdvance
          ? 'Rolled a 6! You can bring a token out of base or advance a token already on the board. Compare the target rings.'
          : 'Rolled a 6! Bring a token out of base and place it on your colored start square.';
      }
      if (moveMeta.hasLaneEntry) {
        return 'You can enter your colored home lane. Tokens in the home lane are safe from capture.';
      }
      if (moveMeta.hasShortcut) {
        return 'Arrow shortcut! Your token lands exactly on your curved arrow square, jumps into the first square of your own home lane, and earns you an extra turn. Target rings show the final resting square.';
      }
      if (state.ruleMode === 'arrow') {
        return `Pick a highlighted token to move ${state.dice}. Target rings show where each token will rest after any arrow shortcuts — safe squares have a star.`;
      }
      return `Pick a highlighted token to move ${state.dice}. Target rings show where each token will land — safe squares have a star.`;
    }
    if (currentIsAutomated) {
      return `${player.name} is thinking. Target rings show every legal move — watch how the AI handles captures, safety and home.`;
    }
    return `Waiting for ${player.name}. Target rings show their legal moves — a × ring means a capture is possible.`;
  })();

  const beginPending = useCallback(() => {
    setPending(true);
    if (pendingTimerRef.current !== null) window.clearTimeout(pendingTimerRef.current);
    pendingTimerRef.current = window.setTimeout(() => {
      setPending(false);
      pendingTimerRef.current = null;
    }, 2600);
  }, []);

  const handleRoll = () => {
    if (!canRoll) return;
    playSfx('click');
    beginPending();
    onRoll();
  };

  const handleTokenClick = (tokenId: string) => {
    if (!canSelectToken || !movableIds.has(tokenId)) return;
    playSfx('click');
    beginPending();
    onMove(tokenId);
  };

  const handleEmote = (emoteId: string) => {
    if (!onEmote) return;
    playSfx('pop');
    onEmote(emoteId);
  };

  const handleCopyCode = async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopiedCode(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      /* ignore clipboard failures */
    }
  };

  const renderPanel = (color: Color, compact = false) => {
    const info = panelInfo(color);
    return (
      <PlayerPanel
        key={color}
        color={color}
        player={info.player}
        tokensHome={info.tokensHome}
        isCurrent={info.isCurrent}
        isViewer={info.isViewer}
        status={info.status}
        statusTone={info.tone}
        timerSeconds={info.isCurrent && timerAvailable ? (paused ? pausedRemainingMs ?? 0 : remainingMs) / 1000 : undefined}
        compact={compact}
        aiLabel={info.aiLabel}
      />
    );
  };

  const emotePanel = onEmote ? <EmotePanel onEmote={handleEmote} events={emotes} disabled={false} /> : null;

  const boardStage = (
    <div className="board-column">
      <div className={cx('board-frame', paused && 'is-paused')}>
        <LudoBoard
          tokens={displayTokens}
          legalMoves={state.phase === 'awaiting_move' ? state.legalMoves : []}
          interactive={canSelectToken}
          onTokenClick={handleTokenClick}
          showTargetHints={showTargetHints && state.phase === 'awaiting_move' && !finished}
          ruleMode={state.ruleMode}
        />
        {boardNotice && (
          <div
            className={cx('shortcut-toast', `shortcut-toast--${boardNotice.tone}`)}
            role="status"
            aria-live="polite"
            data-testid="board-notice"
          >
            {boardNotice.tone === 'arrow' && <ArrowUpRight size={16} />}
            <span>{boardNotice.text}</span>
          </div>
        )}
        {paused && (
          <div className="board-overlay" role="status">
            <span className="board-overlay__icon">
              <WifiOff size={26} />
            </span>
            <strong>Match paused</strong>
            <p>{pausedMessage ?? 'Waiting for a player to reconnect…'}</p>
            <span className="board-overlay__pulse">
              <i />
              <i />
              <i />
            </span>
          </div>
        )}
      </div>
      {emotes.slice(-4).map((emote) => {
        const def = EMOTES.find((e) => e.id === emote.id);
        return (
          <div key={`${emote.ts}-${emote.color}-${emote.id}`} className={`emote-burst emote-burst--${emote.color}`}>
            <span className="emote-burst__emoji">{def?.emoji ?? '✨'}</span>
            <span className="emote-burst__label">
              {emote.name}: {def?.label ?? 'Nice!'}
            </span>
          </div>
        );
      })}
    </div>
  );

  const actionDock = (
    <div
      className={cx(
        'action-dock',
        `action-dock--${state.currentColor}`,
        canRoll && 'is-ready',
        paused && 'is-paused',
        finished && 'is-finished',
      )}
      style={{ ['--turn-color' as string]: COLOR_HEX[state.currentColor] }}
    >
      <button
        type="button"
        className={cx(
          'dice-btn',
          canRoll && 'is-clickable',
          diceRolling && 'is-rolling',
          pending && !animating && 'is-waiting',
        )}
        onClick={handleRoll}
        disabled={!canRoll}
        aria-label={canRoll ? 'Roll the dice' : promptTitle}
        data-testid="roll-button"
      >
        {canRoll && <span className="dice-btn__halo" aria-hidden="true" />}
        <DiceVisual face={finished && !diceFace ? null : diceFace} rolling={diceRolling} accent={COLOR_HEX[state.currentColor]} size="md" />
      </button>

      <div className="action-dock__text">
        <span className="action-dock__kicker">{promptKicker}</span>
        <strong className="action-dock__title">{promptTitle}</strong>
        <span className="action-dock__sub">{promptSub}</span>
      </div>

      {finished ? (
        <button
          type="button"
          className="btn btn--primary btn--sm action-dock__results"
          onClick={() => {
            setShowResult(true);
          }}
        >
          <Trophy size={16} /> Results
        </button>
      ) : (
        timerAvailable &&
        !passOverlay && (
          <div className={cx('turn-timer', timerUrgent && 'is-urgent', paused && 'is-paused')} aria-label={`${timerSecondsLeft} seconds remaining`}>
            <div className="turn-timer__ring">
              <svg viewBox="0 0 44 44" aria-hidden="true">
                <circle cx="22" cy="22" r="18" className="turn-timer__track" />
                <circle
                  cx="22"
                  cy="22"
                  r="18"
                  className="turn-timer__value"
                  strokeDasharray={TIMER_CIRCUMFERENCE}
                  strokeDashoffset={TIMER_CIRCUMFERENCE * (1 - timerFraction)}
                />
              </svg>
              <span>{paused ? 'II' : Math.max(0, timerSecondsLeft)}</span>
            </div>
            <div className="turn-timer__label">
              <span>{paused ? 'Paused' : 'Turn timer'}</span>
              <small>{paused ? 'Clock on hold' : `Auto-play after ${turnSeconds}s`}</small>
            </div>
          </div>
        )
      )}

      {timerAvailable && !finished && (
        <span className="action-dock__progress" aria-hidden="true">
          <i style={{ width: `${timerFraction * 100}%` }} />
        </span>
      )}
    </div>
  );

  const coachBar = coachMode && (
    <div className="coach-bar" role="note">
      <span className="coach-bar__icon">
        <GraduationCap size={17} />
      </span>
      <p>
        <strong>Coach</strong> {coachTip}
      </p>
    </div>
  );

  return (
    <div className={cx('game-page', `game-page--${state.mode}`)}>
      <div className="game-bg" aria-hidden="true">
        <span className="orb orb--red" />
        <span className="orb orb--green" />
        <span className="orb orb--yellow" />
        <span className="orb orb--blue" />
      </div>

      <header className="game-topbar">
        <div className="game-topbar__left">
          <Logo size={36} className="game-topbar__logo" />
          <span className="mode-pill">{modeLabel}</span>
          <span
            className={cx('mode-pill', 'mode-pill--rules', state.ruleMode === 'arrow' && 'mode-pill--arrow')}
            data-testid="rule-mode-pill"
          >
            {state.ruleMode === 'arrow' && <ArrowUpRight size={13} />}
            {RULE_MODE_LABEL[state.ruleMode]} Mode
          </span>
          {roomCode && (
            <button
              type="button"
              className={cx('room-chip', copiedCode && 'is-copied')}
              onClick={handleCopyCode}
              title="Copy room code"
            >
              <span>Room</span>
              <strong>{roomCode}</strong>
              {copiedCode ? <Check size={14} /> : <Copy size={14} />}
            </button>
          )}
        </div>
        <div className="game-topbar__right">
          {onToggleSound && (
            <button
              type="button"
              className="icon-btn icon-btn--glass"
              onClick={onToggleSound}
              aria-label={soundEnabled ? 'Mute sound effects' : 'Unmute sound effects'}
              title={soundEnabled ? 'Sound on' : 'Sound off'}
            >
              {soundEnabled ? <Volume2 size={19} /> : <VolumeX size={19} />}
            </button>
          )}
          <button
            type="button"
            className="icon-btn icon-btn--glass"
            onClick={() => {
              playSfx('click');
              setRulesOpen(true);
            }}
            aria-label="How to play"
            title="How to play"
          >
            <BookOpen size={19} />
          </button>
          <button
            type="button"
            className="btn btn--leave btn--sm"
            onClick={() => setConfirmLeave(true)}
            aria-label="Leave"
            data-testid="leave-button"
          >
            <LogOut size={16} /> <span>Leave</span>
          </button>
        </div>
      </header>

      {compactLayout ? (
        <main className="game-mobile">
          <TeamScoreBar state={state} />
          {coachBar}
          <div className="mobile-players">
            {(['green', 'yellow', 'red', 'blue'] as const).map((color) => renderPanel(color, true))}
          </div>
          {boardStage}
          {actionDock}
          {emotePanel}
        </main>
      ) : (
        <main className="game-layout">
          <aside className="game-side game-side--left">
            {renderPanel('green')}
            {renderPanel('red')}
          </aside>
          <section className="game-center">
            <TeamScoreBar state={state} />
            {coachBar}
            {boardStage}
            {actionDock}
          </section>
          <aside className="game-side game-side--right">
            {renderPanel('yellow')}
            {renderPanel('blue')}
            {emotePanel}
          </aside>
        </main>
      )}

      <GameOverModal
        open={showResult && finished && !passOverlay && !animating && !diceRolling}
        onClose={() => {
          setShowResult(false);
          setResultDismissed(true);
        }}
        state={state}
        viewerColor={viewerColor}
        isOnline={isOnlineMatch}
        seats={seats}
        rematchVotes={rematchVotes}
        roomCode={roomCode}
        onRematch={onRematch}
        onPlayAgain={onPlayAgain}
        onLeave={onLeave}
      />

      <Modal
        open={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        title={finished ? 'Leave this room?' : 'Leave this match?'}
        size="sm"
      >
        <div className="confirm-dialog">
          <p>
            {isOnlineMatch && !finished
              ? 'Your seat stays reserved for a short while so you can reconnect. After a brief grace period, AI will cover your turns so the match can continue.'
              : isOnlineMatch
                ? 'You will leave the room and return to the home screen.'
                : 'Your progress in this match will be lost. Offline modes will still be here when you come back.'}
          </p>
          <div className="confirm-dialog__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setConfirmLeave(false)}>
              Stay
            </button>
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                playSfx('click');
                setConfirmLeave(false);
                onLeave();
              }}
            >
              <LogOut size={16} /> Leave match
            </button>
          </div>
        </div>
      </Modal>

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} ruleMode={state.ruleMode} />

      {passOverlay && !animating && !diceRolling && (
        <PassOverlay
          color={passOverlay.color}
          name={passOverlay.name}
          avatar={passOverlay.avatar}
          onContinue={passOverlay.onContinue}
        />
      )}
    </div>
  );
}
