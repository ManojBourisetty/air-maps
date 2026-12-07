import type { Track, VehicleType } from '@air-maps/core';
import { UtmAuth, type InterUssConfig } from '../authorization/interuss.ts';
import type { TrafficSource } from '../sources/types.ts';

/**
 * Real drone and air-taxi traffic: the three ways it actually reaches a map today.
 *
 * 1. Network Remote ID (ASTM F3411-22a, InterUSS "rid/v2"): Air Maps as a *Display Provider* asks the DSS which
 *    Service Providers have Identification Service Areas in view, then pulls live flights from each SP's
 *    /uss/flights. F3411 caps a display view at a 7 km diagonal, so views are requested by zoomed-in clients.
 * 2. Broadcast Remote ID receivers (Bluetooth/Wi-Fi beacons decoded on the ground, e.g. OpenDroneID receivers)
 *    POST decoded messages to /api/ingest/remoteid.
 * 3. Operators (air-taxi, helicopter, drone-delivery fleets) POST their own telemetry to /api/ingest/telemetry.
 *
 * Air Maps is also a Remote ID *Service Provider* for flights its users fly (RidServiceProvider below).
 */

const M_TO_FT = 3.28084;
const MS_TO_KT = 1.943844;
export const RID_MAX_VIEW_DIAGONAL_KM = 7; // F3411-22a NetMaxDisplayAreaDiagonal
const TRACK_TTL_MS = 30_000;

export type View = [number, number, number, number]; // [minLat, minLon, maxLat, maxLon]

