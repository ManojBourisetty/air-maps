import {
  bayArea,
  bearingDeg,
  destination,
  distanceNm,
  groundSpeedOnTrack,
  LANE_OFFSET_NM,
  offsetPathRight,
  planRoutes,
  VEHICLES,
  type Place,
  type Route,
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
}

export interface SimFlight {
  id: string;
  callsign: string;
  vehicle: VehicleType;
  origin: string;
  destination: string;
  segments: Segment[];
  startedAt: number;
  /** seconds on the pad before take-off and after landing */
  padSec: number;
  totalSec: number;
  route?: Route;
  ownship?: boolean;
}

export interface SimulatorOptions {
  /** Target number of airborne aircraft per type. */
  targets?: Partial<Record<VehicleType, number>>;
  /** Returns the live routing context (congestion, weather, airspace). */
  context: () => RoutingContext;
  random?: () => number;
  now?: () => number;
}

const AIRLINE_PREFIX = ['UAL', 'SWA', 'ASA', 'DAL', 'AAL', 'JBU'];
const PREFIX: Record<VehicleType, string> = { airliner: '', evtol: 'ATX', drone: 'DRN', helicopter: 'HLX' };
const RUNWAY_FINAL_FROM: Record<string, number> = { KSFO: 104, KOAK: 120, KSJC: 120 };

/** Simulated traffic source: realistic-looking flights flown along planned routes. */
export class Simulator implements TrafficSource {
  id = 'sim';
  label = 'Simulator';
  flights = new Map<string, SimFlight>();
  private seq = 0;
  private rand: () => number;
  private now: () => number;
  private targets: Record<VehicleType, number>;
  /** Last departure time per (origin, vehicle) — departures are spaced like a real vertiport would. */
  private lastDeparture = new Map<string, number>();
  private warming = false;

  constructor(private opts: SimulatorOptions) {
    this.rand = opts.random ?? Math.random;
    this.now = opts.now ?? Date.now;
    this.targets = { evtol: 40, drone: 22, helicopter: 5, airliner: 10, ...opts.targets };
  }

  start() {
    // Warm start: populate with flights already part-way along their routes.
    this.warming = true;
    for (const v of Object.keys(this.targets) as VehicleType[]) {
      for (let i = 0; i < this.targets[v]; i++) {
        const f = this.spawn(v);
        if (f) f.startedAt -= this.rand() * f.totalSec * 1000 * 0.9;
      }
    }
    this.warming = false;
  }

  stop() {}

  status() {
    return 'ok' as const;
  }

  /** Advance the simulation: retire finished flights, spawn replacements. */
  tick() {
    const now = this.now();
    for (const [id, f] of this.flights) {
      if (now - f.startedAt > f.totalSec * 1000 && !f.ownship) this.flights.delete(id);
      else if (f.ownship && now - f.startedAt > f.totalSec * 1000 + 30_000) this.flights.delete(id);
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
      const t = trackAt(f, now);
      if (t) out.push(t);
    }
    return out;
  }

  /** Fly a user-planned route as "ownship" (navigation mode). */
  flyRoute(route: Route, callsign = 'YOU'): SimFlight {
    const ctx = this.opts.context();
    const f = this.makeFlight(route.vehicle, route.legs[0].from, route.legs.at(-1)!.to, route, ctx.wind, callsign);
    f.ownship = true;
    f.padSec = 5;
    f.totalSec = f.segments.at(-1)!.startSec + f.segments.at(-1)!.durSec + f.padSec;
    this.flights.set(f.id, f);
    return f;
  }

  private pick<T>(xs: T[]): T {
    return xs[Math.floor(this.rand() * xs.length)];
  }

  private nextId(v: VehicleType) {
    this.seq++;
    const num = 100 + Math.floor(this.rand() * 899);
    const prefix = v === 'airliner' ? this.pick(AIRLINE_PREFIX) : PREFIX[v];
    return { id: `sim-${this.seq}`, callsign: `${prefix}${num}` };
  }

  spawn(v: VehicleType): SimFlight | undefined {
    return v === 'airliner' ? this.spawnAirliner() : this.spawnLocal(v);
  }

  private spawnLocal(v: VehicleType): SimFlight | undefined {
    const ctx = this.opts.context();
    const pads = bayArea.PLACES.filter((p) => p.kind === 'vertiport' || (v !== 'drone' && p.kind === 'airport'));
    for (let attempt = 0; attempt < 6; attempt++) {
      const a = this.pick(pads);
      const b = this.pick(pads);
      const d = distanceNm(a, b);
      if (a.id === b.id || d < 3 || (v === 'drone' && d > 10)) continue;
      const depKey = `${a.id}|${v}`;
      if (!this.warming && this.now() - (this.lastDeparture.get(depKey) ?? -Infinity) < 75_000) continue;
      // Operators differ: most fly fastest, some avoid congestion or noise — spreads traffic across corridors/layers.
      const r = this.rand();
      const preference = r < 0.55 ? 'fastest' : r < 0.85 ? 'least-congested' : 'quietest';
      try {
        const [route] = planRoutes({ from: a.id, to: b.id, vehicle: v, alternatives: false, preference }, ctx);
        this.lastDeparture.set(depKey, this.now());
        const f = this.makeFlight(v, a.id, b.id, route, ctx.wind);
        this.flights.set(f.id, f);
        return f;
      } catch {
        // unreachable pair (range / airspace) — try another
      }
    }
    return undefined;
  }

