import type { Airspace } from '@air-maps/core';
import { fetchJson, PolledFeed } from './http.ts';

interface TfrListItem { notam_id: string; type: string; facility: string; state: string; description: string; creation_date: string }
interface TfrFeature { properties: { NOTAM_KEY: string; TITLE: string; LEGAL?: string; STATE?: string }; geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] } }

const LIST = 'https://tfr.faa.gov/tfrapi/exportTfrList';
const SHAPES =
  'https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&maxFeatures=1000&outputFormat=application/json&srsname=EPSG:4326';

/** Join the FAA's current TFR list with the TFR shape service → blocking airspace. */
export function parseTfrs(list: TfrListItem[], shapes: { features: TfrFeature[] }, now = Date.now()): Airspace[] {
  const current = new Map(list.map((t) => [t.notam_id, t]));
  const out: Airspace[] = [];
  const parts = new Map<string, number>();
  for (const f of shapes.features) {
    const id = f.properties.NOTAM_KEY.split('-')[0];
    const item = current.get(id);
    if (!item) continue; // shape service keeps expired shapes; only show TFRs on the current list
    const rings = f.geometry.type === 'Polygon' ? [(f.geometry.coordinates as number[][][])[0]] : (f.geometry.coordinates as number[][][][]).map((p) => p[0]);
    rings.forEach((ring) => {
      const n = parts.get(id) ?? 0;
      parts.set(id, n + 1);
      out.push({
        id: `TFR-${id.replace('/', '-')}${n ? `-${n}` : ''}`,
        name: `TFR ${id} · ${item.type}`,
        type: 'tfr',
        floorFt: 0,
        // Altitudes are only in the NOTAM text; treat as surface–FL180 (conservative) and link to the NOTAM.
        ceilingFt: 18000,
        polygon: ring.map(([lon, lat]) => [lon, lat] as [number, number]),
        authority: `FAA ${item.facility}`,
        notes: `${item.description}. Altitudes/times per NOTAM: https://tfr.faa.gov/tfr3/?page=detail_${id.replace('/', '_')}`,
        source: 'FAA TFR service (tfr.faa.gov)',
        validUntil: now + 24 * 3600_000,
      });
    });
  }
  return out;
}

/** US Temporary Flight Restrictions, refreshed every 10 minutes. */
export class TfrFeed extends PolledFeed {
  private zones: Airspace[] = [];
  constructor() {
    super(10 * 60_000);
  }
  async poll() {
    const [list, shapes] = await Promise.all([fetchJson<TfrListItem[]>(LIST, { timeoutMs: 20_000 }), fetchJson<{ features: TfrFeature[] }>(SHAPES, { timeoutMs: 30_000 })]);
    this.zones = parseTfrs(list, shapes);
  }
  areas(): Airspace[] {
    return this.zones;
  }
}
