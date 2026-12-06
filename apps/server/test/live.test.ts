// @verifies SR-1 SR-2 H1 H2 H4 H8 H9 H10 H12
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Track } from '@air-maps/core';
import { LiveEngine } from '../src/engine.ts';
import { LaunchScheduler } from '../src/launches.ts';
import { classify, parseReadsb, type ReadsbAircraft } from '../src/live/adsb.ts';
import { parseTfrs } from '../src/live/tfr.ts';
import { gridCells, parseMetar, type MetarRecord } from '../src/live/weather.ts';
import { Catalog } from '../src/catalog.ts';
import type { TrafficSource } from '../src/sources/types.ts';

const fx = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));

describe('real ADS-B (readsb v2, recorded from adsb.lol over London)', () => {
  const body = fx('adsb.json') as { ac: ReadsbAircraft[]; now: number };
  const tracks = body.ac.flatMap((a) => parseReadsb(a, body.now) ?? []);
  it('parses airborne aircraft and drops ground vehicles', () => {
    expect(tracks.length).toBeGreaterThan(15);
    expect(tracks.length).toBeLessThan(body.ac.length);
    expect(body.ac.some((a) => a.category === 'C2')).toBe(true);
    const r = tracks.find((t) => t.callsign === 'RYR2WM')!;
    expect(r.vehicle).toBe('airliner');
    expect(r.aircraftType).toBe('B738');
    expect(r.altFt).toBeGreaterThan(30000);
  });
  it('classifies emitter categories and types', () => {
    expect(classify('A7', undefined, 1000, 100)).toBe('helicopter');
    expect(classify(undefined, 'R44', 1000, 100)).toBe('helicopter');
    expect(classify('A2', 'GLF5', 41000, 480)).toBe('bizjet');
    expect(classify('B6', undefined, 300, 30)).toBe('drone');
    expect(classify(undefined, 'BALL', 3000, 10)).toBe('balloon');
    expect(classify('B1', undefined, 4000, 50)).toBe('glider');
    expect(classify('A1', 'C172', 3500, 110)).toBe('light');
  });
  it('honours the FAA LADD privacy flag and flags emergencies', () => {
    const t = parseReadsb({ hex: 'abc123', flight: 'N123AB', r: 'N123AB', lat: 37, lon: -122, alt_baro: 3000, dbFlags: 8, squawk: '7700' }, Date.now())!;
    expect(t.callsign).toBe('PRIVATE');
    expect(t.registration).toBeUndefined();
    expect(t.emergency).toBe('squawk 7700');
  });
});

describe('real weather', () => {
  it('parses NOAA METARs (recorded)', () => {
    const recs = fx('metar.json') as MetarRecord[];
    const lhr = parseMetar(recs.find((r) => r.icaoId === 'EGLL')!);
    expect(lhr.raw).toMatch(/^METAR EGLL/);
    expect(lhr.wind.speedKt).toBeGreaterThanOrEqual(0);
    expect(['VFR', 'MVFR', 'IFR', 'LIFR']).toContain(lhr.flightCategory);
  });
  it('turns Open-Meteo thunderstorm grid points into weather zones', () => {
    const cells = gridCells('x', [-1, 51, 0, 52], [
      { latitude: 51.2, longitude: -0.8, current: { time: '', weather_code: 95, precipitation: 6 } },
      { latitude: 51.7, longitude: -0.2, current: { time: '', weather_code: 3, precipitation: 0 } },
    ]);
    expect(cells).toHaveLength(1);
    expect(cells[0].name).toBe('Thunderstorm');
    expect(cells[0].source).toMatch(/Open-Meteo/);
  });
});

describe('FAA TFRs (recorded)', () => {
  it('keeps only TFRs on the current list and links the NOTAM', () => {
    const shapes = fx('tfr.json');
    const list = fx('tfrlist.json');
    const zones = parseTfrs(list, shapes);
    const listed = new Set(list.map((l: { notam_id: string }) => l.notam_id));
    expect(zones.length).toBeGreaterThan(0);
    expect(zones.every((z) => listed.has(z.name.split(' ')[1]))).toBe(true);
    expect(new Set(zones.map((z) => z.id)).size).toBe(zones.length);
    const expired = { properties: { NOTAM_KEY: '1/0001-1-FDC-F', TITLE: 'old' }, geometry: { type: 'Polygon', coordinates: [[[-100, 30], [-100, 31], [-99, 31], [-100, 30]]] } };
    expect(parseTfrs(list, { features: [...shapes.features, expired] })).toHaveLength(zones.length); // expired shapes dropped
    for (const z of zones) {
      expect(z.type).toBe('tfr');
      expect(z.notes).toMatch(/tfr\.faa\.gov/);
    }
  });
});