  private spawnAirliner(): SimFlight | undefined {
    const airport = this.pick(bayArea.PLACES.filter((p) => RUNWAY_FINAL_FROM[p.id] !== undefined));
    const gate = this.pick(bayArea.AIRLINER_GATES);
    const faf = destination(airport, RUNWAY_FINAL_FROM[airport.id], 10);
    const arrival = this.rand() < 0.55;
    // Runway sequencing: one movement per runway every 3 minutes (approach control's job).
    const seqKey = `${airport.id}|runway`;
    if (!this.warming && this.now() - (this.lastDeparture.get(seqKey) ?? -Infinity) < 180_000) return undefined;
    this.lastDeparture.set(seqKey, this.now());
    const pts: [number, number, number][] = [
      [gate.lon, gate.lat, 11000],
      [faf.lon, faf.lat, 3000],
      [airport.lon, airport.lat, airport.elevationFt],
    ];
    if (!arrival) {
      // Departures climb out straight ahead (opposite the final approach), then turn to the gate.
      const climb = destination(airport, RUNWAY_FINAL_FROM[airport.id] + 180, 8);
      pts.splice(0, 3, [airport.lon, airport.lat, airport.elevationFt], [climb.lon, climb.lat, 4000], [gate.lon, gate.lat, 12000]);
    }
    const { id, callsign } = this.nextId('airliner');
    const segments = buildSegments(pts, 210, this.opts.context().wind);
    const f: SimFlight = {
      id,
      callsign,
      vehicle: 'airliner',
      origin: arrival ? '—' : airport.code!,
      destination: arrival ? airport.code! : '—',
      segments,
      startedAt: this.now(),
      padSec: 0,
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
    const segs = buildSegments(lanePath, VEHICLES[v].cruiseKt, wind, (i) => {
      const leg = legOf(i);
      return leg ? { corridor: leg.corridor, layerFt: leg.layerFt } : {};
    }, route.profile.map((p) => p.distanceNm));
    const padSec = 40 + this.rand() * 60;
    for (const s of segs) s.startSec += padSec;
    const last = segs.at(-1)!;
    return {
      id: ids.id,
      callsign: callsign ?? ids.callsign,
      vehicle: v,
      origin,
      destination: dest,
      segments: segs,
      startedAt: this.now(),
      padSec,
      totalSec: last.startSec + last.durSec + 45,
      route,
    };
  }

  /** Aircraft currently on the pad (pre-departure or post-landing) per place. */
  padOccupancy(): Map<string, number> {
    const now = this.now();
    const m = new Map<string, number>();
    for (const f of this.flights.values()) {
      if (f.vehicle === 'airliner') continue;
      const el = (now - f.startedAt) / 1000;
      const flightEnd = f.segments.at(-1)!.startSec + f.segments.at(-1)!.durSec;
      if (el >= 0 && el < f.padSec) m.set(f.origin, (m.get(f.origin) ?? 0) + 1);
      else if (el >= flightEnd) m.set(f.destination, (m.get(f.destination) ?? 0) + 1);
    }
    return m;
  }

  /** Scheduled arrivals per destination in [from, to). */
  arrivalsBetween(placeId: string, from: number, to: number): number {
    let n = 0;
    for (const f of this.flights.values()) {
      if (f.destination !== placeId) continue;
      const arrive = f.startedAt + (f.segments.at(-1)!.startSec + f.segments.at(-1)!.durSec) * 1000;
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
  tasKt: number,
  wind: Wind | undefined,
  meta: (i: number) => { corridor?: string; layerFt?: number } = () => ({}),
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
    const trackDeg = bearingDeg(a, b);
    const gsKt = groundSpeedOnTrack(trackDeg, tasKt, w);
    const durSec = (d / gsKt) * 3600;
    segs.push({ from: pts[i], to: pts[i + 1], startSec: t, durSec, trackDeg, gsKt, ...meta(i) });
    t += durSec;
  }
  return segs;
}

export function trackAt(f: SimFlight, now: number): Track | undefined {
  const el = (now - f.startedAt) / 1000;
  if (el < f.padSec && !f.ownship) return undefined; // on the pad — counted in occupancy, not drawn
  const segs = f.segments;
  const last = segs.at(-1)!;
  const flightEnd = last.startSec + last.durSec;
  let seg = segs.find((s) => el < s.startSec + s.durSec) ?? last;
  if (el < segs[0].startSec) seg = segs[0];
  const u = Math.max(0, Math.min(1, (el - seg.startSec) / seg.durSec));
  const [lon0, lat0, alt0] = seg.from;
  const [lon1, lat1, alt1] = seg.to;
  const airborne = el >= segs[0].startSec && el < flightEnd;
  if (!airborne && !f.ownship) return undefined;
  return {
    id: f.id,
    callsign: f.callsign,
    vehicle: f.vehicle,
    lat: lat0 + (lat1 - lat0) * u,
    lon: lon0 + (lon1 - lon0) * u,
    altFt: Math.round(alt0 + (alt1 - alt0) * u),
    headingDeg: seg.trackDeg,
    groundSpeedKt: airborne ? Math.round(seg.gsKt) : 0,
    verticalRateFpm: airborne ? Math.round(((alt1 - alt0) / seg.durSec) * 60) : 0,
    source: 'sim',
    trust: 'simulated',
    updatedAt: now,
    origin: f.origin,
    destination: f.destination,
    progress: Math.max(0, Math.min(1, (el - segs[0].startSec) / (flightEnd - segs[0].startSec))),
    corridor: airborne ? seg.corridor : undefined,
    layerFt: airborne && alt0 === alt1 ? seg.layerFt : undefined,
    isOwnship: f.ownship,
  };
}

export type { Place };
