// @verifies SR-1 H1 H11
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { LiveEngine } from '../src/engine.ts';

describe('production hardening', () => {
  let server: Server;
  let base: string;
  const engine = new LiveEngine({ regions: ['bay-area'] });
  const dir = mkdtempSync(join(tmpdir(), 'airmaps-static-'));

  beforeAll(async () => {
    mkdirSync(join(dir, 'dist', 'assets'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html><title>Air Maps</title>');
    writeFileSync(join(dir, 'dist', 'assets', 'a.js'), 'x');
    writeFileSync(join(dir, 'secret.txt'), 'top secret');
    server = createServer(createApp(engine, { staticDir: join(dir, 'dist'), rateLimitPerMin: 20 }));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it('sets security headers', async () => {
    const r = await fetch(`${base}/api/health`);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(r.headers.get('referrer-policy')).toBeTruthy();
  });

  it('rejects oversized request bodies', async () => {
    const r = await fetch(`${base}/api/routes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(1_100_000) }) });
    expect(r.status).toBe(413);
  });

  it('serves the app with correct caching and never escapes the static root', async () => {
    const asset = await fetch(`${base}/assets/a.js`);
    expect(asset.headers.get('cache-control')).toContain('immutable');
    const html = await fetch(`${base}/somewhere/deep`);
    expect(await html.text()).toContain('Air Maps');
    expect(html.headers.get('cache-control')).toBe('no-cache');
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/%E0%A4%A']) {
      const r = await fetch(`${base}${p}`);
      expect(await r.text()).not.toContain('top secret');
    }
  });

  it('rate limits API calls per client', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 30; i++) codes.push((await fetch(`${base}/api/health`)).status);
    expect(codes).toContain(429);
  });

  it('validates configuration up front', () => {
    expect(loadConfig({}).dataMode).toBe('hybrid');
    expect(() => loadConfig({ DATA_MODE: 'real' })).toThrow(/DATA_MODE/);
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(loadConfig({ REGIONS: 'london, tokyo' }).regions).toEqual(['london', 'tokyo']);
  });
});
