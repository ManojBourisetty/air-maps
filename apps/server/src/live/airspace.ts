import type { Airspace, AirspaceType } from '@air-maps/core';
import { fetchJson } from './http.ts';

/**
 * Official airspace from the authorities' own datasets — replaces the curated/demo zones wherever coverage exists.
 *
 * - United States: FAA Aeronautical Information Services open data (ArcGIS), updated every 56-day AIRAC cycle:
 *   Class airspace, special-use airspace, prohibited areas, national-defense TFR areas, DoD national-security UAS
 *   flight restrictions (14 CFR 99.7, full- and part-time) and the UAS Facility Map (official LAANC ceilings).
 * - Rest of the world: OpenAIP Core API (requires OPENAIP_API_KEY).
 *
 * Coverage is explicit: a point is "verified" only when an official dataset for it was actually loaded.
 */
export type Bounds = [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]

export interface AirspaceProvider {
  id: string;
  label: string;
  /** Could this provider have data for the point (geographic scope + configured)? */
  covers(lat: number, lon: number): boolean;
  /** All zones touching the box, simplified for display and routing. */
  zonesIn(b: Bounds): Promise<Airspace[]>;
  /** Full-detail zones around a point (incl. UAS grid cells) for checks and authorizations. */
  zonesAt(lat: number, lon: number): Promise<Airspace[]>;
}

const FAA_BASE = process.env.FAA_AIS_BASE ?? 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services';
const FAA_SOURCE = 'FAA Aeronautical Information Services (open data)';
const US_BOXES: Bounds[] = [
  [-125.0, 24.3, -66.9, 49.5], // contiguous US
  [-179.9, 51.0, -129.9, 71.5], // Alaska
  [-160.6, 18.8, -154.7, 22.4], // Hawaii
  [-67.4, 17.8, -65.2, 18.6], // Puerto Rico
  [144.5, 13.2, 146.1, 15.4], // Guam / CNMI
];
export const inUS = (lat: number, lon: number) => US_BOXES.some(([a, b, c, d]) => lon >= a && lon <= c && lat >= b && lat <= d);

interface EsriFeature { attributes: Record<string, any>; geometry?: { rings?: number[][][] } }
interface EsriResponse { features?: EsriFeature[]; exceededTransferLimit?: boolean; error?: { message: string } }

/** Esri rings → outer rings only (clockwise in Esri). Holes are ignored, which is conservative for restrictions. */
export function outerRings(rings: number[][][] = []): [number, number][][] {
  const area = (r: number[][]) => r.reduce((s, p, i) => (i ? s + (r[i - 1][0] - p[0]) * (r[i - 1][1] + p[1]) : s), 0);
  const outers = rings.filter((r) => r.length >= 4 && area(r) > 0);
  return (outers.length ? outers : rings.filter((r) => r.length >= 4)).map((r) => r.map(([x, y]) => [x, y] as [number, number]));
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? NaN : Number(v));
/** "400' AGL", "Surface", "1200 MSL" → feet + reference. */
export function parseLimitText(s: string | undefined, fallback: number): { ft: number; ref: 'AGL' | 'MSL' } {
  if (!s || /surface|sfc/i.test(s)) return { ft: s ? 0 : fallback, ref: 'AGL' };
  const m = s.match(/([\d,]+)/);
  return { ft: m ? Number(m[1].replace(/,/g, '')) : fallback, ref: /msl/i.test(s) ? 'MSL' : 'AGL' };
}

/** FAA LOWER/UPPER fields → feet and reference (SFC-coded values are AGL, FL → ×100). */
export function faaLimit(val: unknown, uom: unknown, code: unknown, upper: boolean): { ft: number; ref: 'AGL' | 'MSL' } {
  const v = num(val);
  if (!Number.isFinite(v) || v === -9998) return upper ? { ft: 17_999, ref: 'MSL' } : { ft: 0, ref: 'AGL' }; // -9998 = up to (not incl.) Class A
  if (uom === 'FL') return { ft: v * 100, ref: 'MSL' };
  if (code === 'SFC' || code === 'AGL') return { ft: v, ref: 'AGL' };
  return { ft: v, ref: 'MSL' };
}

