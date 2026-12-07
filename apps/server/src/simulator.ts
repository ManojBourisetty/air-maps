import {
  bearingDeg,
  destination,
  distanceNm,
  groundSpeedOnTrack,
  LANE_OFFSET_NM,
  offsetPathRight,
  planRoutes,
  VEHICLES,
  type IntentBook,
  type LatLon,
  type Place,
  type RegionData,
  type Route,
  type RoutePreference,
  type RoutingContext,
  type Track,
  type VehicleType,
  type Wind,
} from '@air-maps/core';
import type { TrafficSource } from './sources/types.ts';

interface Segment {
  from: [number, number, number];
  to: [number, number, number];
  startSec: number;
  durSec: number;
  trackDeg: number;
  gsKt: number;
  corridor?: string;
  layerFt?: number;
  onRoad?: boolean;
}

export interface SimFlight {
  id: string;
  callsign: string;
  vehicle: VehicleType;
  origin: string;
  destination: string;
  segments: Segment[];
  startedAt: number;
  /** seconds on the pad before take-off */
  padSec: number;
  totalSec: number;
  route?: Route;
  ownship?: boolean;
  /** Free-flying behaviour for balloons/gliders (no segments). */
  free?: { kind: 'balloon' | 'glider'; center: LatLon; alt: number; phase: number };
  /** Simulated navigation error: drifts off the filed route (exercises conformance monitoring). */
  driftNm?: number;
}

export interface SimulatorOptions {
  data: RegionData;
  /** Returns the live routing context (graph, congestion, weather, airspace, intents). */
  context: () => RoutingContext;
  intents?: IntentBook;
  targets?: Partial<Record<VehicleType, number>>;
  random?: () => number;
  now?: () => number;
}

const AIRLINE_PREFIX = ['ALX', 'SKW', 'NVA', 'ORB', 'ZEN', 'CMT'];
const PREFIX: Partial<Record<VehicleType, string>> = {
  evtol: 'ATX', drone: 'DRN', helicopter: 'HLX', 'flying-car': 'FCR', light: 'N', bizjet: 'BJX', balloon: 'BLN', glider: 'GLD', airship: 'ASH',
};

/** Simulated traffic for one region: every vehicle class, flown along planned routes. */
export class Simulator implements TrafficSource {
  id = 'sim';
  label = 'Simulator';
  flights = new Map<string, SimFlight>();
  private seq = 0;
  private rand: () => number;
  private now: () => number;
  private targets: Record<string, number>;
  readonly defaultTargets: Record<string, number> = {};
  private lastDeparture = new Map<string, number>();
  private warming = false;
  private pads: Place[];
  private airports: Place[];
  private gates: LatLon[];

  constructor(private opts: SimulatorOptions) {
    this.rand = opts.random ?? Math.random;
    this.now = opts.now ?? Date.now;
    const d = opts.data;
    this.pads = d.places.filter((p) => p.kind === 'vertiport' || p.kind === 'airport');
    this.airports = d.places.filter((p) => p.kind === 'airport');
    const vp = d.places.filter((p) => p.kind === 'vertiport').length;
    // Traffic scales with the size of the region's network.
    const s = Math.max(0.5, Math.min(1.4, vp / 10));
    this.targets = {
      evtol: Math.round(32 * s), drone: Math.round(18 * s), helicopter: 4, 'flying-car': Math.round(5 * s),
      airliner: Math.min(10, this.airports.length * 3), bizjet: 2, light: 3, balloon: 1, glider: 2, airship: 1,
    };
    Object.assign(this.defaultTargets, this.targets);
    Object.assign(this.targets, opts.targets);
    this.gates = [0, 72, 144, 216, 288].map((b) => destination(d.region.center, b + 20, 55));
  }

  start() {
    this.warming = true;
    for (const v of Object.keys(this.targets) as VehicleType[]) {
      for (let i = 0; i < this.targets[v]; i++) {
        const f = this.spawn(v);
        if (f && !f.free) f.startedAt -= this.rand() * f.totalSec * 1000 * 0.9;
      }
    }
    this.warming = false;
  }

