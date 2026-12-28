import { io, type Socket } from 'socket.io-client';
import type {
  AckResponse,
  EmoteEvent,
  ProfileIdentity,
  QueueUpdate,
  RoomSnapshot,
  RuleSet,
} from '@ludo/shared';

export interface CreateRoomPayload {
  profile: ProfileIdentity;
  rules?: Partial<RuleSet>;
}

export interface JoinRoomPayload {
  code: string;
  profile: ProfileIdentity;
}

export interface ProfileUpdatePayload {
  username: string;
  avatar: string;
}

export interface QueueJoinPayload {
  profile: ProfileIdentity;
}

export interface RoomClosedPayload {
  reason: string;
}

let socket: Socket | null = null;
let currentProfileId: string | null = null;

/**
 * Returns the singleton Socket.IO connection, creating it with the device profile id.
 * A fresh socket automatically reclaims an active seat server-side (reconnect flow).
 */
export function initSocket(profileId: string): Socket {
  if (!socket) {
    currentProfileId = profileId;
    socket = io({
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 3500,
      timeout: 8000,
      auth: { profileId },
    });
  } else if (currentProfileId !== profileId) {
    currentProfileId = profileId;
    socket.auth = { profileId };
    socket.disconnect();
    socket.connect();
  }
  return socket;
}

export function getSocket(): Socket {
  if (!socket) throw new Error('Socket has not been initialised yet.');
  return socket;
}

export function isSocketReady(): boolean {
  return Boolean(socket?.connected);
}

/** Promise wrapper around Socket.IO acknowledgements with a safe timeout. */
export function emitAck<T = unknown>(event: string, payload: unknown = {}): Promise<AckResponse<T>> {
  return new Promise((resolve) => {
    if (!socket || !socket.connected) {
      resolve({ ok: false, error: { code: 'OFFLINE', message: 'You are offline. Reconnecting to the game server…' } });
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, error: { code: 'TIMEOUT', message: 'The game server took too long to respond. Please try again.' } });
    }, 7000);
    socket.timeout(6500).emit(event, payload, (err: Error | null, response: AckResponse<T>) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (err) {
        resolve({ ok: false, error: { code: 'TIMEOUT', message: 'The game server took too long to respond. Please try again.' } });
      } else if (!response) {
        resolve({ ok: false, error: { code: 'NO_RESPONSE', message: 'Unexpected empty response from the server.' } });
      } else {
        resolve(response);
      }
    });
  });
}

export function ackErrorMessage(response: { error?: { message?: string } }): string {
  return response.error?.message ?? 'Something went wrong. Please try again.';
}

export interface ServerEvents {
  'room:update': (room: RoomSnapshot) => void;
  'room:restored': (room: RoomSnapshot) => void;
  'room:closed': (payload: RoomClosedPayload) => void;
  'match:emote': (emote: EmoteEvent) => void;
  'queue:update': (update: QueueUpdate) => void;
}