type LayerSpec = {
  service: string;
  where?: string;
  fields: string;
  /** Include in region-wide display/routing fetches (the UAS grid is only fetched around points). */
  display: boolean;
  map(a: Record<string, any>): Omit<Airspace, 'polygon' | 'id'> | null;
};

const SUA_TYPE: Record<string, { type: AirspaceType; label: string }> = {
  P: { type: 'prohibited', label: 'Prohibited area' },
  R: { type: 'restricted', label: 'Restricted area' },
  W: { type: 'advisory', label: 'Warning area' },
  A: { type: 'advisory', label: 'Alert area' },
  M: { type: 'advisory', label: 'Military operations area' },
  MOA: { type: 'advisory', label: 'Military operations area' },
  D: { type: 'advisory', label: 'Danger area' },
};

const sua = (a: Record<string, any>): Omit<Airspace, 'polygon' | 'id'> | null => {
  const t = SUA_TYPE[String(a.TYPE_CODE)] ?? { type: 'advisory' as AirspaceType, label: 'Special-use airspace' };
  const lo = faaLimit(a.LOWER_VAL, a.LOWER_UOM, a.LOWER_CODE, false);
  const hi = faaLimit(a.UPPER_VAL, a.UPPER_UOM, a.UPPER_CODE, true);
  return {
    name: `${a.NAME} (${t.label})`, type: t.type, floorFt: lo.ft, floorRef: lo.ref, ceilingFt: hi.ft, ceilingRef: hi.ref,
    notes: a.TIMESOFUSE ? `Times of use: ${a.TIMESOFUSE}${a.CONT_AGENT ? ` · Controlling agency: ${a.CONT_AGENT}` : ''}` : undefined,
  };
};

const FAA_LAYERS: Record<string, LayerSpec> = {
  class: {
    service: 'Class_Airspace',
    // Class A (≥ FL180 everywhere) and Mode C veils are not useful at these scales.
    where: "LOCAL_TYPE <> 'CLASS_A' AND LOCAL_TYPE <> 'MODE C'",
    fields: 'NAME,CLASS,LOCAL_TYPE,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,UPPER_CODE,ICAO_ID',
    display: true,
    map: (a) => {
      const lo = faaLimit(a.LOWER_VAL, a.LOWER_UOM, a.LOWER_CODE, false);
      const hi = faaLimit(a.UPPER_VAL, a.UPPER_UOM, a.UPPER_CODE, true);
      const cls = a.CLASS ? String(a.CLASS) : undefined;
      if (!cls) return null;
      // Class E with a 700/1200 ft floor (E5/E6) is controlled but needs no drone authorization; keep it for crewed routing.
      return { name: String(a.NAME), type: 'controlled', airspaceClass: cls, floorFt: lo.ft, floorRef: lo.ref, ceilingFt: hi.ft, ceilingRef: hi.ref };
    },
  },
  sua: { service: 'Special_Use_Airspace', fields: 'NAME,TYPE_CODE,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,UPPER_CODE,TIMESOFUSE,CONT_AGENT', display: true, map: sua },
  prohibited: { service: 'Prohibited_Areas', fields: 'NAME,TYPE_CODE,LOWER_VAL,LOWER_UOM,LOWER_CODE,UPPER_VAL,UPPER_UOM,UPPER_CODE,TIMESOFUSE', display: true, map: sua },
  nsufr: {
    service: 'DoD_Mar_13',
    fields: 'Facility,Base,Floor,Ceiling,Reason',
    display: true,
    map: (a) => {
      const hi = parseLimitText(a.Ceiling, 400);
      return { name: `${a.Facility || a.Base || 'Restricted facility'} — national-security UAS flight restriction`, type: 'prohibited', floorFt: 0, floorRef: 'AGL', ceilingFt: hi.ft, ceilingRef: hi.ref, notes: '14 CFR 99.7: no drone flights without the facility’s approval' };
    },
  },
  nsufrPart: {
    service: 'Part_Time_National_Security_UAS_Flight_Restrictions',
    fields: 'Facility,Base,Floor,Ceiling,ALERTYPE',
    display: true,
    map: (a) => {
      const hi = parseLimitText(a.Ceiling, 400);
      return { name: `${a.Facility || a.Base || 'Restricted facility'} — part-time UAS flight restriction`, type: 'advisory', floorFt: 0, floorRef: 'AGL', ceilingFt: hi.ft, ceilingRef: hi.ref, notes: 'Active by NOTAM — check NOTAMs before flying' };
    },
  },
  nda: {
    service: 'National_Defense_Airspace_TFR_Areas',
    fields: 'NAME,WKHR_RMK',
    display: true,
    map: (a) => ({ name: String(a.NAME), type: 'advisory', floorFt: 0, floorRef: 'AGL', ceilingFt: 17_999, ceilingRef: 'MSL', notes: `National Defense Airspace — active ${a.WKHR_RMK ?? 'by NOTAM'}` }),
  },
  grid: {
    service: 'FAA_UAS_FacilityMap_Data_V5',
    fields: 'CEILING,APT1_ICAO,APT1_NAME,APT1_LAANC,AIRSPACE_1',
    display: false,
    map: (a) => ({
      name: `UAS facility map: ${a.CEILING} ft (${a.APT1_ICAO ?? a.APT1_NAME ?? 'airport'}, Class ${a.AIRSPACE_1 ?? '?'})`,
      type: 'controlled', floorFt: 0, floorRef: 'AGL', ceilingFt: 400, ceilingRef: 'AGL', uasCeilingFt: Number(a.CEILING) || 0,
      notes: a.APT1_LAANC ? 'LAANC available' : 'LAANC not available at this airport — apply via FAADroneZone',
    }),
  },
};

