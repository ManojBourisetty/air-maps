// @verifies SR-5 H6 H7
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { AuthorizationService, volumeAround } from '../src/authorization/service.ts';
import { Store } from '../src/db.ts';
import { LiveEngine } from '../src/engine.ts';

/** Minimal InterUSS DSS + dummy-oauth stand-in that records what Air Maps sends. */
function mockDss() {
  const calls: { method: string; path: string; body: any; auth?: string }[] = [];
  let existing: any[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    const url = new URL(req.url!, 'http://x');
    calls.push({ method: req.method!, path: url.pathname, body, auth: req.headers.authorization });
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/token') return res.end(JSON.stringify({ access_token: `tok-${url.searchParams.get('scope')}`, expires_in: 3600 }));
    if (url.pathname === '/dss/v1/operational_intent_references/query') return res.end(JSON.stringify({ operational_intent_references: existing }));
    const m = url.pathname.match(/^\/dss\/v1\/operational_intent_references\/([^/]+)(\/([^/]+))?$/);
    if (m && req.method === 'PUT') return res.writeHead(201).end(JSON.stringify({ operational_intent_reference: { id: m[1], ovn: 'ovn-1' }, subscribers: [] }));
    if (m && req.method === 'DELETE') return res.end(JSON.stringify({ operational_intent_reference: { id: m[1] } }));
    res.writeHead(404).end('{}');
  });
  return { server, calls, setExisting: (x: any[]) => (existing = x) };
}

const OWNER = 'test-owner-0123456789abcdef';
const op = { name: 'Ada Pilot', registration: 'FA3XYZ1234', pilotId: 'RP-001' };
let dss: ReturnType<typeof mockDss>;
let dssUrl: string;
let engine: LiveEngine;

beforeAll(async () => {
  dss = mockDss();
  await new Promise<void>((r) => dss.server.listen(0, r));
  dssUrl = `http://127.0.0.1:${(dss.server.address() as AddressInfo).port}`;
  engine = new LiveEngine({ regions: ['bay-area', 'tokyo'] });
});
afterAll(() => dss.server.close());

const service = (utm = true) =>
  new AuthorizationService(engine, new Store(':memory:'), utm ? { dssUrl, authUrl: `${dssUrl}/token`, ussBaseUrl: 'https://airmaps.example/uss', authMode: 'dummy' } : undefined);
const inHour = () => [Date.now() + 3600_000, Date.now() + 2 * 3600_000] as const;