  stop() {}

  status() {
    return 'ok' as const;
  }

  /** Change how many simulated flights of each class to keep in the air. */
  setTargets(t: Partial<Record<VehicleType, number>>) {
    Object.assign(this.targets, t);
  }

  tick() {
    const now = this.now();
    for (const [id, f] of this.flights) {
      const grace = f.ownship ? 30_000 : 0;
      if (now - f.startedAt > f.totalSec * 1000 + grace) {
        this.flights.delete(id);
        this.opts.intents?.release(id);
      }
    }
    const counts: Record<string, number> = {};
    for (const f of this.flights.values()) if (!f.ownship) counts[f.vehicle] = (counts[f.vehicle] ?? 0) + 1;
    for (const v of Object.keys(this.targets) as VehicleType[]) {
      if ((counts[v] ?? 0) < this.targets[v] && this.rand() < 0.5) this.spawn(v);
    }
  }

  tracks(): Track[] {
    const now = this.now();
    const out: Track[] = [];
    for (const f of this.flights.values()) {
      const t = trackAt(f, now, this.opts.context().wind);
      if (t) out.push({ ...t, region: this.opts.data.region.id });
    }
    return out;
  }

  /** Fly a user-planned route as "ownship" (navigation mode). */
  flyRoute(route: Route, callsign = 'YOU'): SimFlight {
    const f = this.makeFlight(route.vehicle, route.legs[0].from, route.legs.at(-1)!.to, route, this.opts.context().wind, callsign);
    f.ownship = true;
    f.padSec = 5;
    const shift = f.segments[0].startSec - 5;
    for (const s of f.segments) s.startSec -= shift;
    f.totalSec = f.segments.at(-1)!.startSec + f.segments.at(-1)!.durSec + 5;
    this.flights.set(f.id, f);
    this.opts.intents?.reserve(route, f.id);
    return f;
  }

  private pick<T>(xs: T[]): T {
    return xs[Math.floor(this.rand() * xs.length)];
  }

  private nextId(v: VehicleType) {
    this.seq++;
    const num = 100 + Math.floor(this.rand() * 899);
    const prefix = v === 'airliner' ? this.pick(AIRLINE_PREFIX) : PREFIX[v] ?? 'UNK';
    const suffix = v === 'light' ? `${num}${String.fromCharCode(65 + Math.floor(this.rand() * 26))}` : String(num);
    return { id: `${this.opts.data.region.id}-${this.seq}`, callsign: `${prefix}${suffix}` };
  }

  spawn(v: VehicleType): SimFlight | undefined {
    switch (VEHICLES[v].routing) {
      case 'corridor':
        return this.spawnCorridor(v);
      case 'airway':
        return v === 'light' ? this.spawnLight() : this.spawnJet(v);
      default:
        return v === 'airship' ? this.spawnAirship() : v === 'rocket' ? undefined : this.spawnFree(v as 'balloon' | 'glider');
    }
  }

  private spacingOk(key: string, ms: number) {
    if (this.warming) return true;
    if (this.now() - (this.lastDeparture.get(key) ?? -Infinity) < ms) return false;
    this.lastDeparture.set(key, this.now());
    return true;
  }

  private spawnCorridor(v: VehicleType): SimFlight | undefined {
    const ctx = this.opts.context();
    const pads = this.pads.filter((p) => v !== 'drone' || p.kind === 'vertiport');
    for (let attempt = 0; attempt < 6; attempt++) {
      const a = this.pick(pads);
      const b = this.pick(pads);
      const d = distanceNm(a, b);
      if (a.id === b.id || d < 3 || (v === 'drone' && d > 10)) continue;
      if (!this.spacingOk(`${a.id}|${v}`, 75_000)) continue;
      const r = this.rand();
      const preference: RoutePreference = r < 0.55 ? 'fastest' : r < 0.85 ? 'least-congested' : 'quietest';
      // Flying cars start from a street address near the pad and drive there first.
      const from = v === 'flying-car' ? `@${(a.lat + (this.rand() - 0.5) * 0.04).toFixed(4)},${(a.lon + (this.rand() - 0.5) * 0.04).toFixed(4)}` : a.id;
      try {
        const [route] = planRoutes({ from, to: b.id, vehicle: v, alternatives: false, preference }, ctx);
        const f = this.makeFlight(v, a.id, b.id, route, ctx.wind);
        if (v !== 'flying-car' && this.rand() < 0.04) f.driftNm = 1.2;
        this.flights.set(f.id, f);
        this.opts.intents?.reserve(route, f.id);
        return f;
      } catch {
        // unreachable pair (range / airspace / road access) — try another
      }
    }
    return undefined;
  }

