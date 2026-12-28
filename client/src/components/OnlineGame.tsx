import { useCallback, useMemo } from 'react';
import { COLOR_LABEL, type Color, type EmoteEvent, type RoomSnapshot } from '@ludo/shared';
import { ackErrorMessage, emitAck } from '../lib/socket';
import { RULE_MODE_LABEL } from '../lib/format';
import type { AppSettings, LocalProfile } from '../lib/storage';
import { GameScreen } from './GameScreen';

interface OnlineGameProps {
  room: RoomSnapshot;
  profile: LocalProfile;
  emotes: EmoteEvent[];
  settings: AppSettings;
  serverOffsetMs: number;
  onError: (message: string) => void;
  onLeave: () => void;
  onToggleSound: () => void;
}

/** Wraps GameScreen for server-authoritative online / private-room matches. */
export function OnlineGame({
  room,
  profile,
  emotes,
  settings,
  serverOffsetMs,
  onError,
  onLeave,
  onToggleSound,
}: OnlineGameProps) {
  const state = room.state;

  const viewerSeat = useMemo(
    () => room.seats.find((seat) => seat && seat.profileId === profile.id) ?? null,
    [room.seats, profile.id],
  );
  const viewerColor: Color | null = viewerSeat?.color ?? null;

  const rematchVotes: Color[] = useMemo(() => {
    const votes: Color[] = [];
    for (const seat of room.seats) {
      if (seat && room.rematchVotes.includes(seat.profileId)) votes.push(seat.color);
    }
    return votes;
  }, [room.seats, room.rematchVotes]);

  const pausedMessage = useMemo(() => {
    if (!room.paused) return null;
    const names = room.pausedBy.map((color) => {
      const seat = room.seats.find((s) => s?.color === color);
      return seat ? `${seat.name} (${COLOR_LABEL[color]})` : COLOR_LABEL[color];
    });
    const base =
      names.length > 0
        ? `Waiting for ${names.join(' & ')} to reconnect…`
        : 'Waiting for a disconnected player to reconnect…';
    if (room.reconnectRemainingMs !== null && room.reconnectRemainingMs > 0) {
      return `${base} AI takes over in ${Math.ceil(room.reconnectRemainingMs / 1000)}s if they don't return.`;
    }
    return `${base} AI is covering their turns until they return.`;
  }, [room.paused, room.pausedBy, room.seats, room.reconnectRemainingMs]);

  const send = useCallback(
    async (event: 'match:roll' | 'match:move' | 'match:emote' | 'match:rematch', payload?: unknown) => {
      const res = await emitAck(event, payload ?? {});
      if (!res.ok) onError(ackErrorMessage(res));
    },
    [onError],
  );

  if (!state) return null;

  const modeLabel =
    room.mode === 'private'
      ? `Private Room · ${RULE_MODE_LABEL[room.ruleMode ?? state.ruleMode]}`
      : `Online 2v2 · ${RULE_MODE_LABEL[state.ruleMode]}`;

  return (
    <GameScreen
      state={state}
      modeLabel={modeLabel}
      roomCode={room.code}
      viewerColor={viewerColor}
      viewerProfileId={profile.id}
      controllableColors={viewerColor ? [viewerColor] : []}
      seats={room.seats}
      turnDeadline={room.turnDeadline}
      turnSeconds={room.turnSeconds}
      paused={room.paused}
      pausedMessage={pausedMessage}
      pausedRemainingMs={room.pausedRemainingMs}
      serverOffsetMs={serverOffsetMs}
      rematchVotes={rematchVotes}
      onRoll={() => void send('match:roll')}
      onMove={(tokenId) => void send('match:move', { tokenId })}
      onLeave={onLeave}
      onRematch={() => void send('match:rematch')}
      onEmote={(emoteId) => void send('match:emote', { id: emoteId })}
      emotes={emotes}
      showTargetHints={settings.hints}
      soundEnabled={settings.sound}
      onToggleSound={onToggleSound}
    />
  );
}
