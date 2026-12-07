// @verifies SR-1 SR-4 H5
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { LiveEngine } from '../src/engine.ts';
import { parseState } from '../src/sources/opensky.ts';

let server: Server;
let base: string;
let engine: LiveEngine;

// Deterministic PRNG so the simulated traffic is reproducible.
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

beforeAll(async () => {
  engine = new LiveEngine({ random: mulberry32(42), regions: ['bay-area', 'london', 'shenzhen'] });
  engine.start();
  server = createServer(createApp(engine));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const get = async (p: string) => {
  const r = await fetch(base + p);
  return { status: r.status, body: (await r.json()) as any };
};
const post = async (p: string, body: unknown) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};

describe('API', () => {
  it('serves region data', async () => {
    const { body } = await get('/api/region');
    expect(body.places.length).toBeGreaterThan(20);
    expect(body.airspaces.some((a: any) => a.type === 'tfr')).toBe(true);
    expect(body.airspaces.some((a: any) => a.type === 'weather')).toBe(true);
  });

  it('produces a live snapshot with simulated traffic', async () => {
    const { body } = await get('/api/snapshot');
    expect(body.tracks.length).toBeGreaterThan(30);
    const types = new Set(body.tracks.map((t: any) => t.vehicle));
    expect(types.has('evtol')).toBe(true);
    expect(types.has('airliner')).toBe(true);
    expect(Object.keys(body.congestion).length).toBeGreaterThan(0);
    expect(body.sources[0].id).toBe('sim');
  });

  it('searches places', async () => {
    const { body } = await get('/api/search?q=oak');
    expect(body.results[0].id).toBe('KOAK');
  });

  it('returns place details with slots', async () => {
    const { status, body } = await get('/api/places/SFD');
    expect(status).toBe(200);
    expect(body.slots).toHaveLength(6);
    expect(body.live.pads).toBe(6);
    expect((await get('/api/places/NOPE')).status).toBe(404);
  });

  it('plans routes with arrival slots', async () => {
    const { status, body } = await post('/api/routes', { from: 'SFD', to: 'SJD', vehicle: 'evtol' });
    expect(status).toBe(200);
    expect(body.routes.length).toBeGreaterThanOrEqual(1);
    expect(body.routes[0].arrivalSlot.capacity).toBe(8);
  });

  it('validates route requests', async () => {
    expect((await post('/api/routes', { from: 'SFD' })).status).toBe(400);
    expect((await post('/api/routes', { from: 'SFD', to: 'SJD', vehicle: 'submarine' })).status).toBe(400);
    expect((await post('/api/routes', { from: 'SAU', to: 'SJD', vehicle: 'drone' })).status).toBe(422);
    expect((await post('/api/routes', { from: 'XXX', to: 'SJD' })).status).toBe(404);
  });

  it('lists world regions with jurisdictions, vehicles and spaceports', async () => {
    const { body } = await get('/api/regions');
    expect(body.regions.map((r: any) => r.id)).toEqual(['bay-area', 'london', 'shenzhen']);
    expect(body.regions.find((r: any) => r.id === 'london').jurisdiction.id).toBe('UKCAA');
    expect(body.spaceports.length).toBeGreaterThan(10);
    expect(Object.keys(body.vehicles)).toContain('flying-car');
    expect((await get('/api/regions/atlantis')).status).toBe(404);
  });

  it('serves per-region snapshots and a world view', async () => {
    const lon = await get('/api/snapshot?region=london');
    expect(lon.body.region).toBe('london');
    expect(lon.body.tracks.length).toBeGreaterThan(10);
    expect(lon.body.global.regions.length).toBe(3);
    expect(lon.body.global.rockets.length).toBeGreaterThan(0);
  });

  it('routes jets worldwide on great circles', async () => {
    const { status, body } = await post('/api/routes', { from: 'KSFO', to: 'EGLL', vehicle: 'airliner' });
    expect(status).toBe(200);
    expect(body.routes[0].distanceNm).toBeGreaterThan(4500);
  });

  it('refuses cross-city routing for air taxis', async () => {
    const { status, body } = await post('/api/routes', { from: 'SFD', to: 'LON-BAT', vehicle: 'evtol' });
    expect(status).toBe(422);
    expect(body.error).toMatch(/plane or jet/);
  });

  it('routes flying cars door-to-door from a dropped pin', async () => {
    const { status, body } = await post('/api/routes', { from: '@37.80,-122.27', to: 'SJD', vehicle: 'flying-car' });
    expect(status).toBe(200);
    expect(body.routes[0].legs[0].mode).toBe('drive');
  });

  it('answers "can I fly here?" with local rules', async () => {
    const sfo = await get('/api/check?lat=37.62&lon=-122.38&alt=200&vehicle=drone');
    expect(sfo.body.verdict).toBe('authorization');
    const sz = await get('/api/check?lat=22.6&lon=114.0&alt=900&vehicle=drone');
    expect(sz.body.jurisdiction.id).toBe('CAAC');
    expect(sz.body.verdict).toBe('prohibited');
    const ocean = await get('/api/check?lat=0&lon=-140&alt=200&vehicle=drone');
    expect(ocean.body.reasons.join(' ')).toMatch(/Outside/);
    expect((await get('/api/check?lat=x&lon=1')).status).toBe(400);
  });

  it('exports open GeoJSON and supports replay', async () => {
    const { body } = await get('/api/export/london.geojson');
    expect(body.type).toBe('FeatureCollection');
    expect(body.features.some((f: any) => f.properties.layer === 'corridor')).toBe(true);
    engine.tick();
    const rep = await get(`/api/replay?region=bay-area&t=${Date.now()}`);
    expect(rep.body.range).toHaveLength(2);
    expect(rep.body.snapshot.replay).toBe(true);
  });

  it('includes arrivals/departures boards on places', async () => {
    const { body } = await get('/api/places/KSFO');
    expect(body.board).toHaveProperty('arrivals');
    expect(body.timezone).toBe('America/Los_Angeles');
  });

  it('starts and ends a navigation flight', async () => {
    const { body } = await post('/api/flights', { from: 'OKD', to: 'SFD', vehicle: 'evtol' });
    expect(body.flightId).toBeTruthy();
    engine.tick();
    const f = await get(`/api/flights/${body.flightId}`);
    expect(f.status).toBe(200);
    expect(f.body.track.isOwnship).toBe(true);
    const del = await fetch(`${base}/api/flights/${body.flightId}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
  });

  it('books vertiport slots until full', async () => {
    const at = Date.now() + 5 * 3600_000; // far enough ahead that no simulated arrivals interfere
    let last = 0;
    for (let i = 0; i < 4; i++) last = (await post('/api/vertiports/SAU/slots', { at })).status;
    expect(last).toBe(200);
    expect((await post('/api/vertiports/SAU/slots', { at })).status).toBe(409);
  });
});

describe('OpenSky adapter', () => {
  it('parses a state vector', () => {
    const [t] = parseState(['abc123', 'UAL1  ', 'US', 1700000000, 1700000000, -122.3, 37.6, 3000, false, 150, 280, -5, null, 3050]);
    expect(t.callsign).toBe('UAL1');
    expect(t.vehicle).toBe('airliner');
    expect(t.altFt).toBeGreaterThan(9900);
    expect(parseState(['x', null, 'US', null, 1, null, null, null, false, null, null, null, null, null])).toHaveLength(0);
  });
});
