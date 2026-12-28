import 'dotenv/config';
import { createGameServer } from './server';
import { MemoryStore, type GameStore } from './store';
import { PostgresStore } from './postgres';

const log = (message: string) => console.log(`[ludo-server] ${message}`);

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const PORT = numberFromEnv('PORT', 4000);
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const TURN_SECONDS = numberFromEnv('TURN_SECONDS', 30);
const RECONNECT_GRACE_SECONDS = numberFromEnv('RECONNECT_GRACE_SECONDS', 30);
const DATABASE_URL = process.env.DATABASE_URL?.trim();
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN?.trim();

async function createStore(): Promise<GameStore> {
  if (DATABASE_URL) {
    const postgres = new PostgresStore(DATABASE_URL);
    try {
      await postgres.init();
      log('Connected to PostgreSQL.');
      return postgres;
    } catch (error) {
      log(
        `PostgreSQL unavailable (${error instanceof Error ? error.message : String(error)}). Falling back to in-memory storage.`,
      );
      try {
        await postgres.close();
      } catch {
        /* ignore */
      }
    }
  } else {
    log('DATABASE_URL not set — using in-memory storage (profiles and history reset on restart).');
  }
  const memory = new MemoryStore();
  await memory.init();
  return memory;
}

async function main(): Promise<void> {
  const store = await createStore();
  const server = createGameServer({
    store,
    turnSeconds: TURN_SECONDS,
    graceSeconds: RECONNECT_GRACE_SECONDS,
    corsOrigin: CLIENT_ORIGIN ? CLIENT_ORIGIN.split(',').map((origin) => origin.trim()) : true,
    log,
  });

  const { url } = await server.listen(PORT, HOST);
  log(
    `Ludo Nova server listening on ${url} (storage: ${store.kind}, turn: ${TURN_SECONDS}s, reconnect grace: ${RECONNECT_GRACE_SECONDS}s)`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`${signal} received — shutting down.`);
    try {
      await server.close();
      await store.close();
    } catch (error) {
      log(`Shutdown error: ${String(error)}`);
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[ludo-server] Fatal startup error:', error);
  process.exit(1);
});