export function viewDiagonalKm([a, b, c, d]: View): number {
  const dy = (c - a) * 111.32;
  const dx = (d - b) * 111.32 * Math.cos((((a + c) / 2) * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

/** F3411 UA type → Air Maps vehicle class (Remote ID is for unmanned aircraft). */
export function ridVehicle(t?: string): VehicleType {
  switch (t) {
    case 'FreeBalloon':
    case 'CaptiveBalloon':
      return 'balloon';
    case 'Airship':
      return 'airship';
    case 'Glider':
      return 'glider';
    default:
      return 'drone';
  }
}

export interface RidFlight {
  id: string;
  aircraft_type?: string;
  simulated?: boolean;
  current_state?: {
    timestamp?: { value: string };
    operational_status?: string;
    position?: { lat: number; lng: number; alt?: number; extrapolated?: boolean };
    track?: number;
    speed?: number;
    vertical_speed?: number;
    height?: { distance: number; reference: string };
  };
}

export function parseRidFlight(f: RidFlight, sp: string, now: number): Track | null {
  const s = f.current_state;
  const p = s?.position;
  if (!s || !p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return null;
  if (s.operational_status === 'Ground') return null;
  const t = s.timestamp?.value ? Date.parse(s.timestamp.value) : now;
  if (now - t > 60_000) return null;
  return {
    id: `rid-${f.id}`,
    callsign: f.id.slice(0, 10).toUpperCase(),
    vehicle: ridVehicle(f.aircraft_type),
    lat: p.lat,
    lon: p.lng,
    altFt: Math.round((p.alt ?? 0) * M_TO_FT),
    headingDeg: s.track ?? 0,
    groundSpeedKt: Math.round((s.speed ?? 0) * MS_TO_KT),
    verticalRateFpm: Math.round((s.vertical_speed ?? 0) * M_TO_FT * 60),
    source: 'remote-id',
    trust: f.simulated ? 'simulated' : 'cooperative',
    updatedAt: t,
    emergency: s.operational_status === 'Emergency' || s.operational_status === 'RemoteIDSystemFailure' ? s.operational_status : undefined,
    origin: sp,
  };
}

/** Network Remote ID Display Provider client (F3411-22a, InterUSS rid/v2). */
export class RemoteIdNetworkSource implements TrafficSource {
  readonly id = 'remoteid-net';
  readonly label = 'Network Remote ID (ASTM F3411)';
  private views = new Map<string, { view: View; until: number }>();
  private found = new Map<string, Track>();
  private timer?: NodeJS.Timeout;
  private lastOk = 0;
  private lastError = '';
  private auth: UtmAuth;
  constructor(
    readonly cfg: Pick<InterUssConfig, 'dssUrl' | 'authUrl' | 'authMode' | 'clientId' | 'clientSecret'>,
    private intervalMs = 3000,
    private now = Date.now,
  ) {
    this.auth = new UtmAuth(cfg);
  }

  /** A zoomed-in client asks to see Remote ID in this view for the next minute (F3411: ≤ 7 km diagonal). */
  requestView(view: View): boolean {
    if (viewDiagonalKm(view) > RID_MAX_VIEW_DIAGONAL_KM) return false;
    const key = view.map((x) => x.toFixed(3)).join(',');
    this.views.set(key, { view, until: this.now() + 60_000 });
    if (this.views.size > 50) this.views.delete(this.views.keys().next().value!);
    return true;
  }

  private async get<T>(url: string, scope: string): Promise<T> {
    const audience = new URL(url).hostname;
    const res = await fetch(url, { headers: { authorization: `Bearer ${await this.auth.token(scope, audience)}` }, signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    if (!res.ok) throw new Error(`${new URL(url).host} HTTP ${res.status}: ${text.slice(0, 120)}`);
    return JSON.parse(text) as T;
  }

  /** One poll: ISAs in each active view → flights from each Service Provider. */
  async poll(): Promise<void> {
    const t = this.now();
    for (const [k, v] of this.views) if (v.until < t) this.views.delete(k);
    for (const { view } of this.views.values()) {
      const [a, b, c, d] = view;
      const area = [[a, b], [a, d], [c, d], [c, b]].map(([la, lo]) => `${la.toFixed(6)},${lo.toFixed(6)}`).join(',');
      const isas = await this.get<{ service_areas?: { uss_base_url: string }[] }>(
        `${this.cfg.dssUrl}/rid/v2/dss/identification_service_areas?area=${area}`,
        'rid.display_provider',
      );
      const sps = [...new Set((isas.service_areas ?? []).map((s) => s.uss_base_url.replace(/\/$/, '')))];
      await Promise.all(
        sps.map(async (sp) => {
          const r = await this.get<{ flights?: RidFlight[] }>(`${sp}/uss/flights?view=${a},${b},${c},${d}&recent_positions_duration=0`, 'rid.display_provider');
          for (const f of r.flights ?? []) {
            const tr = parseRidFlight(f, new URL(sp).host, t);
            if (tr) this.found.set(tr.id, tr);
          }
        }),
      );
    }
    this.lastOk = t;
    this.lastError = '';
  }

  start() {
    const loop = async () => {
      if (this.views.size) await this.poll().catch((e) => (this.lastError = (e as Error).message));
      this.timer = setTimeout(loop, this.intervalMs);
      this.timer.unref();
    };
    void loop();
  }

  stop() {
    clearTimeout(this.timer);
  }

  tracks(): Track[] {
    const t = this.now();
    for (const [k, tr] of this.found) if (t - tr.updatedAt > TRACK_TTL_MS) this.found.delete(k);
    return [...this.found.values()];
  }

  status() {
    if (this.lastError) return 'offline' as const;
    return 'ok' as const;
  }

  detail() {
    if (this.lastError) return this.lastError;
    return this.views.size ? `${this.views.size} view(s) watched` : 'Zoom in (≤ 7 km across) to see network Remote ID';
  }
}

// ---------------------------------------------------------------- Ingest (receivers and operators)

/** Decoded broadcast Remote ID (ASTM F3411 / OpenDroneID message fields). */
export interface BroadcastRid {
  basicId: { uasId: string; uaType?: string | number; idType?: string | number };
  location: {
    latitude: number; longitude: number;
    altitudeGeo?: number; altitudeBaro?: number; height?: number; heightType?: string | number;
    direction?: number; speedHorizontal?: number; speedVertical?: number; status?: string | number; timestamp?: number;
  };
  operatorId?: string;
  receivedAt?: number;
}

/** OpenDroneID UA type codes (F3411 Table 2). */
const ODID_UA: Record<number, string> = { 0: 'NotDeclared', 1: 'Aeroplane', 2: 'Helicopter', 3: 'Gyroplane', 4: 'HybridLift', 5: 'Ornithopter', 6: 'Glider', 7: 'Kite', 8: 'FreeBalloon', 9: 'CaptiveBalloon', 10: 'Airship', 11: 'FreeFallOrParachute', 12: 'Rocket', 13: 'TetheredPoweredAircraft', 14: 'GroundObstacle', 15: 'Other' };

export function parseBroadcastRid(m: BroadcastRid, receiver: string, now: number): Track | null {
  const l = m.location;
  if (!m.basicId?.uasId || !l || !Number.isFinite(l.latitude) || !Number.isFinite(l.longitude) || Math.abs(l.latitude) > 90 || Math.abs(l.longitude) > 180) return null;
  if (l.status === 1 || l.status === 'Ground') return null;
  const uaType = typeof m.basicId.uaType === 'number' ? ODID_UA[m.basicId.uaType] : m.basicId.uaType;
  const alt = l.altitudeGeo ?? l.altitudeBaro;
  const status = typeof l.status === 'number' ? l.status : undefined;
  return {
    id: `brid-${m.basicId.uasId}`,
    callsign: m.basicId.uasId.slice(-10),
    vehicle: ridVehicle(uaType),
    lat: l.latitude,
    lon: l.longitude,
    altFt: Math.round((alt ?? 0) * M_TO_FT),
    headingDeg: l.direction ?? 0,
    groundSpeedKt: Math.round((l.speedHorizontal ?? 0) * MS_TO_KT),
    verticalRateFpm: Math.round((l.speedVertical ?? 0) * M_TO_FT * 60),
    source: 'remote-id',
    trust: 'unverified', // broadcast RID is unauthenticated
    updatedAt: Math.min(now, m.receivedAt ?? now),
    emergency: status === 3 || l.status === 'Emergency' ? 'Remote ID emergency' : undefined,
    origin: `receiver:${receiver}`,
  };
}

/** Operator telemetry (air-taxi / helicopter / delivery fleets). */
export interface OperatorTelemetry {
  id: string;
  callsign?: string;
  vehicle: VehicleType;
  lat: number;
  lon: number;
  altFt: number;
  headingDeg?: number;
  speedKt?: number;
  verticalRateFpm?: number;
  timestamp?: number;
  registration?: string;
  origin?: string;
  destination?: string;
}

const OPERATOR_VEHICLES: VehicleType[] = ['evtol', 'helicopter', 'drone', 'flying-car', 'light', 'bizjet', 'airliner', 'balloon', 'glider', 'airship'];

export function parseTelemetry(t: OperatorTelemetry, operator: string, now: number): Track | null {
  if (!t || typeof t.id !== 'string' || !OPERATOR_VEHICLES.includes(t.vehicle)) return null;
  if (![t.lat, t.lon, t.altFt].every(Number.isFinite) || Math.abs(t.lat) > 90 || Math.abs(t.lon) > 180) return null;
  const ts = t.timestamp ?? now;
  if (now - ts > 60_000 || ts - now > 10_000) return null;
  return {
    id: `op-${operator}-${t.id}`.slice(0, 80),
    callsign: (t.callsign ?? t.id).slice(0, 12),
    vehicle: t.vehicle,
    lat: t.lat,
    lon: t.lon,
    altFt: t.altFt,
    headingDeg: t.headingDeg ?? 0,
    groundSpeedKt: t.speedKt ?? 0,
    verticalRateFpm: t.verticalRateFpm ?? 0,
    source: 'utm',
    trust: 'authenticated', // the operator authenticated with its API key
    updatedAt: ts,
    registration: t.registration,
    origin: t.origin,
    destination: t.destination,
  };
}

/** Holds ingested tracks (receivers + operators); the engine shows those inside each region. */
export class IngestSource implements TrafficSource {
  readonly id = 'ingest';
  readonly label = 'Remote ID receivers & operator telemetry';
  private all = new Map<string, Track>();
  private lastAt = 0;
  constructor(private now = Date.now) {}

  put(tracks: Track[]) {
    for (const t of tracks) this.all.set(t.id, t);
    if (tracks.length) this.lastAt = this.now();
    if (this.all.size > 50_000) this.tracks(); // prune
  }

  start() {}
  stop() {}

  tracks(): Track[] {
    const t = this.now();
    for (const [k, tr] of this.all) if (t - tr.updatedAt > TRACK_TTL_MS) this.all.delete(k);
    return [...this.all.values()];
  }

  status() {
    return this.lastAt && this.now() - this.lastAt < 120_000 ? ('ok' as const) : ('degraded' as const);
  }

  detail() {
    return this.lastAt ? `${this.all.size} tracks` : 'No receivers or operators connected (see /api/ingest docs)';
  }
}

// ---------------------------------------------------------------- Air Maps as a Remote ID Service Provider

/**
 * Publishes Air Maps users' own drone flights to the network (F3411 Service Provider): maintains an
 * Identification Service Area in the DSS around active flights and serves /uss/flights to Display Providers.
 */
export class RidServiceProvider {
  private isa?: { id: string; version: string; until: number };
  private auth: UtmAuth;
  constructor(
    readonly cfg: Pick<InterUssConfig, 'dssUrl' | 'authUrl' | 'authMode' | 'clientId' | 'clientSecret' | 'ussBaseUrl'>,
    private flights: () => Track[],
    private now = Date.now,
  ) {
    this.auth = new UtmAuth(cfg);
  }

  /** F3411 GET /uss/flights?view=lat1,lng1,lat2,lng2 */
  flightsIn(view: View): { timestamp: { value: string; format: 'RFC3339' }; flights: object[] } {
    const [a, b, c, d] = [Math.min(view[0], view[2]), Math.min(view[1], view[3]), Math.max(view[0], view[2]), Math.max(view[1], view[3])];
    const t = new Date(this.now()).toISOString();
    return {
      timestamp: { value: t, format: 'RFC3339' },
      flights: this.flights()
        .filter((f) => f.lat >= a && f.lat <= c && f.lon >= b && f.lon <= d)
        .map((f) => ({
          id: f.id,
          aircraft_type: f.vehicle === 'evtol' ? 'HybridLift' : f.vehicle === 'balloon' ? 'FreeBalloon' : 'Helicopter',
          simulated: f.trust === 'simulated',
          current_state: {
            timestamp: { value: new Date(f.updatedAt).toISOString(), format: 'RFC3339' },
            timestamp_accuracy: 1,
            operational_status: f.emergency ? 'Emergency' : 'Airborne',
            position: { lat: f.lat, lng: f.lon, alt: Math.round(f.altFt / M_TO_FT), accuracy_h: 'HAUnknown', accuracy_v: 'VAUnknown', extrapolated: false },
            track: f.headingDeg,
            speed: Math.round((f.groundSpeedKt / MS_TO_KT) * 10) / 10,
            speed_accuracy: 'SAUnknown',
            vertical_speed: Math.round((f.verticalRateFpm / M_TO_FT / 60) * 10) / 10,
          },
          recent_positions: [],
        })),
    };
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const tok = await this.auth.token('rid.service_provider', new URL(this.cfg.dssUrl).hostname);
    const res = await fetch(`${this.cfg.dssUrl}${path}`, {
      method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`DSS ${method} ${path} → HTTP ${res.status}: ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Keep one ISA covering current flights (create / extend / delete when idle). */
  async sync(isaId: string): Promise<void> {
    const fl = this.flights();
    const t = this.now();
    if (!fl.length) {
      if (this.isa) {
        await this.call('DELETE', `/rid/v2/dss/identification_service_areas/${this.isa.id}/${this.isa.version}`);
        this.isa = undefined;
      }
      return;
    }
    const pad = 0.02;
    const lats = fl.map((f) => f.lat);
    const lons = fl.map((f) => f.lon);
    const [a, b, c, d] = [Math.min(...lats) - pad, Math.min(...lons) - pad, Math.max(...lats) + pad, Math.max(...lons) + pad];
    const until = t + 20 * 60_000;
    const body = {
      extents: {
        volume: {
          outline_polygon: { vertices: [[a, b], [a, d], [c, d], [c, b]].map(([lat, lng]) => ({ lat, lng })) },
          altitude_lower: { value: 0, reference: 'W84', units: 'M' },
          altitude_upper: { value: 3000, reference: 'W84', units: 'M' },
        },
        time_start: { value: new Date(t).toISOString(), format: 'RFC3339' },
        time_end: { value: new Date(until).toISOString(), format: 'RFC3339' },
      },
      uss_base_url: this.cfg.ussBaseUrl,
    };
    const path = this.isa ? `/rid/v2/dss/identification_service_areas/${this.isa.id}/${this.isa.version}` : `/rid/v2/dss/identification_service_areas/${isaId}`;
    const r = await this.call<{ service_area: { id: string; version: string } }>('PUT', path, body);
    this.isa = { id: r.service_area.id, version: r.service_area.version, until };
  }
}