type Fetch = <T>(url: string) => Promise<T>;
const defaultFetch: Fetch = (url) => fetchJson(url, { timeoutMs: 20_000, retries: 1 });

/** Tiny TTL cache with a size cap (official data changes every 56 days; TFRs are handled by the live TFR feed). */
class TtlCache<V> {
  private m = new Map<string, { at: number; v: Promise<V> }>();
  constructor(private ttlMs: number, private max = 2000) {}
  get(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.m.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.v;
    const v = load();
    this.m.set(key, { at: Date.now(), v });
    v.catch(() => this.m.delete(key)); // never cache failures
    if (this.m.size > this.max) this.m.delete(this.m.keys().next().value!);
    return v;
  }
}

export class FaaAirspace implements AirspaceProvider {
  readonly id = 'faa';
  readonly label = FAA_SOURCE;
  private cache = new TtlCache<Airspace[]>(12 * 3600_000);
  constructor(private fetch: Fetch = defaultFetch, private base = FAA_BASE) {}

  covers(lat: number, lon: number) {
    return inUS(lat, lon);
  }

  private async layer(key: string, b: Bounds, simplifyDeg: number): Promise<Airspace[]> {
    const spec = FAA_LAYERS[key];
    const out: Airspace[] = [];
    for (let offset = 0, page = 0; page < 20; page++) {
      const q = new URLSearchParams({
        where: spec.where ?? '1=1', outFields: spec.fields, geometry: b.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326',
        spatialRel: 'esriSpatialRelIntersects', returnGeometry: 'true', geometryPrecision: '5', resultOffset: String(offset), f: 'json',
      });
      if (simplifyDeg > 0) q.set('maxAllowableOffset', String(simplifyDeg));
      const res = await this.fetch<EsriResponse>(`${this.base}/${spec.service}/FeatureServer/0/query?${q}`);
      if (res.error) throw new Error(`FAA ${spec.service}: ${res.error.message}`);
      const feats = res.features ?? [];
      feats.forEach((f, i) => {
        const z = spec.map(f.attributes);
        if (!z) return;
        outerRings(f.geometry?.rings).forEach((polygon, k) =>
          out.push({ ...z, id: `faa-${key}-${f.attributes.OBJECTID ?? offset + i}-${k}`, polygon, source: FAA_SOURCE, official: true, authority: 'FAA' }),
        );
      });
      if (!res.exceededTransferLimit || !feats.length) break;
      offset += feats.length;
    }
    return out;
  }