describe('real launches (Launch Library 2, recorded)', () => {
  it('builds hazard areas and a launch list from the real schedule', () => {
    const body = fx('launches.json');
    const first = Date.parse(body.results[0].net);
    const s = new LaunchScheduler(() => first - 10 * 60_000, Math.random, undefined, 'live');
    s.setSchedule(body.results);
    expect(s.upcoming().length).toBeGreaterThan(3);
    expect(s.upcoming()[0].pad).toBe(body.results[0].pad.name);
    expect(s.areas().length).toBeGreaterThanOrEqual(1); // first launch's hazard area is active 8 min before
    expect(s.areas()[0].source).toMatch(/Launch Library/);
    const climbing = new LaunchScheduler(() => first + 120_000, Math.random, undefined, 'live');
    climbing.setSchedule(body.results);
    expect(climbing.rockets()[0].altFt).toBeGreaterThan(10000);
  });
});

describe('worldwide airport catalogue (OurAirports)', () => {
  it('resolves real airports everywhere', () => {
    const c = new Catalog();
    expect(c.airports.length).toBeGreaterThan(4000);
    expect(c.get('YSSY')?.name).toMatch(/Sydney/);
    expect(c.get('KSFO')?.region).toBe('bay-area'); // region places take precedence
    expect(c.get('FAOR')?.kind).toBe('airport'); // Johannesburg — outside every city region
  });
});

describe('hybrid data mode', () => {
  const fake = (tracks: Track[], status: 'ok' | 'offline'): TrafficSource => ({
    id: 'adsb', label: 'ADS-B (test)', start() {}, stop() {}, tracks: () => tracks, status: () => status,
  });
  it('shows real ADS-B plus simulated air taxis only — no fake airliners', () => {
    const now = Date.now();
    const real: Track = { id: 'adsb-1', callsign: 'BAW1', vehicle: 'airliner', lat: 51.5, lon: -0.2, altFt: 9000, headingDeg: 90, groundSpeedKt: 300, verticalRateFpm: 0, source: 'adsb', trust: 'cooperative', updatedAt: now };
    const e = new LiveEngine({ regions: ['london'], dataMode: 'hybrid', adsbFactory: () => fake([real], 'ok') });
    e.region('london')!.simulator.start();
    const snap = e.region('london')!.tick();
    const sim = snap.tracks.filter((t) => t.source === 'sim');
    expect(snap.tracks.some((t) => t.id === 'adsb-1')).toBe(true);
    expect(sim.length).toBeGreaterThan(5);
    expect(sim.every((t) => ['evtol', 'drone', 'flying-car'].includes(t.vehicle))).toBe(true);
    expect(snap.sources.find((s) => s.id === 'sim')!.label).toMatch(/not yet in service/);
  });
  it('live mode simulates nothing', () => {
    const e = new LiveEngine({ regions: ['tokyo'], dataMode: 'live', adsbFactory: () => fake([], 'ok') });
    expect(e.region('tokyo')!.tick().tracks.filter((t) => t.source === 'sim')).toHaveLength(0);
  });
});

describe('terrain (AWS Terrain Tiles, recorded tile 10/163/395 — Marin County)', () => {
  it('decodes real elevations', async () => {
    const { Terrain, minimumSafeAltitudeFt } = await import('../src/live/terrain.ts');
    const t = new Terrain(async () => readFileSync(new URL('./fixtures/terrain/10-163-395.png', import.meta.url)));
    const tam = await t.elevationFt(37.9236, -122.5965, 10); // Mount Tamalpais, 784 m ≈ 2,572 ft
    expect(tam).toBeGreaterThan(1800);
    expect(tam).toBeLessThan(2700);
    expect(await t.elevationFt(37.85, -122.68, 10)).toBe(0); // Pacific Ocean
    expect(minimumSafeAltitudeFt(tam)).toBeGreaterThan(tam + 999);
    expect(minimumSafeAltitudeFt(14000)).toBe(16000);
  });
});
