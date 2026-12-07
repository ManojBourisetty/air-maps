import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

/**
 * Vercel Function entry. Vercel has no long-lived processes or WebSockets, so the engine lives in the function
 * instance (reused between requests while warm), advances on each request, and the web app polls /api/snapshot.
 * Authorizations are kept in /tmp (ephemeral) — use the container deployment for durable storage.
 */
process.env.AIRPORTS_FILE ??= fileURLToPath(new URL('./airports.json', import.meta.url));
process.env.DATABASE_PATH ??= '/tmp/airmaps.db';
process.env.OFFICIAL_DATA_DIR ??= fileURLToPath(new URL('./official-data', import.meta.url));

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
let ready: Promise<{ handle: Handler; tick: () => void }> | undefined;

async function boot() {
  const [{ createApp }, { LiveEngine }, { loadConfig }, { interUssConfigFromEnv }, { AuthorizationService }] = await Promise.all([
    import('./app.ts'), import('./engine.ts'), import('./config.ts'), import('./authorization/interuss.ts'), import('./authorization/service.ts'),
  ]);
  const cfg = loadConfig();
  const utm = interUssConfigFromEnv();
  const engine = new LiveEngine({ regions: cfg.regions, dataMode: cfg.dataMode });
  let authorizations;
  try {
    const { Store } = await import('./db.ts');
    authorizations = new AuthorizationService(engine, new Store(process.env.DATABASE_PATH), utm);
  } catch (e) {
    console.warn('[vercel] authorization storage unavailable', (e as Error).message);
  }
  engine.start();
  engine.tick();
  let last = Date.now();
  const handle = createApp(engine, { authorizations, corsOrigin: cfg.corsOrigin, rateLimitPerMin: cfg.rateLimitPerMin, trustProxy: true });
  return {
    handle,
    tick: () => {
      if (Date.now() - last < cfg.tickMs) return;
      last = Date.now();
      engine.tick();
    },
  };
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  ready ??= boot();
  const app = await ready;
  try {
    app.tick();
  } catch (e) {
    console.error('[vercel] tick failed', (e as Error).message);
  }
  await app.handle(req, res);
}
