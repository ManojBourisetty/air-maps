import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { world } from '@air-maps/core';
import { createApp } from './app.ts';
import { interUssConfigFromEnv } from './authorization/interuss.ts';
import { AuthorizationService } from './authorization/service.ts';
import { loadConfig } from './config.ts';
import { Store } from './db.ts';
import { LiveEngine } from './engine.ts';
import { log } from './log.ts';
import { RemoteIdNetworkSource, RidServiceProvider } from './live/remoteid.ts';
import { randomUUID } from 'node:crypto';
import { OpenSkySource } from './sources/opensky.ts';
import type { TrafficSource } from './sources/types.ts';

const cfg = loadConfig();
const staticDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/dist');

// Optional extra ADS-B from OpenSky (non-commercial licence) for selected regions.
const extraSources: Record<string, TrafficSource[]> = {};
for (const id of cfg.openskyRegions) {
  const r = world.REGION_BY_ID.get(id);
  if (r) extraSources[id] = [new OpenSkySource(r.region.bounds)];
}

const utm = interUssConfigFromEnv();
// Network Remote ID (ASTM F3411) uses the same DSS pool and OAuth server as strategic coordination.
const remoteId = utm && process.env.REMOTE_ID !== '0' ? new RemoteIdNetworkSource(utm) : undefined;
const engine = new LiveEngine({ extraSources, regions: cfg.regions, dataMode: cfg.dataMode, remoteId });
const store = new Store(cfg.databasePath);
// Publish our users' own drone flights as a Remote ID Service Provider.
const ridServiceProvider = utm
  ? new RidServiceProvider(utm, () => [...engine.regions.values()].flatMap((r) => r.snapshot().tracks.filter((t) => t.isOwnship && t.vehicle === 'drone')))
  : undefined;
const isaId = randomUUID();
const ridSync = ridServiceProvider
  ? setInterval(() => ridServiceProvider.sync(isaId).catch((e) => log.warn('remote id sync failed', { error: (e as Error).message })), 10_000)
  : undefined;
const authorizations = new AuthorizationService(engine, store, utm);
engine.start();

const server = createServer(createApp(engine, { staticDir, authorizations, ridServiceProvider, corsOrigin: cfg.corsOrigin, rateLimitPerMin: cfg.rateLimitPerMin, trustProxy: cfg.trustProxy }));
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
const wss = new WebSocketServer({ server, path: '/live', maxPayload: 4096 });
/** Each client subscribes to one region (or null = world view). */
const clients = new Map<WebSocket, { region: string | null; alive: boolean }>();

wss.on('connection', (ws, req) => {
  const initial = new URL(req.url ?? '/live', 'http://x').searchParams.get('region');
  const region = initial && engine.region(initial) ? initial : initial === 'world' ? null : (engine.regions.keys().next().value ?? null);
  clients.set(ws, { region, alive: true });
  ws.send(JSON.stringify(engine.snapshot(region)));
  ws.on('pong', () => {
    const c = clients.get(ws);
    if (c) c.alive = true;
  });
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg?.type === 'subscribe') {
        const next = msg.region && engine.region(msg.region) ? msg.region : null;
        clients.set(ws, { region: next, alive: true });
        ws.send(JSON.stringify(engine.snapshot(next)));
      }
    } catch {
      // ignore malformed messages
    }
  });
  ws.on('close', () => clients.delete(ws));
});

const ticker = setInterval(() => {
  try {
    engine.tick();
  } catch (e) {
    log.error('tick failed', { error: (e as Error).message });
    return;
  }
  const cache = new Map<string | null, string>();
  for (const [ws, c] of clients) {
    if (ws.readyState !== ws.OPEN || ws.bufferedAmount > 4_000_000) continue; // skip slow consumers
    if (!cache.has(c.region)) cache.set(c.region, JSON.stringify(engine.snapshot(c.region)));
    ws.send(cache.get(c.region)!);
  }
}, cfg.tickMs);

// Drop dead connections (mobile networks) every 30 s.
const heartbeat = setInterval(() => {
  for (const [ws, c] of clients) {
    if (!c.alive) {
      ws.terminate();
      clients.delete(ws);
      continue;
    }
    c.alive = false;
    ws.ping();
  }
}, 30_000);

server.listen(cfg.port, () => {
  log.info('Air Maps server started', {
    url: `http://localhost:${cfg.port}`, live: `ws://localhost:${cfg.port}/live`, dataMode: cfg.dataMode,
    regions: [...engine.regions.keys()], utm: utm ? new URL(utm.dssUrl).host : 'not configured', database: cfg.databasePath, officialImports: engine.officialImports, openAip: process.env.OPENAIP_API_KEY ? 'configured' : 'no key (non-US airspace unverified)',
  });
});

// Graceful shutdown for containers / orchestrators.
let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info('shutting down', { signal });
  clearInterval(ticker);
  clearInterval(heartbeat);
  clearInterval(ridSync);
  for (const ws of clients.keys()) ws.close(1001, 'Server restarting');
  engine.stop();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => log.error('unhandled rejection', { error: String(e) }));