  private spawnJet(v: VehicleType): SimFlight | undefined {
    const airports = this.airports.filter((p) => p.finalFromDeg !== undefined);
    if (!airports.length) return undefined;
    const airport = this.pick(airports);
    const gate = this.pick(this.gates);
    const finalFrom = airport.finalFromDeg!;
    const faf = destination(airport, finalFrom, 10);
    const arrival = this.rand() < 0.55;
    if (!this.spacingOk(`${airport.id}|runway`, 150_000)) return undefined;
    const pts: [number, number, number][] = arrival
      ? [[gate.lon, gate.lat, 11000], [faf.lon, faf.lat, 3000], [airport.lon, airport.lat, airport.elevationFt]]
      : (() => {
          const climb = destination(airport, finalFrom + 180, 8);
          return [[airport.lon, airport.lat, airport.elevationFt], [climb.lon, climb.lat, 4000], [gate.lon, gate.lat, 12000]] as [number, number, number][];
        })();
    return this.addSegmentsFlight(v, pts, v === 'bizjet' ? 230 : 210, arrival ? '—' : airport.code!, arrival ? airport.code! : '—');
  }

  private spawnLight(): SimFlight | undefined {
    if (this.airports.length < 2) return undefined;
    const a = this.pick(this.airports);
    const b = this.pick(this.airports.filter((x) => x.id !== a.id));
    const alt = 3500 + Math.floor(this.rand() * 3) * 1000; // VFR above the UAM layers
    const mid = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
    return this.addSegmentsFlight('light', [[a.lon, a.lat, a.elevationFt], [mid.lon, mid.lat, alt], [b.lon, b.lat, b.elevationFt]], 110, a.code!, b.code!);
  }

  private spawnAirship(): SimFlight {
    const c = this.opts.data.region.center;
    const brg = this.rand() * 360;
    const a = destination(c, brg, 18);
    const b = destination(c, brg + 180, 18);
    return this.addSegmentsFlight('airship', [[a.lon, a.lat, 1800], [b.lon, b.lat, 1800]], 35, '—', '—');
  }

  private spawnFree(kind: 'balloon' | 'glider'): SimFlight {
    const c = this.opts.data.region.center;
    const center = destination(c, this.rand() * 360, 4 + this.rand() * 14);
    const { id, callsign } = this.nextId(kind);
    const f: SimFlight = {
      id, callsign, vehicle: kind, origin: '—', destination: '—', segments: [], startedAt: this.now(), padSec: 0,
      totalSec: 15 * 60 + this.rand() * 15 * 60,
      free: { kind, center, alt: kind === 'balloon' ? 1500 + this.rand() * 1500 : 3500 + this.rand() * 2500, phase: this.rand() * Math.PI * 2 },
    };
    this.flights.set(id, f);
    return f;
  }

  private addSegmentsFlight(v: VehicleType, pts: [number, number, number][], kt: number, origin: string, dest: string): SimFlight {
    const { id, callsign } = this.nextId(v);
    const segments = buildSegments(pts, () => kt, this.opts.context().wind);
    const f: SimFlight = {
      id, callsign, vehicle: v, origin, destination: dest, segments, startedAt: this.now(), padSec: 0,
      totalSec: segments.at(-1)!.startSec + segments.at(-1)!.durSec,
    };
    this.flights.set(id, f);
    return f;
  }

