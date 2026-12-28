import { useCallback, useEffect, useRef, useState } from 'react';
import type { EmoteEvent, ProfileResponse, QueueUpdate, RoomSnapshot, RuleMode, RuleSet } from '@ludo/shared';
import {
  DEFAULT_RULES,
  type ProfileIdentity,
} from '@ludo/shared';
import { WifiOff } from 'lucide-react';
import { FriendsLobby } from './components/FriendsLobby';
import { HomeScreen } from './components/HomeScreen';
import { OfflineGame } from './components/OfflineGame';
import { OfflineSetup, type OfflineMode, type OfflineStartConfig } from './components/OfflineSetup';
import { OnlineGame } from './components/OnlineGame';
import { ProfileModal } from './components/ProfileModal';
import { QueueScreen } from './components/QueueScreen';
import { RulesModal } from './components/RulesModal';
import { SettingsModal } from './components/SettingsModal';
import { Toasts } from './components/Toasts';
import { useToasts } from './hooks/useToasts';
import { syncProfile } from './lib/api';
import { configureAudio, unlockAudio } from './lib/audio';
import { ackErrorMessage, emitAck, getSocket, initSocket } from './lib/socket';
import {
  loadOfflineStats,
  loadProfile,
  loadSessionRoom,
  loadSettings,
  saveProfile,
  saveSessionRoom,
  saveSettings,
  type AppSettings,
  type LocalProfile,
  type OfflineStats,
} from './lib/storage';

type AppScreen = 'home' | 'offline-setup' | 'offline-game' | 'queue' | 'friends';
type ConnectionState = 'connecting' | 'online' | 'offline';

function identityOf(profile: LocalProfile): ProfileIdentity {
  return { id: profile.id, username: profile.username, avatar: profile.avatar };
}

/** Reads `?room=CODE` from the URL (invite links) and removes it so refreshes stay clean. */
function readInviteFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('room');
    if (!raw) return '';
    const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (code) {
      params.delete('room');
      const query = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    }
    return code;
  } catch {
    return '';
  }
}

const INITIAL_INVITE = typeof window !== 'undefined' ? readInviteFromUrl() : '';