describe('authorization workflow', () => {
  it('open-category drone flight: not required, then accepted by the UTM network', async () => {
    const [s, e] = inHour();
    const rec = await service().file(OWNER, { vehicle: 'drone', operator: op, volumes: [volumeAround(37.7397, -122.2195, 0.1, 200, s, e)] }); // East Bay shoreline
    expect(rec.steps[0].kind).toBe('precheck');
    expect(['accepted', 'handoff']).toContain(rec.status);
    const put = dss.calls.find((c) => c.method === 'PUT')!;
    expect(put.auth).toBe('Bearer tok-utm.strategic_coordination');
    expect(put.body.state).toBe('Accepted');
    expect(put.body.uss_base_url).toBe('https://airmaps.example/uss');
    const v = put.body.extents[0];
    expect(v.volume.altitude_upper).toEqual({ value: 61, reference: 'W84', units: 'M' });
    expect(v.volume.outline_polygon.vertices[0]).toHaveProperty('lng');
    expect(v.time_start.format).toBe('RFC3339');
  });

  it('near SFO: authorization required → hand-off to LAANC with a prefilled application', async () => {
    const [s, e] = inHour();
    const rec = await service(false).file(OWNER, { vehicle: 'drone', operator: op, volumes: [volumeAround(37.615, -122.39, 0.2, 300, s, e)] });
    expect(rec.status).toBe('handoff');
    expect(rec.portal?.name).toMatch(/LAANC/);
    expect(rec.application).toMatch(/Registration ID: FA3XYZ1234/);
    expect(rec.application).toMatch(/91 m/);
  });

  it('prohibited zone → prohibited; nothing sent to the UTM network', async () => {
    const before = dss.calls.length;
    const [s, e] = inHour();
    const sfoCore = engine.region('bay-area')!.airspaces().find((z) => z.type === 'prohibited')!;
    const [lon, lat] = sfoCore.polygon[0];
    const c = sfoCore.polygon.reduce((a, p) => [a[0] + p[0] / sfoCore.polygon.length, a[1] + p[1] / sfoCore.polygon.length], [0, 0]);
    const rec = await service().file(OWNER, { vehicle: 'drone', operator: op, volumes: [volumeAround(c[1], c[0], 0.05, 200, s, e)] });
    expect(lon && lat).toBeTruthy();
    expect(rec.status).toBe('prohibited');
    expect(dss.calls.length).toBe(before);
  });

  it('overlap with another operator → conflict', async () => {
    dss.setExisting([{ id: 'other-1', ovn: 'x', manager: 'uss2', uss_base_url: 'https://other.example', time_start: { value: '' }, time_end: { value: '' } }]);
    const [s, e] = inHour();
    const rec = await service().file(OWNER, { vehicle: 'drone', operator: op, volumes: [volumeAround(37.7397, -122.2195, 0.1, 200, s, e)] });
    expect(rec.status).toBe('conflict');
    dss.setExisting([]);
  });

  it('validates requests', async () => {
    const [s, e] = inHour();
    await expect(service().file(OWNER, { vehicle: 'drone', operator: { name: '', registration: '' }, volumes: [volumeAround(37.7, -122.2, 0.1, 200, s, e)] })).rejects.toThrow(/Operator/);
    await expect(service().file(OWNER, { vehicle: 'drone', operator: op, volumes: [volumeAround(37.7, -122.2, 0.1, 200, e, s)] })).rejects.toThrow(/End time/);
  });
});

describe('authorization API + USS endpoint', () => {
  let server: Server;
  let base: string;
  const store = new Store(':memory:');
  beforeAll(async () => {
    const authz = new AuthorizationService(engine, store, { dssUrl, authUrl: `${dssUrl}/token`, ussBaseUrl: 'https://airmaps.example/uss', authMode: 'dummy' });
    server = createServer(createApp(engine, { authorizations: authz }));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it('files from an area, lists, serves USS details and cancels', async () => {
    const headers = { 'content-type': 'application/json', 'x-airmaps-owner': OWNER };
    const [s, e] = inHour();
    const r = await fetch(`${base}/api/authorizations`, { method: 'POST', headers, body: JSON.stringify({ vehicle: 'drone', operator: op, area: { lat: 37.7397, lon: -122.2195, radiusNm: 0.1, ceilingFt: 200, start: s, end: e } }) });
    expect(r.status).toBe(200);
    const { authorization } = (await r.json()) as any;
    expect((await fetch(`${base}/api/authorizations`, { headers: { 'x-airmaps-owner': 'someone-else-0123456789' } }).then((x) => x.json()) as any).authorizations).toHaveLength(0);
    const mine = (await fetch(`${base}/api/authorizations`, { headers }).then((x) => x.json())) as any;
    expect(mine.authorizations[0].id).toBe(authorization.id);
    expect((await fetch(`${base}/uss/v1/operational_intents/${authorization.id}`)).status).toBe(401);
    const uss = await fetch(`${base}/uss/v1/operational_intents/${authorization.id}`, { headers: { authorization: 'Bearer peer' } });
    if (authorization.status === 'accepted') expect(((await uss.json()) as any).operational_intent.reference.state).toBe('Accepted');
    const del = (await fetch(`${base}/api/authorizations/${authorization.id}`, { method: 'DELETE', headers }).then((x) => x.json())) as any;
    expect(del.authorization.status).toBe('cancelled');
    expect((await fetch(`${base}/api/authorizations`)).status).toBe(401);
  });
});