  private makeFlight(v: VehicleType, origin: string, dest: string, route: Route, wind?: Wind, callsign?: string): SimFlight {
    const ids = this.nextId(v);
    const legOf = legLookup(route);
    // Fly the keep-right lane, not the corridor centreline.
    const lanePath = offsetPathRight(route.path, LANE_OFFSET_NM[v]);
    const cum = route.profile.map((p) => p.distanceNm);
    const segs = buildSegments(
      lanePath,
      (i) => {
        const leg = legOf(i);
        if (leg?.mode === 'drive') return VEHICLES[v].driveKt ?? 22;
        if (leg?.mode === 'ground') return 18;
        return VEHICLES[v].cruiseKt;
      },
      wind,
      (i) => {
        const leg = legOf(i);
        if (!leg) return {};
        if (leg.mode !== 'air') return { onRoad: true };
        return leg.corridor.startsWith('access:') ? {} : { corridor: leg.corridor, layerFt: leg.layerFt };
      },
      cum,
    );
    const padSec = 40 + this.rand() * 60;
    for (const s of segs) s.startSec += padSec;
    const last = segs.at(-1)!;
    return {
      id: ids.id, callsign: callsign ?? ids.callsign, vehicle: v, origin, destination: dest, segments: segs,
      startedAt: this.now(), padSec, totalSec: last.startSec + last.durSec + 45, route,
    };
  }

  /** Aircraft currently on the pad (pre-departure or post-landing) per place. */
  padOccupancy(): Map<string, number> {
    const now = this.now();
    const m = new Map<string, number>();
    for (const f of this.flights.values()) {
      if (!f.route) continue;
      const el = (now - f.startedAt) / 1000;
      const flightEnd = f.segments.at(-1)!.startSec + f.segments.at(-1)!.durSec;
      if (el >= 0 && el < f.padSec) m.set(f.origin, (m.get(f.origin) ?? 0) + 1);
      else if (el >= flightEnd) m.set(f.destination, (m.get(f.destination) ?? 0) + 1);
    }
    return m;
  }

  arrivalTime(f: SimFlight): number {
    return f.startedAt + (f.segments.at(-1)?.startSec ?? 0) * 1000 + (f.segments.at(-1)?.durSec ?? 0) * 1000;
  }

  /** Scheduled arrivals per destination in [from, to). */
  arrivalsBetween(placeId: string, from: number, to: number): number {
    let n = 0;
    for (const f of this.flights.values()) {
      if (f.destination !== placeId || !f.segments.length) continue;
      const arrive = this.arrivalTime(f);
      if (arrive >= from && arrive < to) n++;
    }
    return n;
  }
}

/** Map a path point index to the route leg it belongs to (via cumulative profile distance). */
function legLookup(route: Route) {
  const bounds: number[] = [];
  let acc = 0;
  for (const l of route.legs) bounds.push((acc += l.distanceNm));
  return (segIndex: number) => {
    const a = route.profile[segIndex]?.distanceNm ?? 0;
    const b = route.profile[segIndex + 1]?.distanceNm ?? a;
    const mid = (a + b) / 2;
    const i = bounds.findIndex((x) => mid <= x + 1e-9);
    return route.legs[i === -1 ? route.legs.length - 1 : i];
  };
}

function buildSegments(
  pts: [number, number, number][],
  speedKt: (i: number) => number,
  wind: Wind | undefined,
  meta: (i: number) => Partial<Segment> = () => ({}),
  cumDist?: number[],
): Segment[] {
  const w = wind ?? { fromDeg: 0, speedKt: 0 };
  const segs: Segment[] = [];
  let t = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = { lon: pts[i][0], lat: pts[i][1] };
    const b = { lon: pts[i + 1][0], lat: pts[i + 1][1] };
    const d = cumDist ? cumDist[i + 1] - cumDist[i] : distanceNm(a, b);
    if (d < 1e-4) continue;
    const m = meta(i);
    const trackDeg = bearingDeg(a, b);
    const gsKt = m.onRoad ? speedKt(i) : groundSpeedOnTrack(trackDeg, speedKt(i), w);
    const durSec = (d / gsKt) * 3600;
    segs.push({ from: pts[i], to: pts[i + 1], startSec: t, durSec, trackDeg, gsKt, ...m });
    t += durSec;
  }
  return segs;
}

