// @verifies SR-8 H14
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { world } from '@air-maps/core';
import { OfficialDataError, applyOfficial, loadOfficialData, parseOfficial } from '../src/official-data.ts';

const dubai = () => world.REGIONS.find((r) => r.region.id === 'dubai')!;

describe('real-world site status', () => {
  it('marks operator-announced Dubai sites and concept corridors honestly', () => {
    const d = dubai();
    const vdx = d.places.find((p) => p.id === 'DXB-VDX');
    expect(vdx?.status).toBe('existing');
    expect(d.places.filter((p) => p.kind === 'vertiport' && !p.status)).toHaveLength(0);
    expect(d.places.some((p) => p.status === 'proposed')).toBe(true);
    const route = d.corridors.find((c) => [c.from, c.to].includes('DXB-VDX') && [c.from, c.to].includes('DXB-MAR'));
    expect(route).toBeTruthy();
    for (const c of d.corridors) expect(['published', 'concept']).toContain(c.status);
    expect(d.corridors.some((c) => c.status === 'published')).toBe(false);
  });
});

describe('official GeoJSON import', () => {
  const fc = {
    type: 'FeatureCollection',
    replaceConceptCorridors: true,
    features: [
      { type: 'Feature', geometry: { type: 'Point', coordinates: [55.27, 25.2] }, properties: { layer: 'vertiport', code: 'TST', name: 'Test Port', source: 'RTA test' } },
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[55.27, 25.2], [55.35, 25.25]] }, properties: { layer: 'corridor', from: 'TST', to: 'VDX', source: 'RTA test', layersFt: [800] } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[55, 25], [55.1, 25], [55.1, 25.1], [55, 25]]] }, properties: { layer: 'airspace', name: 'Zone', type: 'restricted', floorFt: 0, ceilingFt: 500, source: 'GCAA test' } },
    ],
  };

  it('replaces concept corridors with published ones', () => {
    const r = applyOfficial(dubai(), parseOfficial(dubai(), fc, 'dubai.geojson'));
    expect(r.places.find((p) => p.code === 'TST')?.status).toBe('existing');
    expect(r.corridors).toHaveLength(1);
    expect(r.corridors[0]).toMatchObject({ from: 'DXB-TST', to: 'DXB-VDX', status: 'published', layersFt: [800] });
    expect(r.airspaces.at(-1)).toMatchObject({ type: 'restricted', official: true });
  });

  it('rejects records without a publishing authority or with unknown endpoints', () => {
    const bad = (f: any) => () => parseOfficial(dubai(), { type: 'FeatureCollection', features: [f] });
    expect(bad({ geometry: { type: 'Point', coordinates: [0, 0] }, properties: { layer: 'vertiport', code: 'X', name: 'X' } })).toThrow(OfficialDataError);
    expect(bad({ properties: { layer: 'corridor', from: 'NOPE', to: 'VDX', source: 'RTA' } })).toThrow(/known places/);
  });

  it('loads <region>.geojson from a directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'official-'));
    writeFileSync(join(dir, 'dubai.geojson'), JSON.stringify(fc));
    const out = loadOfficialData(world.REGIONS, dir);
    expect(out.loaded[0]).toMatch(/dubai.geojson: 1 sites, 1 corridors, 1 zones/);
    expect(out.regions.find((r) => r.region.id === 'dubai')!.region.dataSource).toMatch(/official import/);
  });
});

describe('documented example', () => {
  it('docs/official-data.example.geojson imports cleanly for Dubai', () => {
    const fc = JSON.parse(readFileSync(join(import.meta.dirname, '../../../docs/official-data.example.geojson'), 'utf8'));
    const r = applyOfficial(dubai(), parseOfficial(dubai(), fc, 'example'));
    expect(r.corridors.every((c) => c.status === 'published')).toBe(true);
    expect(r.places.find((p) => p.id === 'DXB-DTN')?.status).toBe('announced');
  });
});
