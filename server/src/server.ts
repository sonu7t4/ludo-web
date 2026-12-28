import { createServer, type Server as HttpServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { Server as IOServer, type Socket } from 'socket.io';
import type { ProfileIdentity, ProfileResponse, RuleSet } from '@ludo/shared';
import { RoomError, RoomManager, type RoomManagerOptions } from './roomManager';
import { isValidProfileId, normalizeAvatar, normalizeUsername, type GameStore } from './store';

export interface GameServerOptions extends RoomManagerOptions {
  store: GameStore;
  serveClient?: boolean;
  clientDistPath?: string;
  corsOrigin?: string | string[] | boolean;
  log?: (message: string) => void;
}

export interface GameServer {
  app: express.Express;
  httpServer: HttpServer;
  io: IOServer;
  manager: RoomManager;
  store: GameStore;
  listen(port?: number, host?: string): Promise<{ port: number; url: string }>;
  close(): Promise<void>;
}

type AckResult = { ok: true; data?: unknown } | { ok: false; error: { code: string; message: string } };
type Ack = (response: AckResult) => void;

function defaultClientDist(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '../../client/dist');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Builds the HTTP + Socket.IO game server around a store and a RoomManager.
 * Exported separately from `index.ts` so tests can boot ephemeral instances.
 */
export function createGameServer(options: GameServerOptions): GameServer {
  const log = options.log ?? (() => undefined);
  const store = options.store;
  const manager = new RoomManager(store, { ...options, log });

  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: options.corsOrigin ?? true }));
  app.use(express.json({ limit: '32kb' }));

  /* ---------------------------------------------------------------- */
  /* REST API                                                          */
  /* ---------------------------------------------------------------- */
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storage: store.kind,
      queue: manager.queueSnapshot().count,
      rooms: manager.roomCount(),
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.put('/api/profiles/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id;
      if (!isValidProfileId(id)) {
        res.status(400).json({ error: 'Profile id must be 6–64 characters of letters, digits, - or _.' });
        return;
      }
      const body = isRecord(req.body) ? req.body : {};
      const profile: ProfileResponse = await store.upsertProfile({
        id,
        username: normalizeUsername(body.username),
        avatar: normalizeAvatar(body.avatar),
      });
      res.json(profile);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/profiles/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = req.params.id;
      if (!isValidProfileId(id)) {
        res.status(400).json({ error: 'Profile id must be 6–64 characters of letters, digits, - or _.' });
        return;
      }
      const profile = await store.getProfile(id);
      if (!profile) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }
      res.json(profile);
    } catch (error) {
      next(error);
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  /* ---------------------------------------------------------------- */
  /* Built client (single-origin production hosting)                   */
  /* ---------------------------------------------------------------- */
  const distPath = options.clientDistPath ?? defaultClientDist();
  const indexHtml = path.join(distPath, 'index.html');
  const serveClient = options.serveClient !== false && existsSync(indexHtml);
  if (serveClient) {
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.sendFile(indexHtml);
    });
  }

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const rawStatus = (error as { status?: unknown } | null)?.status;
    const clientError = typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 500;
    log(`HTTP error: ${error instanceof Error ? error.message : String(error)}`);
    if (clientError) {
      res.status(rawStatus as number).json({ error: 'Invalid request body.' });
      return;
    }
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  /* ---------------------------------------------------------------- */
  /* Socket.IO                                                         */
  /* ---------------------------------------------------------------- */
  const httpServer = createServer(app);
  const io = new IOServer(httpServer, {
    cors: { origin: options.corsOrigin ?? true },
    serveClient: false,
    pingInterval: 8000,
    pingTimeout: 7000,
    maxHttpBufferSize: 64 * 1024,
  });

  /** Every live socket authenticated as a given profile (multiple tabs supported). */
  const profileSockets = new Map<string, Set<Socket>>();

  io.use((socket, next) => {
    const auth = isRecord(socket.handshake.auth) ? socket.handshake.auth : {};
    const profileId = auth.profileId;
    if (!isValidProfileId(profileId)) {
      next(new Error('PROFILE_REQUIRED'));
      return;
    }
    socket.data.profileId = profileId;
    next();
  });

  manager.setTransport({
    emitToProfile: (profileId, event, payload) => {
      const sockets = profileSockets.get(profileId);
      if (!sockets) return;
      for (const socket of sockets) socket.emit(event, payload);
    },
    broadcastQueue: (update) => {
      io.emit('queue:update', update);
    },
  });

  const identityFrom = (profileId: string, raw: unknown): ProfileIdentity => {
    const source = isRecord(raw) ? raw : {};
    return {
      id: profileId,
      username: normalizeUsername(source.username),
      avatar: normalizeAvatar(source.avatar),
    };
  };

  const reply = (respond: Ack | undefined, payload: AckResult): void => {
    if (typeof respond === 'function') respond(payload);
  };

  const fail = (respond: Ack | undefined, error: unknown): void => {
    if (error instanceof RoomError) {
      reply(respond, { ok: false, error: { code: error.code, message: error.message } });
      return;
    }
    log(`Socket handler error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    reply(respond, {
      ok: false,
      error: { code: 'INTERNAL', message: 'Something went wrong on the server. Please try again.' },
    });
  };

  io.on('connection', (socket: Socket) => {
    const profileId = socket.data.profileId as string;

    let sockets = profileSockets.get(profileId);
    if (!sockets) {
      sockets = new Set<Socket>();
      profileSockets.set(profileId, sockets);
    }
    sockets.add(socket);

    // Reclaim any reserved seat for this profile (reconnect recovery) and inform only this socket.
    try {
      manager.restoreForProfile(profileId, (room) => {
        socket.emit('room:restored', room);
      });
    } catch (error) {
      log(`restoreForProfile failed: ${String(error)}`);
    }
    socket.emit('queue:update', manager.queueSnapshot());

    /** Wraps a handler with payload/ack normalisation and error mapping. */
    const on = (
      event: string,
      handler: (payload: Record<string, unknown>, respond?: Ack) => void | Promise<void>,
    ): void => {
      socket.on(event, (rawPayload: unknown, rawRespond?: unknown) => {
        let payload: Record<string, unknown> = {};
        let respond: Ack | undefined;
        if (typeof rawPayload === 'function') {
          respond = rawPayload as Ack;
        } else {
          payload = isRecord(rawPayload) ? rawPayload : {};
          if (typeof rawRespond === 'function') respond = rawRespond as Ack;
        }
        Promise.resolve()
          .then(() => handler(payload, respond))
          .catch((error) => fail(respond, error));
      });
    };

    /** Like `on` but sends `{ ok: true, data }` on success. */
    const onData = (
      event: string,
      handler: (payload: Record<string, unknown>) => unknown | Promise<unknown>,
    ): void => {
      on(event, async (payload, respond) => {
        try {
          const data = await handler(payload);
          if (data === undefined) reply(respond, { ok: true });
          else reply(respond, { ok: true, data });
        } catch (error) {
          fail(respond, error);
        }
      });
    };

    onData('profile:update', async (payload) => {
      const saved = await store.upsertProfile({
        id: profileId,
        username: normalizeUsername(payload.username),
        avatar: normalizeAvatar(payload.avatar),
      });
      const identity = await manager.updateProfile(profileId, {
        username: saved.username,
        avatar: saved.avatar,
      });
      return { profile: identity };
    });

    onData('queue:join', (payload) => {
      const identity = identityFrom(profileId, payload.profile);
      const result = manager.joinQueue(identity);
      if (!result.started) socket.emit('queue:update', manager.queueSnapshot());
      return undefined;
    });

    onData('queue:leave', () => {
      manager.leaveQueue(profileId);
      return undefined;
    });

    onData('room:create', (payload) => {
      const identity = identityFrom(profileId, payload.profile);
      const rules = isRecord(payload.rules) ? (payload.rules as Partial<RuleSet>) : undefined;
      // Never trust the client: unknown / invalid values fall back to Classic.
      const ruleMode = typeof payload.ruleMode === 'string' ? payload.ruleMode : undefined;
      const room = manager.createRoom(identity, rules, ruleMode);
      return { room };
    });

    onData('room:join', (payload) => {
      const identity = identityFrom(profileId, payload.profile);
      const code = typeof payload.code === 'string' ? payload.code : '';
      const room = manager.joinRoom(identity, code);
      return { room };
    });

    onData('room:start', () => {
      const room = manager.startRoom(profileId);
      return { room };
    });

    onData('room:leave', () => {
      manager.leaveRoom(profileId);
      return undefined;
    });

    onData('match:roll', async () => {
      await manager.handleRoll(profileId);
      return undefined;
    });

    onData('match:move', async (payload) => {
      await manager.handleMove(profileId, payload.tokenId);
      return undefined;
    });

    onData('match:emote', (payload) => {
      manager.handleEmote(profileId, payload.id);
      return undefined;
    });

    onData('match:rematch', async () => {
      await manager.handleRematch(profileId);
      return undefined;
    });

    socket.on('disconnect', () => {
      const set = profileSockets.get(profileId);
      if (!set) return;
      set.delete(socket);
      if (set.size === 0) {
        profileSockets.delete(profileId);
        try {
          manager.handleProfileOffline(profileId);
        } catch (error) {
          log(`handleProfileOffline failed: ${String(error)}`);
        }
      }
    });
  });

  /* ---------------------------------------------------------------- */
  /* Lifecycle                                                         */
  /* ---------------------------------------------------------------- */
  let closing: Promise<void> | null = null;

  const listen = (port = 0, host = '127.0.0.1'): Promise<{ port: number; url: string }> =>
    new Promise((resolve, reject) => {
      const onError = (error: Error) => {
        httpServer.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        httpServer.off('error', onError);
        const address = httpServer.address();
        const actualPort = typeof address === 'object' && address ? address.port : port;
        resolve({ port: actualPort, url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${actualPort}` });
      };
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(port, host);
    });

  const close = (): Promise<void> => {
    if (closing) return closing;
    closing = (async () => {
      manager.close();
      for (const set of profileSockets.values()) {
        for (const socket of set) {
          try {
            socket.disconnect(true);
          } catch {
            /* ignore */
          }
        }
      }
      profileSockets.clear();
      await new Promise<void>((resolve) => {
        try {
          io.close(() => resolve());
        } catch {
          resolve();
        }
      });
      if (httpServer.listening) {
        await new Promise<void>((resolve) => {
          httpServer.close(() => resolve());
        });
      }
    })();
    return closing;
  };

  return { app, httpServer, io, manager, store, listen, close };
}
