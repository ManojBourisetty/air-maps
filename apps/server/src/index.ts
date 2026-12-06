import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { bayArea } from '@air-maps/core';
import { createApp } from './app.ts';
import { LiveEngine } from './engine.ts';
import { OpenSkySource } from './sources/opensky.ts';

const PORT = Number(process.env.PORT ?? 8787);
const TICK_MS = Number(process.env.TICK_MS ?? 1000);
const here = dirname(fileURLToPath(import.meta.url));
const staticDir = resolve(here, '../../web/dist');

const extraSources = process.env.OPENSKY_ENABLED === '1' ? [new OpenSkySource(bayArea.REGION.bounds)] : [];
const engine = new LiveEngine({ extraSources });
engine.start();

const server = createServer(createApp(engine, { staticDir }));
const wss = new WebSocketServer({ server, path: '/live' });
const clients = new Set<WebSocket>();

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.send(JSON.stringify(engine.snapshot()));
  ws.on('close', () => clients.delete(ws));
});

setInterval(() => {
  const msg = JSON.stringify(engine.tick());
  for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(msg);
}, TICK_MS);

server.listen(PORT, () => {
  console.log(`Air Maps server on http://localhost:${PORT}  (live feed ws://localhost:${PORT}/live)`);
  console.log(`Sources: ${engine.sources.map((s) => s.label).join(', ')}`);
});
