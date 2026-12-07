// @verifies SR-5 H7
/**
 * Integration tests against the real open-source InterUSS DSS (ASTM F3411 Remote ID + F3548 strategic coordination).
 * Start it with `./scripts/interuss/run-local-dss.sh up`, then:  INTERUSS_IT=1 npx vitest run interuss.integration
 * Skipped unless INTERUSS_IT=1 (CI runs it in a job that starts the DSS).
 */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Track } from '@air-maps/core';
import { createApp } from '../src/app.ts';
import { InterUssClient, type InterUssConfig } from '../src/authorization/interuss.ts';
import { AuthorizationService, volumeAround } from '../src/authorization/service.ts';
import { Store } from '../src/db.ts';
import { LiveEngine } from '../src/engine.ts';
import { RemoteIdNetworkSource, RidServiceProvider } from '../src/live/remoteid.ts';

const run = process.env.INTERUSS_IT === '1';
const DSS = process.env.INTERUSS_IT_DSS ?? 'http://localhost:8082';
const AUTH = process.env.INTERUSS_IT_AUTH ?? 'http://localhost:8085/token';

describe.skipIf(!run)('InterUSS DSS (reference implementation)', () => {
  let app: Server;
  let ussBase: string;
  const own: Track[] = [];
  let sp: RidServiceProvider;

  beforeAll(async () => {
    // Air Maps' own HTTP app is the USS the DSS points other participants to.
    const engine = new LiveEngine({ regions: ['bay-area'], airspace: null });
    app = createServer((req, res) => handler(req, res));
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    ussBase = `http://localhost:${(app.address() as AddressInfo).port}`;
    sp = new RidServiceProvider({ dssUrl: DSS, authUrl: AUTH, authMode: 'dummy', ussBaseUrl: ussBase }, () => own);
    const handler = createApp(engine, { ridServiceProvider: sp });
  });
  afterAll(() => app?.close());

  const cfg = (uss: string): InterUssConfig => ({ dssUrl: DSS, authUrl: AUTH, ussBaseUrl: uss, authMode: 'dummy' });

  it('F3548: creates an operational intent, sees it from another USS, then deletes it', async () => {
    const us = new InterUssClient(cfg('http://uss-a.example'));
    const other = new InterUssClient({ ...cfg('http://uss-b.example') });
    const start = Date.now() + 10 * 60_000;
    const v = volumeAround(37.42, -122.08, 0.2, 300, start, start + 30 * 60_000);
    const id = randomUUID();
    const ref = await us.create(id, [v]);
    expect(ref.id).toBe(id);
    expect(ref.ovn).toBeTruthy();
    const seen = await other.query(v);
    expect(seen.map((o) => o.id)).toContain(id);
    expect(seen.find((o) => o.id === id)?.uss_base_url).toBe('http://uss-a.example');
    await us.remove(id, ref.ovn);
    expect((await other.query(v)).map((o) => o.id)).not.toContain(id);
  });

  it('F3411: Air Maps publishes a drone flight as a Service Provider and finds it again as a Display Provider', async () => {
    own.splice(0, own.length, {
      id: `own-${Date.now()}`, callsign: 'AM-TEST', vehicle: 'drone', lat: 37.7801, lon: -122.4101, altFt: 250, headingDeg: 45,
      groundSpeedKt: 15, verticalRateFpm: 0, source: 'utm', trust: 'authenticated', updatedAt: Date.now(), isOwnship: true,
    });
    const isaId = randomUUID();
    await sp.sync(isaId); // PUT ISA in the DSS
    const display = new RemoteIdNetworkSource({ dssUrl: DSS, authUrl: AUTH, authMode: 'dummy' });
    expect(display.requestView([37.775, -122.415, 37.785, -122.405])).toBe(true);
    await display.poll(); // DSS search → our /uss/flights
    const t = display.tracks().find((x) => x.id === `rid-${own[0].id}`);
    expect(t).toBeDefined();
    expect(t).toMatchObject({ vehicle: 'drone', source: 'remote-id' });
    own.splice(0); // landing removes the ISA
    await sp.sync(isaId);
  });

  it('Air Maps authorization workflow: accepted by the DSS, then a second operator in the same block is told it conflicts', async () => {
    const engine = new LiveEngine({ regions: ['bay-area'], airspace: null });
    const a = new AuthorizationService(engine, new Store(':memory:'), cfg('http://operator-a.example'));
    const b = new AuthorizationService(engine, new Store(':memory:'), cfg('http://operator-b.example'));
    const start = Date.now() + 60 * 60_000;
    const op = { name: 'Test Pilot', registration: 'FA3TEST0001' };
    const vol = volumeAround(37.68, -122.06, 0.15, 200, start, start + 30 * 60_000); // Castro Valley hills
    const first = await a.file('owner-a-0123456789abcdef', { vehicle: 'drone', operator: op, volumes: [vol] });
    const utmStep = first.steps.find((s) => s.kind === 'utm');
    expect(utmStep?.status).toBe('accepted');
    const second = await b.file('owner-b-0123456789abcdef', { vehicle: 'drone', operator: op, volumes: [vol] });
    expect(second.status).toBe('conflict');
    await a.cancel('owner-a-0123456789abcdef', first.id); // releases the intent in the DSS
    const third = await b.file('owner-b-0123456789abcdef', { vehicle: 'drone', operator: op, volumes: [vol] });
    expect(third.steps.find((s) => s.kind === 'utm')?.status).toBe('accepted');
    await b.cancel('owner-b-0123456789abcdef', third.id);
  });
});