  zonesIn(b: Bounds): Promise<Airspace[]> {
    return this.cache.get(`area:${b.map((x) => x.toFixed(3)).join(',')}`, async () => {
      const keys = Object.keys(FAA_LAYERS).filter((k) => FAA_LAYERS[k].display);
      return (await Promise.all(keys.map((k) => this.layer(k, b, 0.0008)))).flat();
    });
  }

  zonesAt(lat: number, lon: number): Promise<Airspace[]> {
    // 0.05° tiles: every check in the same neighbourhood shares one fetch per layer.
    const T = 0.05;
    const x = Math.floor(lon / T) * T;
    const y = Math.floor(lat / T) * T;
    const b: Bounds = [x, y, x + T, y + T];
    return this.cache.get(`tile:${x.toFixed(2)},${y.toFixed(2)}`, async () =>
      (await Promise.all(Object.keys(FAA_LAYERS).map((k) => this.layer(k, b, 0)))).flat(),
    );
  }
}

// ---------------------------------------------------------------- OpenAIP (worldwide)

/** OpenAIP enums (Core API v1 schema). */
const OAIP_TYPE: Record<number, { type: AirspaceType; label: string } | null> = {
  0: { type: 'advisory', label: 'Airspace' },
  1: { type: 'restricted', label: 'Restricted' },
  2: { type: 'advisory', label: 'Danger' },
  3: { type: 'prohibited', label: 'Prohibited' },
  4: { type: 'controlled', label: 'CTR' },
  5: { type: 'advisory', label: 'TMZ' },
  6: { type: 'advisory', label: 'RMZ' },
  7: { type: 'controlled', label: 'TMA' },
  8: { type: 'restricted', label: 'TRA' },
  9: { type: 'restricted', label: 'TSA' },
  10: null, // FIR
  11: null, // UIR
  12: { type: 'advisory', label: 'ADIZ' },
  13: { type: 'controlled', label: 'ATZ' },
  14: { type: 'controlled', label: 'MATZ' },
  15: null, // Airway
  16: { type: 'advisory', label: 'MTR' },
  17: { type: 'advisory', label: 'Alert area' },
  18: { type: 'advisory', label: 'Warning area' },
  19: { type: 'restricted', label: 'Protected area' },
  20: { type: 'controlled', label: 'HTZ' },
  21: { type: 'advisory', label: 'Gliding sector' },
  26: { type: 'controlled', label: 'CTA' },
  28: { type: 'restricted', label: 'Aerial sporting / recreational' },
};
const ICAO_CLASS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

export interface OpenAipAirspace {
  _id: string;
  name: string;
  type: number;
  icaoClass?: number;
  country?: string;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: any };
  upperLimit: { value: number; unit: number; referenceDatum: number };
  lowerLimit: { value: number; unit: number; referenceDatum: number };
}

export function openAipLimit(l: OpenAipAirspace['lowerLimit'] | undefined, upper: boolean): { ft: number; ref: 'AGL' | 'MSL' } {
  if (!l) return upper ? { ft: 60_000, ref: 'MSL' } : { ft: 0, ref: 'AGL' };
  const ft = l.unit === 6 ? l.value * 100 : l.unit === 0 ? l.value * 3.28084 : l.value; // 0 m, 1 ft, 6 FL
  return { ft: Math.round(ft), ref: l.referenceDatum === 0 ? 'AGL' : 'MSL' };
}

