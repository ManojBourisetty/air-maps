import type { Track, VehicleType } from '@air-maps/core';
import type { TrafficSource } from '../sources/types.ts';
import { fetchJson, PolledFeed } from './http.ts';

/** readsb / tar1090 "v2" aircraft record, as served by adsb.lol, airplanes.live and ADS-B Exchange. */
export interface ReadsbAircraft {
  hex: string;
  type?: string;
  flight?: string;
  r?: string;
  t?: string;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  true_heading?: number;
  baro_rate?: number;
  geom_rate?: number;
  category?: string;
  lat?: number;
  lon?: number;
  seen_pos?: number;
  seen?: number;
  squawk?: string;
  emergency?: string;
  dbFlags?: number;
}

const HELI_TYPES = /^(R22|R44|R66|EC\d\d|H1[2-6]\d|H160|AS\d\d|B06|B407|B412|B429|B505|A109|A119|A139|A169|AW\d{3}|S76|S92|MD\d\d|EH10|UH\d\d|H60|BK17|B47G|EXPL)$/;
const BIZJET_TYPES = /^(C25[ABC]|C5[0-6]\w|C68A|C700|C750|E50P|E55P|E545|E550|GLF\d|GL5T|GL7T|GLEX|CL30|CL35|CL60|F2TH|FA[5-8]X|FA7X|LJ\d\d|H25B|PC24|HDJT|PRM1|BE40|G280|SF50)$/;

/** Emitter category (DO-260B A0–C7) + type designator → Air Maps vehicle class. */
export function classify(category: string | undefined, typeCode: string | undefined, altFt: number, gsKt: number): VehicleType {
  const t = (typeCode ?? '').toUpperCase();
  if (t === 'BALL') return 'balloon';
  if (t === 'GLID') return 'glider';
  if (t === 'SHIP' || t === 'ZEPP') return 'airship';
  if (HELI_TYPES.test(t)) return 'helicopter';
  if (BIZJET_TYPES.test(t)) return 'bizjet';
  switch (category) {
    case 'A7': return 'helicopter';
    case 'B1': return 'glider';
    case 'B2': return 'balloon';
    case 'B6': return 'drone';
    case 'B4': case 'A1': return 'light';
    case 'A2': return gsKt > 250 ? 'bizjet' : 'light';
    case 'A3': case 'A4': case 'A5': return 'airliner';
    case 'A6': return 'bizjet';
    case 'B7': return 'rocket';
  }
  if (altFt > 18000 || gsKt > 250) return 'airliner';
  return 'light';
}

/** LADD (FAA Limiting Aircraft Data Displayed) flag in readsb's dbFlags. */
const LADD = 8;

export function parseReadsb(ac: ReadsbAircraft, nowMs: number, source: Track['source'] = 'adsb'): Track | undefined {
  if (ac.lat == null || ac.lon == null || ac.alt_baro === 'ground') return undefined;
  // C1–C7: surface vehicles and fixed obstacles, not aircraft.
  if (ac.category?.startsWith('C')) return undefined;
  if ((ac.seen_pos ?? 0) > 60) return undefined;
  const altFt = Math.round(typeof ac.alt_geom === 'number' ? ac.alt_geom : typeof ac.alt_baro === 'number' ? ac.alt_baro : 0);
  const gs = Math.round(ac.gs ?? 0);
  const privacy = ((ac.dbFlags ?? 0) & LADD) !== 0;
  const callsign = privacy ? 'PRIVATE' : (ac.flight?.trim() || ac.r || ac.hex.toUpperCase());
  const emergency = ac.emergency && ac.emergency !== 'none' ? ac.emergency : ['7500', '7600', '7700'].includes(ac.squawk ?? '') ? `squawk ${ac.squawk}` : undefined;
  return {
    id: `adsb-${ac.hex.toLowerCase()}`,
    callsign,
    vehicle: classify(ac.category, ac.t, altFt, gs),
    lat: ac.lat,
    lon: ac.lon,
    altFt: Math.max(0, altFt),
    headingDeg: Math.round(ac.track ?? ac.true_heading ?? 0),
    groundSpeedKt: gs,
    verticalRateFpm: Math.round(ac.geom_rate ?? ac.baro_rate ?? 0),
    source,
    // MLAT / TIS-B / ADS-R positions are derived, not self-reported.
    trust: ac.type?.startsWith('adsb') ? 'cooperative' : 'unverified',
    updatedAt: nowMs - Math.round((ac.seen_pos ?? ac.seen ?? 0) * 1000),
    registration: privacy ? undefined : ac.r,
    aircraftType: ac.t,
    emergency,
  };
}

/**
 * Real ADS-B / MLAT traffic from any readsb-v2 compatible aggregator:
 *   adsb.lol (open data, ODbL) — default
 *   airplanes.live, ADS-B Exchange (RapidAPI) — set ADSB_API_BASE and ADSB_API_KEY
 */
export class ReadsbSource extends PolledFeed implements TrafficSource {
  id = 'adsb';
  label: string;
  private latest: Track[] = [];

  constructor(
    private center: { lat: number; lon: number },
    private radiusNm: number,
    private opts: { base?: string; label?: string; apiKey?: string; intervalMs?: number } = {},
  ) {
    // Anonymous public APIs are quota-limited (adsb.lol: ~500 requests/day/IP) — poll gently unless keyed.
    super(opts.intervalMs ?? Number(process.env.ADSB_INTERVAL_MS ?? (opts.apiKey ? 5_000 : 60_000)));
    this.label = opts.label ?? 'ADS-B (adsb.lol, ODbL)';
  }

  tracks() {
    return this.latest;
  }

  status() {
    return super.status(Math.max(90_000, this.intervalMs * 2.5));
  }

  detail() {
    const e = super.detail();
    return e?.includes('rate limited') ? `${e} — set ADSB_API_KEY (or ADSB_API_BASE for your own feeder) for production` : e;
  }

  async poll() {
    const base = this.opts.base ?? 'https://api.adsb.lol';
    const url = `${base}/v2/point/${this.center.lat.toFixed(4)}/${this.center.lon.toFixed(4)}/${Math.min(250, Math.round(this.radiusNm))}`;
    const body = await fetchJson<{ ac?: ReadsbAircraft[]; aircraft?: ReadsbAircraft[]; now?: number }>(url, {
      headers: this.opts.apiKey ? { 'api-auth': this.opts.apiKey } : undefined,
      timeoutMs: 10_000,
      retries: 1,
    });
    const now = typeof body.now === 'number' ? (body.now > 1e12 ? body.now : body.now * 1000) : Date.now();
    this.latest = (body.ac ?? body.aircraft ?? []).flatMap((a) => parseReadsb(a, now) ?? []);
  }
}
