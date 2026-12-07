import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Airspace, AirspaceType, Corridor, Place, RegionData } from '@air-maps/core';

/**
 * Official data import: when a city or authority publishes UAM corridors, vertiports or zones, drop a GeoJSON file
 * named <region-id>.geojson into OFFICIAL_DATA_DIR (default ./official-data) and restart. Published records replace
 * Air Maps' concepts — no code change needed.
 *
 * Feature properties:
 *   Point       { layer: 'vertiport', code, name, status?: existing|announced, pads?, source }
 *   LineString  { layer: 'corridor', from, to, name, layersFt?: number[], capacityPerLayer?, source }   (from/to = place id or code)
 *   Polygon     { layer: 'airspace', name, type, floorFt, ceilingFt, floorRef?, ceilingRef?, source }
 * FeatureCollection-level: { "replaceConceptCorridors": true } drops generated corridors once published ones exist.
 */
export interface OfficialImport {
  places: Place[];
  corridors: Corridor[];
  airspaces: Airspace[];
  replaceConceptCorridors: boolean;
  file: string;
}

const AIRSPACE_TYPES: AirspaceType[] = ['prohibited', 'restricted', 'tfr', 'controlled', 'advisory'];

export class OfficialDataError extends Error {}

export function parseOfficial(region: RegionData, fc: any, file = 'inline'): OfficialImport {
  if (fc?.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new OfficialDataError(`${file}: not a GeoJSON FeatureCollection`);
  const out: OfficialImport = { places: [], corridors: [], airspaces: [], replaceConceptCorridors: fc.replaceConceptCorridors === true, file };
  const known = new Map(region.places.map((p) => [p.id, p]));
  const byCode = new Map(region.places.map((p) => [p.code, p]));
  const prefix = region.places.find((p) => p.kind === 'vertiport')?.id.split('-')[0] ?? region.region.id.toUpperCase();
  const need = (cond: unknown, i: number, msg: string) => {
    if (!cond) throw new OfficialDataError(`${file} feature #${i}: ${msg}`);
  };
  fc.features.forEach((f: any, i: number) => {
    const p = f?.properties ?? {};
    need(typeof p.source === 'string' && p.source.length > 2, i, 'properties.source (the publishing authority) is required');
    const g = f.geometry;
    if (p.layer === 'vertiport') {
      need(g?.type === 'Point', i, 'vertiport must be a Point');
      need(typeof p.code === 'string' && typeof p.name === 'string', i, 'vertiport needs code and name');
      const [lon, lat] = g.coordinates;
      const id = byCode.get(p.code)?.id ?? `${prefix}-${p.code}`;
      const place: Place = {
        ...(known.get(id) ?? {}), id, code: p.code, name: p.name, kind: 'vertiport', city: p.city ?? region.region.name, country: region.region.country,
        region: region.region.id, lat, lon, elevationFt: Number(p.elevationFt ?? 0), pads: Number(p.pads ?? 2), noiseSensitivity: Number(p.noiseSensitivity ?? 0.6),
        status: p.status === 'announced' ? 'announced' : 'existing', statusNote: p.statusNote, source: p.source,
      };
      out.places.push(place);
      known.set(id, place);
      byCode.set(p.code, place);
    } else if (p.layer === 'corridor') {
      need(g?.type === 'LineString' || p.from, i, 'corridor must be a LineString or name from/to');
      const resolve = (x: string) => known.get(x)?.id ?? byCode.get(x)?.id;
      const from = resolve(p.from);
      const to = resolve(p.to);
      need(from && to, i, `corridor endpoints "${p.from}" → "${p.to}" must be known places (add them as vertiports first)`);
      out.corridors.push({
        key: `${from}|${to}`, from: from!, to: to!, name: p.name ?? `${p.from} – ${p.to}`, layersFt: Array.isArray(p.layersFt) ? p.layersFt.map(Number) : [1000, 1500],
        capacityPerLayer: Number(p.capacityPerLayer ?? 4), status: 'published', source: p.source,
      });
    } else if (p.layer === 'airspace') {
      need(g?.type === 'Polygon', i, 'airspace must be a Polygon');
      need(AIRSPACE_TYPES.includes(p.type), i, `airspace type must be one of ${AIRSPACE_TYPES.join(', ')}`);
      out.airspaces.push({
        id: `official-${region.region.id}-${i}`, name: p.name ?? 'Official zone', type: p.type, floorFt: Number(p.floorFt ?? 0), ceilingFt: Number(p.ceilingFt ?? 400),
        floorRef: p.floorRef === 'MSL' ? 'MSL' : 'AGL', ceilingRef: p.ceilingRef === 'MSL' ? 'MSL' : 'AGL', polygon: g.coordinates[0], source: p.source, official: true,
      });
    } else {
      need(false, i, `unknown layer "${p.layer}" (vertiport | corridor | airspace)`);
    }
  });
  return out;
}

/** Merge an import into region data: published places/corridors replace concepts with the same id/endpoints. */
export function applyOfficial(region: RegionData, imp: OfficialImport): RegionData {
  const places = new Map(region.places.map((p) => [p.id, p]));
  for (const p of imp.places) places.set(p.id, p);
  const published = new Set(imp.corridors.flatMap((c) => [`${c.from}|${c.to}`, `${c.to}|${c.from}`]));
  const kept = region.corridors.filter((c) => !published.has(`${c.from}|${c.to}`) && !(imp.replaceConceptCorridors && imp.corridors.length && c.status !== 'published'));
  return {
    ...region,
    region: { ...region.region, dataSource: `${region.region.dataSource} + official import (${imp.file})` },
    places: [...places.values()],
    corridors: [...kept, ...imp.corridors],
    airspaces: [...region.airspaces, ...imp.airspaces],
  };
}

export function loadOfficialData(regions: RegionData[], dir = process.env.OFFICIAL_DATA_DIR ?? 'official-data'): { regions: RegionData[]; loaded: string[] } {
  if (!existsSync(dir)) return { regions, loaded: [] };
  const files = new Set(readdirSync(dir).filter((f) => f.endsWith('.geojson')));
  const loaded: string[] = [];
  const out = regions.map((r) => {
    const name = `${r.region.id}.geojson`;
    if (!files.has(name)) return r;
    const imp = parseOfficial(r, JSON.parse(readFileSync(join(dir, name), 'utf8')), name);
    loaded.push(`${name}: ${imp.places.length} sites, ${imp.corridors.length} corridors, ${imp.airspaces.length} zones`);
    return applyOfficial(r, imp);
  });
  return { regions: out, loaded };
}
