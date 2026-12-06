// @verifies SR-2 H2
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { LiveEngine } from '../src/engine.ts';
import {
  parseBroadcastRid, parseRidFlight, parseTelemetry, RemoteIdNetworkSource, RidServiceProvider, ridVehicle, viewDiagonalKm,
} from '../src/live/remoteid.ts';

const NOW = Date.parse('2026-12-06T20:00:00Z');

describe('Remote ID and operator telemetry parsing', () => {
  it('maps F3411 UA types', () => {
    expect(ridVehicle('Helicopter')).toBe('drone'); // "Helicopter or multirotor" UAS
    expect(ridVehicle('FreeBalloon')).toBe('balloon');
    expect(ridVehicle(undefined)).toBe('drone');
  });

  it('parses a network RID flight (rid/v2) and drops ground / stale ones', () => {
    const f = { id: 'abc123', aircraft_type: 'Helicopter', current_state: { timestamp: { value: new Date(NOW - 2000).toISOString() }, operational_status: 'Airborne', position: { lat: 37.7, lng: -122.4, alt: 120 }, track: 90, speed: 10, vertical_speed: 1 } };
    const t = parseRidFlight(f, 'sp.example', NOW)!;
    expect(t).toMatchObject({ vehicle: 'drone', source: 'remote-id', trust: 'cooperative', altFt: 394, groundSpeedKt: 19, headingDeg: 90 });
    expect(parseRidFlight({ ...f, current_state: { ...f.current_state, operational_status: 'Ground' } }, 'sp', NOW)).toBeNull();
    expect(parseRidFlight({ ...f, current_state: { ...f.current_state, timestamp: { value: new Date(NOW - 120_000).toISOString() } } }, 'sp', NOW)).toBeNull();
  });

  it('parses decoded broadcast RID (OpenDroneID fields) as unverified', () => {
    const t = parseBroadcastRid({ basicId: { uasId: '1596F3XYZ0001', uaType: 2 }, location: { latitude: 37.78, longitude: -122.41, altitudeGeo: 80, direction: 180, speedHorizontal: 5, status: 2 } }, 'rx-sf-01', NOW)!;
    expect(t).toMatchObject({ id: 'brid-1596F3XYZ0001', vehicle: 'drone', trust: 'unverified', origin: 'receiver:rx-sf-01', altFt: 262 });
    expect(parseBroadcastRid({ basicId: { uasId: 'x' }, location: { latitude: 99, longitude: 0 } }, 'rx', NOW)).toBeNull();
    expect(parseBroadcastRid({ basicId: { uasId: 'x' }, location: { latitude: 1, longitude: 1, status: 1 } }, 'rx', NOW)).toBeNull(); // on ground
  });

  it('parses operator telemetry and rejects bad or stale data', () => {
    const ok = parseTelemetry({ id: 'N542JA', vehicle: 'evtol', lat: 25.25, lon: 55.36, altFt: 1500, speedKt: 110, timestamp: NOW - 1000 }, 'acme-air', NOW)!;
    expect(ok).toMatchObject({ id: 'op-acme-air-N542JA', vehicle: 'evtol', trust: 'authenticated', source: 'utm' });
    expect(parseTelemetry({ id: 'x', vehicle: 'rocket' as any, lat: 0, lon: 0, altFt: 0 }, 'a', NOW)).toBeNull();
    expect(parseTelemetry({ id: 'x', vehicle: 'drone', lat: 0, lon: 0, altFt: 0, timestamp: NOW - 120_000 }, 'a', NOW)).toBeNull();
  });

  it('enforces the F3411 7 km display-area limit', () => {
    const net = new RemoteIdNetworkSource({ dssUrl: 'http://dss', authUrl: 'http://auth', authMode: 'dummy' });
    expect(viewDiagonalKm([37.77, -122.42, 37.79, -122.40])).toBeLessThan(3);
    expect(net.requestView([37.77, -122.42, 37.79, -122.40])).toBe(true);
    expect(net.requestView([37.0, -123.0, 38.0, -122.0])).toBe(false);
  });
});