function freeTrack(f: SimFlight, el: number, now: number, wind?: Wind): Track {
  const fr = f.free!;
  const base = {
    id: f.id, callsign: f.callsign, vehicle: f.vehicle, source: 'sim' as const, trust: 'simulated' as const, updatedAt: now,
    origin: '—', destination: '—', progress: el / f.totalSec,
  };
  if (fr.kind === 'balloon') {
    // Drifts with the wind (balloons go where the air goes).
    const w = wind ?? { fromDeg: 270, speedKt: 8 };
    const speed = Math.max(3, w.speedKt * 0.6);
    const p = destination(fr.center, w.fromDeg + 180, (speed * el) / 3600);
    return { ...base, lat: p.lat, lon: p.lon, altFt: Math.round(fr.alt + 200 * Math.sin(el / 120)), headingDeg: (w.fromDeg + 180) % 360, groundSpeedKt: Math.round(speed), verticalRateFpm: Math.round(100 * Math.cos(el / 120)) };
  }
  // Glider thermalling: circles while slowly climbing and drifting.
  const ang = fr.phase + el / 25;
  const p = destination(fr.center, (ang * 180) / Math.PI, 0.4);
  return { ...base, lat: p.lat, lon: p.lon, altFt: Math.round(fr.alt + (el % 600)), headingDeg: ((ang * 180) / Math.PI + 90) % 360, groundSpeedKt: 50, verticalRateFpm: 100 };
}

export function trackAt(f: SimFlight, now: number, wind?: Wind): Track | undefined {
  const el = (now - f.startedAt) / 1000;
  if (f.free) return el >= 0 && el <= f.totalSec ? freeTrack(f, el, now, wind) : undefined;
  if (el < f.padSec && !f.ownship) return undefined; // on the pad — counted in occupancy, not drawn
  const segs = f.segments;
  const last = segs.at(-1)!;
  const flightEnd = last.startSec + last.durSec;
  let seg = segs.find((s) => el < s.startSec + s.durSec) ?? last;
  if (el < segs[0].startSec) seg = segs[0];
  const u = Math.max(0, Math.min(1, (el - seg.startSec) / seg.durSec));
  const [lon0, lat0, alt0] = seg.from;
  const [lon1, lat1, alt1] = seg.to;
  const moving = el >= segs[0].startSec && el < flightEnd;
  if (!moving && !f.ownship) return undefined;
  let lat = lat0 + (lat1 - lat0) * u;
  let lon = lon0 + (lon1 - lon0) * u;
  const progress = Math.max(0, Math.min(1, (el - segs[0].startSec) / (flightEnd - segs[0].startSec)));
  if (f.driftNm && progress > 0.3 && !seg.onRoad) {
    const p = destination({ lat, lon }, seg.trackDeg + 90, f.driftNm * Math.min(1, (progress - 0.3) / 0.3));
    lat = p.lat;
    lon = p.lon;
  }
  return {
    id: f.id,
    callsign: f.callsign,
    vehicle: f.vehicle,
    lat,
    lon,
    altFt: Math.round(alt0 + (alt1 - alt0) * u),
    headingDeg: seg.trackDeg,
    groundSpeedKt: moving ? Math.round(seg.gsKt) : 0,
    verticalRateFpm: moving && !seg.onRoad ? Math.round(((alt1 - alt0) / seg.durSec) * 60) : 0,
    source: 'sim',
    trust: 'simulated',
    updatedAt: now,
    origin: f.origin,
    destination: f.destination,
    progress,
    corridor: moving ? seg.corridor : undefined,
    layerFt: moving && alt0 === alt1 ? seg.layerFt : undefined,
    isOwnship: f.ownship,
    onRoad: seg.onRoad && moving ? true : undefined,
  };
}