export function parseOpenAip(items: OpenAipAirspace[]): Airspace[] {
  const out: Airspace[] = [];
  for (const a of items) {
    // Unknown types are kept as advisory; FIR/UIR/airways (null) are not restrictions.
    const t = a.type in OAIP_TYPE ? OAIP_TYPE[a.type] : { type: 'advisory' as AirspaceType, label: 'Airspace' };
    if (!t) continue;
    const cls = a.icaoClass !== undefined ? ICAO_CLASS[a.icaoClass] : undefined;
    // Class F/G "airspace" is uncontrolled.
    if (t.type === 'controlled' && (cls === 'F' || cls === 'G')) continue;
    const lo = openAipLimit(a.lowerLimit, false);
    const hi = openAipLimit(a.upperLimit, true);
    const polys: number[][][][] = a.geometry.type === 'Polygon' ? [a.geometry.coordinates] : a.geometry.coordinates;
    polys.forEach((p, k) =>
      out.push({
        id: `oaip-${a._id}-${k}`, name: `${a.name} (${t.label}${cls ? `, Class ${cls}` : ''})`, type: t.type, airspaceClass: cls,
        floorFt: lo.ft, floorRef: lo.ref, ceilingFt: hi.ft, ceilingRef: hi.ref,
        polygon: p[0].map(([x, y]) => [x, y] as [number, number]), source: 'OpenAIP (CC BY-NC 4.0)', official: true, authority: a.country,
      }),
    );
  }
  return out;
}

export class OpenAipProvider implements AirspaceProvider {
  readonly id = 'openaip';
  readonly label = 'OpenAIP';
  private cache = new TtlCache<Airspace[]>(24 * 3600_000);
  constructor(private apiKey = process.env.OPENAIP_API_KEY, private fetch: <T>(url: string, init?: RequestInit) => Promise<T> = (u, i) => fetchJson(u, { ...i, timeoutMs: 20_000, retries: 1 })) {}

  covers(lat: number, lon: number) {
    return Boolean(this.apiKey) && !inUS(lat, lon); // FAA is authoritative in the US
  }

  private load(b: Bounds): Promise<Airspace[]> {
    return this.cache.get(b.map((x) => x.toFixed(2)).join(','), async () => {
      const all: OpenAipAirspace[] = [];
      for (let page = 1; page <= 10; page++) {
        const q = new URLSearchParams({ bbox: b.join(','), limit: '1000', page: String(page) });
        const res = await this.fetch<{ items: OpenAipAirspace[]; totalPages: number }>(`https://api.core.openaip.net/api/airspaces?${q}`, {
          headers: { 'x-openaip-api-key': this.apiKey!, accept: 'application/json' },
        });
        all.push(...res.items);
        if (page >= (res.totalPages ?? 1)) break;
      }
      return parseOpenAip(all);
    });
  }

  zonesIn(b: Bounds) {
    return this.load(b);
  }

  zonesAt(lat: number, lon: number) {
    const T = 0.25;
    const x = Math.floor(lon / T) * T;
    const y = Math.floor(lat / T) * T;
    return this.load([x, y, x + T, y + T]);
  }
}

/** Picks the authoritative provider for a point and reports coverage honestly. */
export class OfficialAirspace {
  constructor(readonly providers: AirspaceProvider[]) {}

  providerFor(lat: number, lon: number): AirspaceProvider | undefined {
    return this.providers.find((p) => p.covers(lat, lon));
  }

  /** Zones at a point + whether they came from an official dataset (a failed fetch is "unverified", never "clear"). */
  async at(lat: number, lon: number): Promise<{ zones: Airspace[]; coverage: 'verified' | 'unverified'; sources: string[]; error?: string }> {
    const p = this.providerFor(lat, lon);
    if (!p) return { zones: [], coverage: 'unverified', sources: [] };
    try {
      return { zones: await p.zonesAt(lat, lon), coverage: 'verified', sources: [p.label] };
    } catch (e) {
      return { zones: [], coverage: 'unverified', sources: [], error: `${p.label} unavailable: ${(e as Error).message}` };
    }
  }

  async inBounds(b: Bounds): Promise<{ zones: Airspace[]; provider?: AirspaceProvider }> {
    const p = this.providerFor((b[1] + b[3]) / 2, (b[0] + b[2]) / 2);
    if (!p) return { zones: [] };
    return { zones: await p.zonesIn(b), provider: p };
  }
}