describe('ingest API and real-data precedence', () => {
  let server: Server;
  let base: string;
  const engine = new LiveEngine({ regions: ['dubai'], dataMode: 'hybrid', airspace: null, terrain: null, adsbFactory: () => ({ id: 'adsb', label: 'x', start() {}, stop() {}, tracks: () => [], status: () => 'ok' as const }) });
  beforeAll(async () => {
    engine.region('dubai')!.simulator.start();
    server = createServer(createApp(engine, { ingestKeys: { 'acme-air': 'k'.repeat(24) } }));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());
  const post = (path: string, body: unknown, key?: string) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) }, body: JSON.stringify(body) });

  it('rejects unauthenticated ingest', async () => {
    expect((await post('/api/ingest/telemetry', { tracks: [] })).status).toBe(401);
    expect((await post('/api/ingest/telemetry', { tracks: [] }, 'wrong-key-wrong-key-wrong')).status).toBe(401);
  });

  it('real air-taxi telemetry appears in the region and replaces simulated air taxis', async () => {
    const r = engine.region('dubai')!;
    for (let i = 0; i < 20; i++) r.tick();
    expect(r.snapshot().tracks.some((t) => t.vehicle === 'evtol' && t.source === 'sim')).toBe(true);
    const res = await post('/api/ingest/telemetry', { tracks: [{ id: 'A1', callsign: 'ACM001', vehicle: 'evtol', lat: 25.2, lon: 55.3, altFt: 1500, headingDeg: 45, speedKt: 100, timestamp: Date.now() }] }, 'k'.repeat(24));
    expect(await res.json()).toEqual({ accepted: 1, rejected: 0 });
    r.tick();
    const tracks = r.snapshot().tracks;
    expect(tracks.find((t) => t.callsign === 'ACM001')).toMatchObject({ source: 'utm', trust: 'authenticated' });
    // Simulated eVTOLs are retired as soon as real ones are seen (they finish or are not respawned).
    for (let i = 0; i < 400; i++) r.tick();
    expect(engine.region('dubai')!.simulator.label).toMatch(/real data for evtol/);
  });

  it('broadcast receivers post decoded Remote ID', async () => {
    const res = await post('/api/ingest/remoteid', { receiver: 'rx-dxb-1', messages: [{ basicId: { uasId: 'DXB-UAS-1', uaType: 2 }, location: { latitude: 25.21, longitude: 55.27, altitudeGeo: 60, status: 2 } }] }, 'k'.repeat(24));
    expect(await res.json()).toEqual({ accepted: 1, rejected: 0 });
    expect(engine.ingest.tracks().some((t) => t.id === 'brid-DXB-UAS-1')).toBe(true);
  });
});

describe('network Remote ID round trip (Display Provider ↔ DSS ↔ Service Provider)', () => {
  let dss: Server;
  let url: string;
  const isas: { id: string; version: string; uss_base_url: string }[] = [];
  const calls: string[] = [];
  const sp = () =>
    new RidServiceProvider(
      { dssUrl: url, authUrl: `${url}/token`, authMode: 'dummy', ussBaseUrl: url },
      () => [{ id: 'own-1', callsign: 'OWN', vehicle: 'drone', lat: 37.78, lon: -122.41, altFt: 300, headingDeg: 10, groundSpeedKt: 20, verticalRateFpm: 0, source: 'utm', trust: 'authenticated', updatedAt: Date.now(), isOwnship: true }],
    );
  let provider: RidServiceProvider;

  beforeAll(async () => {
    // A stand-in DSS (rid/v2) + dummy OAuth; the "SP" is our own RidServiceProvider behind /uss/flights.
    dss = createServer(async (req, res) => {
      const u = new URL(req.url!, 'http://x');
      calls.push(`${req.method} ${u.pathname} ${req.headers.authorization ?? ''}`);
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      res.setHeader('content-type', 'application/json');
      if (u.pathname === '/token') return res.end(JSON.stringify({ access_token: `tok-${u.searchParams.get('scope')}`, expires_in: 3600 }));
      if (u.pathname.startsWith('/rid/v2/dss/identification_service_areas') && req.method === 'PUT') {
        const id = u.pathname.split('/')[5];
        const body = JSON.parse(Buffer.concat(chunks).toString());
        isas.splice(0, isas.length, { id, version: 'v1', uss_base_url: body.uss_base_url });
        return res.end(JSON.stringify({ service_area: { id, version: 'v1', uss_base_url: body.uss_base_url }, subscribers: [] }));
      }
      if (u.pathname === '/rid/v2/dss/identification_service_areas' && req.method === 'GET') return res.end(JSON.stringify({ service_areas: isas }));
      if (u.pathname === '/uss/flights') return res.end(JSON.stringify(provider.flightsIn(u.searchParams.get('view')!.split(',').map(Number) as any)));
      res.writeHead(404).end('{}');
    });
    await new Promise<void>((r) => dss.listen(0, r));
    url = `http://127.0.0.1:${(dss.address() as AddressInfo).port}`;
    provider = sp();
  });
  afterAll(() => dss.close());

  it('publishes an ISA, then the display client finds the flight through the DSS', async () => {
    await provider.sync('11111111-2222-4333-8444-555555555555');
    expect(calls.some((c) => c.startsWith('PUT /rid/v2/dss/identification_service_areas/11111111') && c.includes('tok-rid.service_provider'))).toBe(true);
    const net = new RemoteIdNetworkSource({ dssUrl: url, authUrl: `${url}/token`, authMode: 'dummy' });
    net.requestView([37.77, -122.42, 37.79, -122.40]);
    await net.poll();
    expect(calls.some((c) => c.startsWith('GET /rid/v2/dss/identification_service_areas') && c.includes('tok-rid.display_provider'))).toBe(true);
    const t = net.tracks();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ id: 'rid-own-1', vehicle: 'drone', source: 'remote-id' });
    expect(Math.abs(t[0].altFt - 300)).toBeLessThan(5);
  });
});