export default function App() {
  const [profile, setProfile] = useState<LocalProfile>(() => loadProfile());
  const profileRef = useRef(profile);
  profileRef.current = profile;

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [offlineStats, setOfflineStats] = useState<OfflineStats>(() => loadOfflineStats());
  const [screen, setScreen] = useState<AppScreen>(() => (INITIAL_INVITE ? 'friends' : 'home'));
  const [offlineMode, setOfflineMode] = useState<OfflineMode>('ai');
  const [offlineConfig, setOfflineConfig] = useState<OfflineStartConfig | null>(null);
  const [offlineSession, setOfflineSession] = useState(0);

  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const connectionRef = useRef(connection);
  connectionRef.current = connection;

  const [queue, setQueue] = useState<QueueUpdate | null>(null);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const roomRef = useRef<RoomSnapshot | null>(null);
  const [emotes, setEmotes] = useState<EmoteEvent[]>([]);
  const [inviteCode, setInviteCode] = useState(INITIAL_INVITE);
  const [inviteJoining, setInviteJoining] = useState(() => Boolean(INITIAL_INVITE));
  const inviteHandledRef = useRef(false);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [rejoinCode, setRejoinCode] = useState<string | null>(() => loadSessionRoom());

  const [onlineProfile, setOnlineProfile] = useState<ProfileResponse | null>(null);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);

  const [modals, setModals] = useState({ profile: false, settings: false, rules: false });
  const { toasts, pushToast, dismissToast } = useToasts();

  /* ------------------------------------------------------------ */
  /* Theme, audio, persistence                                      */
  /* ------------------------------------------------------------ */
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', settings.theme === 'light' ? '#f6efe3' : '#16113b');
    saveSettings(settings);
    configureAudio({ sound: settings.sound, music: settings.music });
  }, [settings]);

  // Every screen transition (including entering a match) starts at the top of the page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen, room?.code, room?.status, offlineSession]);

  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const toggleSound = useCallback(() => {
    setSettings((prev) => ({ ...prev, sound: !prev.sound }));
  }, []);

  /* ------------------------------------------------------------ */
  /* Online profile sync                                            */
  /* ------------------------------------------------------------ */
  const refreshOnlineProfile = useCallback(async () => {
    if (connectionRef.current !== 'online') return;
    setOnlineLoading(true);
    try {
      const res = await syncProfile(profileRef.current);
      setOnlineProfile(res);
      setOnlineError(null);
    } catch (error) {
      setOnlineError(error instanceof Error ? error.message : 'Unable to reach the game server.');
    } finally {
      setOnlineLoading(false);
    }
  }, []);

  const applyRoom = useCallback(
    (next: RoomSnapshot) => {
      const prev = roomRef.current;
      const isNewGame = Boolean(
        prev && prev.code === next.code && prev.state && next.state && prev.state.gameId !== next.state.gameId,
      );
      if (!prev || prev.code !== next.code || isNewGame) setEmotes([]);
      roomRef.current = next;
      setServerOffsetMs(next.serverNow - Date.now());
      setRoom(next);
      setQueue(null);
      saveSessionRoom(next.code);
      setRejoinCode(next.code);
      if (next.status === 'finished' && prev?.status !== 'finished') {
        void refreshOnlineProfile();
      }
    },
    [refreshOnlineProfile],
  );

  /* ------------------------------------------------------------ */
  /* Socket lifecycle                                               */
  /* ------------------------------------------------------------ */
  useEffect(() => {
    let socket: ReturnType<typeof initSocket>;
    try {
      socket = initSocket(profile.id);
    } catch {
      setConnection('offline');
      return;
    }

    const handleConnect = () => {
      connectionRef.current = 'online';
      setConnection('online');
      setOnlineError(null);
      void refreshOnlineProfile();
    };
    const handleDisconnect = () => {
      connectionRef.current = 'offline';
      setConnection('offline');
    };
    const handleReconnectAttempt = () => {
      if (connectionRef.current !== 'online') {
        connectionRef.current = 'connecting';
        setConnection('connecting');
      }
    };
    const handleConnectError = () => {
      if (!socket.connected) {
        const next: ConnectionState = socket.active ? 'connecting' : 'offline';
        connectionRef.current = next;
        setConnection(next);
      }
    };
    const handleRoomUpdate = (next: RoomSnapshot) => {
      applyRoom(next);
    };
    const handleRoomRestored = (next: RoomSnapshot) => {
      const wasInRoom = roomRef.current?.code === next.code;
      applyRoom(next);
      if (!wasInRoom) pushToast(`Rejoined room ${next.code}.`, 'success');
    };
    const handleRoomClosed = (payload: { reason?: string }) => {
      roomRef.current = null;
      setRoom(null);
      setEmotes([]);
      saveSessionRoom(null);
      setRejoinCode(null);
      setInviteJoining(false);
      setScreen('home');
      pushToast(payload?.reason || 'The room was closed.', 'info');
      void refreshOnlineProfile();
    };
    const handleEmote = (emote: EmoteEvent) => {
      setEmotes((prev) => [...prev.slice(-11), emote]);
    };
    const handleQueueUpdate = (update: QueueUpdate) => {
      setQueue(update);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    socket.on('room:update', handleRoomUpdate);
    socket.on('room:restored', handleRoomRestored);
    socket.on('room:closed', handleRoomClosed);
    socket.on('match:emote', handleEmote);
    socket.on('queue:update', handleQueueUpdate);

    if (socket.connected) handleConnect();

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.off('room:update', handleRoomUpdate);
      socket.off('room:restored', handleRoomRestored);
      socket.off('room:closed', handleRoomClosed);
      socket.off('match:emote', handleEmote);
      socket.off('queue:update', handleQueueUpdate);
    };
  }, [profile.id, applyRoom, refreshOnlineProfile, pushToast]);

  /* ------------------------------------------------------------ */
  /* Online actions                                                 */
  /* ------------------------------------------------------------ */
  const joinRoom = useCallback(
    async (rawCode: string): Promise<string | null> => {
      const code = rawCode.trim().toUpperCase();
      if (code.length !== 6) return 'Room codes are 6 characters long.';
      if (connectionRef.current !== 'online') return 'You are offline. Reconnecting to the game server…';
      const res = await emitAck<{ room: RoomSnapshot }>('room:join', {
        code,
        profile: identityOf(profileRef.current),
      });
      if (!res.ok) return ackErrorMessage(res);
      applyRoom(res.data.room);
      return null;
    },
    [applyRoom],
  );

  // Follow invite links automatically once the socket is connected.
  useEffect(() => {
    if (connection !== 'online' || !inviteCode || inviteHandledRef.current) return;
    inviteHandledRef.current = true;
    if (roomRef.current) {
      setInviteJoining(false);
      setInviteCode('');
      return;
    }
    setInviteJoining(true);
    void joinRoom(inviteCode).then((error) => {
      setInviteJoining(false);
      if (error) {
        setScreen('friends');
        pushToast(error, 'error');
      } else {
        setInviteCode('');
      }
    });
  }, [connection, inviteCode, joinRoom, pushToast]);

  const cancelInviteJoin = useCallback(() => {
    inviteHandledRef.current = true;
    setInviteJoining(false);
    setInviteCode('');
    setScreen('home');
  }, []);

  const playOnline = useCallback(async () => {
    unlockAudio();
    if (connectionRef.current !== 'online') {
      pushToast('You are offline. Online matchmaking needs a connection — try an offline mode!', 'warning');
      return;
    }
    const res = await emitAck('queue:join', { profile: identityOf(profileRef.current) });
    if (!res.ok) {
      pushToast(ackErrorMessage(res), 'error');
      return;
    }
    setQueue((prev) => prev ?? { count: 1, needed: 4 });
    setScreen('queue');
  }, [pushToast]);

  const cancelQueue = useCallback(async () => {
    await emitAck('queue:leave');
    setQueue(null);
    setScreen('home');
  }, []);

  const createRoom = useCallback(
    async (rules: RuleSet, ruleMode: RuleMode): Promise<string | null> => {
      unlockAudio();
      if (connectionRef.current !== 'online') return 'You are offline. Reconnecting to the game server…';
      const res = await emitAck<{ room: RoomSnapshot }>('room:create', {
        profile: identityOf(profileRef.current),
        rules,
        ruleMode,
      });
      if (!res.ok) return ackErrorMessage(res);
      applyRoom(res.data.room);
      return null;
    },
    [applyRoom],
  );

  const startRoom = useCallback(async (): Promise<string | null> => {
    const res = await emitAck<{ room: RoomSnapshot }>('room:start');
    if (!res.ok) return ackErrorMessage(res);
    applyRoom(res.data.room);
    return null;
  }, [applyRoom]);

  const leaveRoom = useCallback(async () => {
    await emitAck('room:leave');
    roomRef.current = null;
    setRoom(null);
    setEmotes([]);
    saveSessionRoom(null);
    setRejoinCode(null);
    setScreen('home');
    pushToast('You left the room.', 'info');
    void refreshOnlineProfile();
  }, [pushToast, refreshOnlineProfile]);

  const rejoinRoom = useCallback(async () => {
    if (!rejoinCode) return;
    if (connectionRef.current !== 'online') {
      pushToast('You are offline. Reconnecting to the game server…', 'warning');
      return;
    }
    const error = await joinRoom(rejoinCode);
    if (error) {
      saveSessionRoom(null);
      setRejoinCode(null);
      pushToast('That room is no longer available.', 'info');
    }
  }, [rejoinCode, joinRoom, pushToast]);

  /* ------------------------------------------------------------ */
  /* Offline + profile actions                                      */
  /* ------------------------------------------------------------ */
  const openOffline = useCallback((mode: OfflineMode) => {
    unlockAudio();
    setOfflineMode(mode);
    setScreen('offline-setup');
  }, []);

  const startOffline = useCallback((config: OfflineStartConfig) => {
    unlockAudio();
    setOfflineConfig(config);
    setOfflineSession((n) => n + 1);
    setScreen('offline-game');
  }, []);

  const exitOfflineGame = useCallback(() => {
    setOfflineConfig((prev) => {
      if (prev) setOfflineMode(prev.mode);
      return prev;
    });
    setScreen('offline-setup');
  }, []);

  const handleOfflineStats = useCallback((stats: OfflineStats) => {
    setOfflineStats(stats);
  }, []);

  const handleSaveProfile = useCallback(
    async (next: { username: string; avatar: string }) => {
      const updated: LocalProfile = { ...profileRef.current, username: next.username, avatar: next.avatar };
      profileRef.current = updated;
      setProfile(updated);
      saveProfile(updated);
      if (connectionRef.current === 'online') {
        try {
          getSocket().emit('profile:update', next, () => {
            /* fire and forget: REST sync below is authoritative */
          });
        } catch {
          /* ignore */
        }
      }
      try {
        const res = await syncProfile(updated);
        setOnlineProfile(res);
        setOnlineError(null);
      } catch {
        setOnlineError('Unable to sync profile with the server.');
        pushToast('Profile saved on this device. It will sync when you are online.', 'info');
      }
    },
    [pushToast],
  );

  const closeModal = useCallback((key: keyof typeof modals) => {
    setModals((prev) => ({ ...prev, [key]: false }));
  }, []);

  /* ------------------------------------------------------------ */
  /* Render                                                         */
  /* ------------------------------------------------------------ */
  const inOnlineRoom = Boolean(room);
  const isOnlineMatchVisible = Boolean(room && room.status !== 'waiting' && room.state);
  const isOfflineGameVisible = !inOnlineRoom && screen === 'offline-game' && offlineConfig;
  const isWaitingRoomVisible = Boolean(room && room.status === 'waiting');

  return (
    <>
      {isOnlineMatchVisible && room ? (
        <OnlineGame
          room={room}
          profile={profile}
          emotes={emotes}
          settings={settings}
          serverOffsetMs={serverOffsetMs}
          onError={(message) => pushToast(message, 'warning')}
          onLeave={() => void leaveRoom()}
          onToggleSound={toggleSound}
        />
      ) : isOfflineGameVisible && offlineConfig ? (
        <OfflineGame
          key={offlineSession}
          config={offlineConfig}
          profile={profile}
          settings={settings}
          onExit={exitOfflineGame}
          onOfflineStats={handleOfflineStats}
          onToggleSound={toggleSound}
        />
      ) : isWaitingRoomVisible ? (
        <FriendsLobby
          profile={profile}
          room={room}
          connected={connection === 'online'}
          initialCode=""
          joiningCode={null}
          onCreate={createRoom}
          onJoin={joinRoom}
          onStart={startRoom}
          onLeave={leaveRoom}
          onBack={() => setScreen('home')}
          onToast={(message, tone) => pushToast(message, tone ?? 'info')}
        />
      ) : screen === 'offline-setup' ? (
        <OfflineSetup initialMode={offlineMode} profile={profile} onStart={startOffline} onBack={() => setScreen('home')} />
      ) : screen === 'queue' ? (
        <QueueScreen
          profile={profile}
          count={queue?.count ?? 1}
          needed={queue?.needed ?? 4}
          connected={connection === 'online'}
          onCancel={() => void cancelQueue()}
        />
      ) : screen === 'friends' ? (
        <FriendsLobby
          profile={profile}
          room={null}
          connected={connection === 'online'}
          initialCode={inviteCode}
          joiningCode={inviteJoining && inviteCode ? inviteCode : null}
          onCreate={createRoom}
          onJoin={joinRoom}
          onStart={startRoom}
          onLeave={leaveRoom}
          onBack={() => (inviteJoining ? cancelInviteJoin() : setScreen('home'))}
          onToast={(message, tone) => pushToast(message, tone ?? 'info')}
        />
      ) : (
        <HomeScreen
          profile={profile}
          connection={connection}
          queueCount={queue?.count ?? 0}
          onlineProfile={onlineProfile}
          offlineStats={offlineStats}
          rejoinCode={room ? null : rejoinCode}
          onPlayOnline={() => void playOnline()}
          onPlayFriends={() => {
            unlockAudio();
            setScreen('friends');
          }}
          onPlayOffline={() => openOffline('ai')}
          onPractice={() => openOffline('practice')}
          onOpenProfile={() => setModals((prev) => ({ ...prev, profile: true }))}
          onOpenSettings={() => setModals((prev) => ({ ...prev, settings: true }))}
          onOpenRules={() => setModals((prev) => ({ ...prev, rules: true }))}
          onRejoin={() => void rejoinRoom()}
        />
      )}

      {inOnlineRoom && connection !== 'online' && (
        <div className="net-banner" role="status" aria-live="polite">
          <WifiOff size={15} />
          <span>{connection === 'connecting' ? 'Connection lost — reconnecting…' : 'Offline — trying to reach the game server…'}</span>
        </div>
      )}

      <ProfileModal
        open={modals.profile}
        onClose={() => closeModal('profile')}
        profile={profile}
        onSave={handleSaveProfile}
        onlineProfile={onlineProfile}
        onlineLoading={onlineLoading}
        onlineError={onlineError}
        onRefresh={() => void refreshOnlineProfile()}
        offlineStats={offlineStats}
        connected={connection === 'online'}
      />
      <SettingsModal
        open={modals.settings}
        onClose={() => closeModal('settings')}
        settings={settings}
        onChange={(next) => {
          unlockAudio();
          setSettings(next);
        }}
      />
      <RulesModal open={modals.rules} onClose={() => closeModal('rules')} />

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
