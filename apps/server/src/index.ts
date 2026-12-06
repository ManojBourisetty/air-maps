import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { world } from '@air-maps/core';
import { createApp } from './app.ts';
import { LiveEngine } from './engine.ts';
import { OpenSkySource } from './sources/opensky.ts';
import type { TrafficSource } from './sources/types.ts';

const PORT = Number(process.env.PORT ?? 8787);
const TICK_MS = Number(process.env.TICK_MS ?? 1000);
const here = dirname(fileURLToPath(import.meta.url));
const staticDir = resolve(here, '../../web/dist');

// Real ADS-B for selected regions: OPENSKY_REGIONS=bay-area,london (OpenSky: non-commercial use only).
const extraSources: Record<string, TrafficSource[]> = {};
for (const id of (process.env.OPENSKY_REGIONS ?? (process.env.OPENSKY_ENABLED === '1' ? 'bay-area' : '')).split(',').filter(Boolean)) {
  const r = world.REGION_BY_ID.get(id);
  if (r) extraSources[id] = [new OpenSkySource(r.region.bounds)];
}
const regions = process.env.REGIONS?.split(',').filter(Boolean);
const engine = new LiveEngine({ extraSources, regions });
engine.start();

const server = createServer(createApp(engine, { staticDir }));
const wss = new WebSocketServer({ server, path: '/live' });
/** Each client subscribes to one region (or null = world view). */
const clients = new Map<WebSocket, string | null>();

wss.on('connection', (ws, req) => {
  const initial = new URL(req.url ?? '/live', 'http://x').searchParams.get('region');
  const region = initial && engine.region(initial) ? initial : initial === 'world' ? null : 'bay-area';
  clients.set(ws, region);
  ws.send(JSON.stringify(engine.snapshot(region)));
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg?.type === 'subscribe') {
        const next = msg.region && engine.region(msg.region) ? msg.region : null;
        clients.set(ws, next);
        ws.send(JSON.stringify(engine.snapshot(next)));
      }
    } catch {
      // ignore malformed messages
    }
  });
  ws.on('close', () => clients.delete(ws));
});

setInterval(() => {
  engine.tick();
  const cache = new Map<string | null, string>();
  for (const [ws, region] of clients) {
    if (ws.readyState !== ws.OPEN) continue;
    if (!cache.has(region)) cache.set(region, JSON.stringify(engine.snapshot(region)));
    ws.send(cache.get(region)!);
  }
}, TICK_MS);

server.listen(PORT, () => {
  console.log(`Air Maps server on http://localhost:${PORT}  (live feed ws://localhost:${PORT}/live)`);
  console.log(`Regions: ${[...engine.regions.keys()].join(', ')}`);
});
