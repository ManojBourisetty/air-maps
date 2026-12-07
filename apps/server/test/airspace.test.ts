// @verifies SR-4 SR-7 H3 H5 H12
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canIFlyHere } from '@air-maps/core';
import { LiveEngine } from '../src/engine.ts';
import { faaLimit, FaaAirspace, inUS, OfficialAirspace, OpenAipProvider, outerRings, parseLimitText, parseOpenAip } from '../src/live/airspace.ts';

/** Real FAA AIS responses recorded for three tiles (Oakland, rural Kansas, the White House). */
const TILES: Record<string, unknown> = JSON.parse(readFileSync(new URL('./fixtures/faa/tiles.json', import.meta.url), 'utf8'));
const recorded = async <T,>(url: string): Promise<T> => {
  const key = createHash('sha1').update(url.replace(/^.*\/services\//, '')).digest('hex');
  if (!(key in TILES)) throw new Error(`not recorded: ${url}`);
  return TILES[key] as T;
};
const faa = () => new FaaAirspace(recorded);
const engineWith = (airspace: OfficialAirspace | null) =>
  new LiveEngine({ regions: ['bay-area'], dataMode: 'sim', airspace, terrain: { elevationFt: async () => 10 } as any });

describe('FAA official airspace', () => {
  it('parses limits the way the FAA codes them', () => {
    expect(faaLimit(0, 'FT', 'SFC', false)).toEqual({ ft: 0, ref: 'AGL' });
    expect(faaLimit(1200, 'FT', 'SFC', false)).toEqual({ ft: 1200, ref: 'AGL' }); // Class E6 floor
    expect(faaLimit(1500, 'FT', 'MSL', false)).toEqual({ ft: 1500, ref: 'MSL' });
    expect(faaLimit(-9998, null, null, true)).toEqual({ ft: 17_999, ref: 'MSL' });
    expect(faaLimit(600, 'FL', 'STD', true)).toEqual({ ft: 60_000, ref: 'MSL' });
    expect(parseLimitText("400' AGL", 0)).toEqual({ ft: 400, ref: 'AGL' });
    expect(parseLimitText('Surface', 0)).toEqual({ ft: 0, ref: 'AGL' });
    expect(inUS(37.7, -122.3)).toBe(true);
    expect(inUS(51.5, -0.1)).toBe(false);
  });

  it('keeps outer rings and drops holes', () => {
    const outer = [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]; // clockwise (Esri outer)
    const hole = [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8], [0.2, 0.2]];
    expect(outerRings([outer, hole])).toHaveLength(1);
  });

  it('regression: the Oakland shoreline point is Class C with a 200 ft LAANC ceiling (was "no authorization needed")', async () => {
    const zones = await faa().zonesAt(37.7346, -122.3015);
    expect(zones.some((z) => /OAKLAND AIRPORT CLASS C/.test(z.name))).toBe(true);
    const res = canIFlyHere({ lat: 37.7346, lon: -122.3015 }, 200, 'drone', { airspaces: zones, hazards: [], coverage: 'verified', groundFt: 10 });
    expect(res.verdict).toBe('authorization');
    expect(res.uasCeilingFt).toBe(200);
    expect(res.reasons.join(' ')).toMatch(/automatic authorization/);
    const high = canIFlyHere({ lat: 37.7346, lon: -122.3015 }, 300, 'drone', { airspaces: zones, hazards: [], coverage: 'verified', groundFt: 10 });
    expect(high.reasons.join(' ')).toMatch(/above the official UAS facility map ceiling of 200 ft/);
  });

  it('White House: P-56 prohibited', async () => {
    const zones = await faa().zonesAt(38.8977, -77.0365);
    const res = canIFlyHere({ lat: 38.8977, lon: -77.0365 }, 100, 'drone', { airspaces: zones, hazards: [], coverage: 'verified' });
    expect(res.verdict).toBe('prohibited');
    expect(res.reasons.join(' ')).toMatch(/P-56/);
  });

  it('rural Kansas at 200 ft AGL: Class E5 (700 ft floor) and Bison MOA are above → clear, backed by official data', async () => {
    const zones = await faa().zonesAt(38.5, -98.8);
    expect(zones.map((z) => z.name).join()).toMatch(/BISON MOA/);
    const res = canIFlyHere({ lat: 38.5, lon: -98.8 }, 200, 'drone', { airspaces: zones, hazards: [], coverage: 'verified', groundFt: 1800, airspaceSources: ['FAA'] });
    expect(res.verdict).toBe('ok');
    expect(res.reasons[0]).toMatch(/official data \(FAA\)/);
  });

  it('never says "clear" without official data', () => {
    const res = canIFlyHere({ lat: 0, lon: 0 }, 100, 'drone', { airspaces: [], hazards: [] });
    expect(res.verdict).toBe('caution');
    expect(res.coverage).toBe('unverified');
  });
});

describe('engine uses official airspace for checks and authorizations', () => {
  it('checkPoint: verified FAA data drives the verdict', async () => {
    const e = engineWith(new OfficialAirspace([faa()]));
    const res = await e.checkPoint({ lat: 37.7346, lon: -122.3015 }, 200, 'drone');
    expect(res.coverage).toBe('verified');
    expect(res.airspaceSources?.[0]).toMatch(/FAA/);
    expect(res.verdict).toBe('authorization');
    expect(res.groundElevationFt).toBe(10);
  });

  it('checkPoint: a failing feed is "unverified", never clear', async () => {
    const broken = new FaaAirspace(async () => { throw new Error('HTTP 503'); });
    const e = engineWith(new OfficialAirspace([broken]));
    const res = await e.checkPoint({ lat: 37.7346, lon: -122.3015 }, 100, 'drone');
    expect(res.coverage).toBe('unverified');
    expect(res.verdict).not.toBe('ok');
    expect(res.reasons.join(' ')).toMatch(/unavailable/);
  });

  it('outside any provider (no OpenAIP key) the check is unverified', async () => {
    const e = engineWith(new OfficialAirspace([faa(), new OpenAipProvider(undefined)]));
    const res = await e.checkPoint({ lat: 51.5, lon: -0.12 }, 100, 'drone');
    expect(res.coverage).toBe('unverified');
    expect(res.verdict).not.toBe('ok');
  });
});

describe('OpenAIP (worldwide)', () => {
  it('maps types, classes and limits (Core API v1 schema)', () => {
    const z = parseOpenAip([
      { _id: 'a', name: 'LONDON CITY CTR', type: 4, icaoClass: 3, country: 'GB', geometry: { type: 'Polygon', coordinates: [[[0, 51], [0.1, 51], [0.1, 51.1], [0, 51]]] }, lowerLimit: { value: 0, unit: 1, referenceDatum: 0 }, upperLimit: { value: 2500, unit: 1, referenceDatum: 1 } },
      { _id: 'b', name: 'EG P111', type: 3, country: 'GB', geometry: { type: 'Polygon', coordinates: [[[0, 51], [0.1, 51], [0.1, 51.1], [0, 51]]] }, lowerLimit: { value: 0, unit: 1, referenceDatum: 0 }, upperLimit: { value: 45, unit: 6, referenceDatum: 2 } },
      { _id: 'c', name: 'LONDON FIR', type: 10, geometry: { type: 'Polygon', coordinates: [[[0, 51], [1, 51], [1, 52], [0, 51]]] }, lowerLimit: { value: 0, unit: 1, referenceDatum: 0 }, upperLimit: { value: 245, unit: 6, referenceDatum: 2 } },
    ]);
    expect(z).toHaveLength(2);
    expect(z[0]).toMatchObject({ type: 'controlled', airspaceClass: 'D', floorRef: 'AGL', ceilingFt: 2500, ceilingRef: 'MSL' });
    expect(z[1]).toMatchObject({ type: 'prohibited', ceilingFt: 4500 });
  });

  it('sends the key in the x-openaip-api-key header and only covers non-US points', async () => {
    let seen: any;
    const p = new OpenAipProvider('k123', async (url, init) => { seen = { url, init }; return { items: [], totalPages: 1 } as any; });
    expect(p.covers(51.5, -0.1)).toBe(true);
    expect(p.covers(37.7, -122.3)).toBe(false);
    await p.zonesAt(51.5, -0.1);
    expect(seen.url).toMatch(/api\.core\.openaip\.net\/api\/airspaces\?bbox=/);
    expect(seen.init.headers['x-openaip-api-key']).toBe('k123');
  });
});
