import { checkSegment } from './airspace.ts';
import { planAirway } from './airway.ts';
import { RoutingError } from './errors.ts';
export { RoutingError } from './errors.ts';
import { distanceNm, groundSpeedOnTrack, lerpLatLon, parsePoint } from './geo.ts';
import { congestionKey, type Edge, type SkyGraph } from './graph.ts';
import type { IntentBook } from './intents.ts';
import type {
  Airspace,
  Corridor,
  LegMode,
  Place,
  ProfilePoint,
  Route,
  RouteLeg,
  RoutePreference,
  RouteRequest,
  RouteWarning,
  Wind,
} from './types.ts';
import { preferredLayers, VEHICLES } from './vehicles.ts';

export interface RoutingContext {
  graph: SkyGraph;
  airspaces: Airspace[];
  /** congestionKey → load factor */
  congestion?: Record<string, number>;
  wind?: Wind;
  now?: number;
  /** 4-D reservations of other flights (strategic deconfliction). */
  intents?: IntentBook;
  /** Worldwide place lookup for airway (fixed-wing) planning across regions. */
  resolvePlace?: (id: string) => Place | undefined;
  region?: string;
}

export const PREFERENCE_LABELS: Record<RoutePreference, string> = {
  fastest: 'Fastest',
  'least-congested': 'Least congested',
  quietest: 'Quietest',
  efficient: 'Most efficient',
};

const CLEARANCE_DELAY_SEC = 90;
const OFF_RULE_LAYER_SEC = 45;
const NO_WIND: Wind = { fromDeg: 0, speedKt: 0 };
const ROAD_DETOUR = 1.3;
const GROUND_KT = 18; // passenger by taxi / transit / foot, door to pad
const BOARDING_SEC = 240;
const CONVERT_SEC = 90; // flying car: road ↔ flight mode
const MAX_ACCESS_NM = { ground: 12, drive: 25, air: 4 };

/** An edge, possibly a virtual "access" edge from/to an arbitrary point. */
interface XEdge extends Edge {
  mode: LegMode;
}

interface Label {
  node: string;
  layer: number; // 0 = on the ground
  g: number;
  f: number;
  tSec: number;
  prev?: Label;
  edge?: XEdge;
}

/** Tiny binary heap keyed on f. */
class MinHeap {
  private a: Label[] = [];
  get size() {
    return this.a.length;
  }
  push(x: Label) {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): Label | undefined {
    const a = this.a;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

interface Endpoints {
  start: Place;
  goal: Place;
  /** node id → extra outgoing virtual edges */
  extra: Map<string, XEdge[]>;
}

function accessMode(vehicle: RouteRequest['vehicle']): LegMode {
  if (vehicle === 'drone') return 'air';
  return VEHICLES[vehicle].roadable ? 'drive' : 'ground';
}

/** Resolve endpoints; "@lat,lon" points get virtual access edges to the nearest pads (gap M4). */
function resolveEndpoints(req: RouteRequest, graph: SkyGraph): Endpoints {
  const extra = new Map<string, XEdge[]>();
  const mode = accessMode(req.vehicle);
  const pads = [...graph.places.values()].filter((p) => (mode === 'air' ? p.kind !== 'spaceport' : p.kind === 'vertiport' || p.kind === 'airport'));
  const corridor = (key: string): Corridor => ({ key, from: '', to: '', name: mode === 'air' ? 'Direct' : 'Road', layersFt: [400], capacityPerLayer: 99 });

  const resolve = (id: string, isStart: boolean): Place => {
    const real = graph.places.get(id);
    if (real) return real;
    const pt = parsePoint(id);
    if (!pt) throw new RoutingError(`Unknown ${isStart ? 'origin' : 'destination'}: ${id}`, 'unknown-place');
    const virt: Place = { id, name: isStart ? 'Start point' : 'Destination point', kind: 'waypoint', ...pt, elevationFt: 0, noiseSensitivity: 0 };
    const near = pads
      .map((p) => ({ p, d: distanceNm(pt, p) }))
      .filter((x) => x.d <= MAX_ACCESS_NM[mode])
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
    if (!near.length) throw new RoutingError(`No vertiport or pad within reach of that point`, 'no-route');
    for (const { p, d } of near) {
      const from = isStart ? virt : p;
      const to = isStart ? p : virt;
      const e: XEdge = {
        corridor: corridor(`access:${p.id}`), from, to, distanceNm: d,
        trackDeg: 0, noise: 0, hazards: [], mode,
      };
      const list = extra.get(from.id) ?? [];
      list.push(e);
      extra.set(from.id, list);
    }
    return virt;
  };
  return { start: resolve(req.from, true), goal: resolve(req.to, false), extra };
}

function roadSec(e: XEdge, vehicle: RouteRequest['vehicle']): number {
  const kt = e.mode === 'drive' ? VEHICLES[vehicle].driveKt ?? GROUND_KT : GROUND_KT;
  return ((e.distanceNm * ROAD_DETOUR) / kt) * 3600 + (e.mode === 'drive' ? CONVERT_SEC : BOARDING_SEC);
}

/**
 * Edge cost in "seconds-equivalent" so the time-based heuristic stays admissible
 * (every penalty is >= 0 and the base is the true travel time).
 */
function airEdgeCost(
  e: XEdge,
  layer: number,
  prevLayer: number,
  pref: RoutePreference,
  ctx: RoutingContext,
  req: RouteRequest,
  clearance: boolean,
  edgePenalty: number,
  enterMs: number,
): { cost: number; seconds: number } {
  const v = VEHICLES[req.vehicle];
  const wind = ctx.wind ?? NO_WIND;
  const gs = groundSpeedOnTrack(e.trackDeg, v.cruiseKt, wind);
  const cruiseSec = (e.distanceNm / gs) * 3600;
  const climbSec = (Math.abs(layer - prevLayer) / v.climbFpm) * 60;
  const load = ctx.congestion?.[congestionKey(e.corridor.key, layer)] ?? 0;
  const seconds = cruiseSec + climbSec;

  let cost = seconds;
  cost += cruiseSec * Math.max(0, load - 0.6) * 0.8;
  if (clearance) cost += CLEARANCE_DELAY_SEC;
  if (e.mode === 'air' && !e.corridor.key.startsWith('access:') && !preferredLayers(req.vehicle, e.trackDeg).includes(layer)) cost += OFF_RULE_LAYER_SEC;
  if (ctx.intents && !e.corridor.key.startsWith('access:')) {
    const occ = ctx.intents.occupancy(e.corridor.key, layer, enterMs, enterMs + seconds * 1000);
    if (occ >= e.corridor.capacityPerLayer) cost += cruiseSec * 4; // fully reserved → strongly avoid
  }
  cost += e.hazards.length * 10;

  switch (pref) {
    case 'least-congested':
      cost += cruiseSec * load * 3;
      break;
    case 'quietest':
      cost += cruiseSec * e.noise * 2.5 * Math.sqrt(1500 / layer) + e.hazards.length * 60;
      break;
    case 'efficient':
      cost += climbSec * 1.5 + cruiseSec * (layer / 2500) * 0.15;
      break;
  }
  return { cost: cost * edgePenalty, seconds };
}

function searchRoute(
  req: RouteRequest,
  pref: RoutePreference,
  ctx: RoutingContext,
  ends: Endpoints,
  edgePenalties: Map<string, number> = new Map(),
): Label | undefined {
  const { graph } = ctx;
  const vehicle = VEHICLES[req.vehicle];
  const { start, goal, extra } = ends;
  const wind = ctx.wind ?? NO_WIND;
  const t0 = req.departAt ?? ctx.now ?? Date.now();
  const fastestGs = vehicle.cruiseKt + wind.speedKt;
  const h = (p: Place) => (distanceNm(p, goal) / fastestGs) * 3600;

  const open = new MinHeap();
  const best = new Map<string, number>();
  open.push({ node: start.id, layer: 0, g: 0, f: h(start), tSec: 0 });
  best.set(`${start.id}|0`, 0);
  const placeOf = (id: string) => graph.places.get(id) ?? (id === goal.id ? goal : start);

  while (open.size) {
    const cur = open.pop()!;
    if (cur.node === goal.id && cur.prev) return cur;
    if (cur.g > (best.get(`${cur.node}|${cur.layer}`) ?? Infinity)) continue;

    const edges: XEdge[] = [
      ...(graph.adjacency.get(cur.node) ?? []).map((e) => ({ ...e, mode: 'air' as LegMode })),
      ...(extra.get(cur.node) ?? []),
    ];
    for (const e of edges) {
      const push = (layer: number, cost: number, seconds: number) => {
        const g = cur.g + cost;
        const key = `${e.to.id}|${layer}`;
        if (g >= (best.get(key) ?? Infinity)) return;
        best.set(key, g);
        open.push({ node: e.to.id, layer, g, f: g + h(placeOf(e.to.id)), tSec: cur.tSec + seconds, prev: cur, edge: e });
      };

      if (e.mode !== 'air') {
        // Road access: out of the start point on the ground, or into the goal after landing.
        if (e.from.id === start.id && cur.layer === 0) {
          const s = roadSec(e, req.vehicle);
          push(0, s, s);
        } else if (e.to.id === goal.id && cur.layer !== 0) {
          const s = (cur.layer / vehicle.climbFpm) * 60 + roadSec(e, req.vehicle);
          push(0, s, s);
        }
        continue;
      }

      for (const layer of vehicle.allowedLayersFt) {
        if (!e.corridor.layersFt.includes(layer)) continue;
        const check = checkSegment(e.from, e.to, layer, ctx.airspaces, t0 + cur.tSec * 1000);
        if (check.blockedBy.length) continue;
        const { cost, seconds } = airEdgeCost(
          e, layer, cur.layer, pref, ctx, req, check.clearanceFrom.length > 0,
          edgePenalties.get(e.corridor.key) ?? 1, t0 + cur.tSec * 1000,
        );
        push(layer, cost, seconds);
      }
    }
  }
  return undefined;
}

function turnWord(prev: number, next: number): string | undefined {
  const d = ((next - prev + 540) % 360) - 180;
  if (Math.abs(d) < 20) return undefined;
  return d > 0 ? 'Turn right' : 'Turn left';
}

export const fmtFt = (ft: number) => `${Math.round(ft).toLocaleString('en-US')} ft`;
export const fmtHdg = (d: number) => `${String(Math.round(d) % 360).padStart(3, '0')}°`;
const fmtNm = (nm: number) => `${(nm * 1.852).toFixed(1)} km`;
const fmtMin = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;

function buildRoute(end: Label, req: RouteRequest, pref: RoutePreference, ctx: RoutingContext, ends: Endpoints): Route {
  const steps: Label[] = [];
  for (let l: Label | undefined = end; l?.edge; l = l.prev) steps.unshift(l);
  const v = VEHICLES[req.vehicle];
  const wind = ctx.wind ?? NO_WIND;
  const congestion = ctx.congestion ?? {};
  const departAt = req.departAt ?? ctx.now ?? Date.now();
  const warnings: RouteWarning[] = [];
  const clearances = new Set<string>();
  const hazards = new Map<string, string>();
  const fullyReserved: string[] = [];

  const legs: RouteLeg[] = [];
  const path: [number, number, number][] = [];
  const profile: ProfilePoint[] = [];
  let dist = 0;
  let duration = 0;
  let airSec = 0;
  let climbSecTotal = 0;
  let congestionWeighted = 0;
  let noiseWeighted = 0;
  let airDist = 0;

  const origin = ends.start;
  const dest = ends.goal;
  const airIdx = steps.map((s, i) => (s.edge!.mode === 'air' ? i : -1)).filter((i) => i >= 0);
  const firstAir = airIdx[0];
  const lastAir = airIdx[airIdx.length - 1];
  path.push([origin.lon, origin.lat, origin.elevationFt]);
  profile.push({ distanceNm: 0, altFt: origin.elevationFt });

  steps.forEach((s, i) => {
    const e = s.edge!;
    const legStart = departAt + duration * 1000;

    if (e.mode !== 'air') {
      const roadNm = e.distanceNm * ROAD_DETOUR;
      const sec = roadSec(e, req.vehicle);
      const into = i > lastAir;
      const instruction =
        e.mode === 'drive'
          ? into
            ? `Land at ${e.from.name}, convert to drive mode and drive ${fmtNm(roadNm)} to your destination (≈${fmtMin(sec)})`
            : `Drive ${fmtNm(roadNm)} to the ${e.to.name} take-off pad and convert to flight mode (≈${fmtMin(sec)})`
          : into
            ? `Leave ${e.from.name} and travel ${fmtNm(roadNm)} by road to your destination (≈${fmtMin(sec)})`
            : `Travel ${fmtNm(roadNm)} by road to ${e.to.name} and board (≈${fmtMin(sec)})`;
      legs.push({
        from: e.from.id, to: e.to.id, mode: e.mode, corridor: e.corridor.key, corridorName: e.mode === 'drive' ? 'Road (drive mode)' : 'Road',
        layerFt: 0, distanceNm: roadNm, durationSec: sec, headingDeg: 0, congestion: 0, instruction,
      });
      dist += roadNm;
      duration += sec;
      path.push([e.to.lon, e.to.lat, e.to.elevationFt]);
      profile.push({ distanceNm: dist, altFt: 0 });
      return;
    }

    const prevLayer = i === firstAir ? e.from.elevationFt : steps[i - 1].layer;
    const gs = groundSpeedOnTrack(e.trackDeg, v.cruiseKt, wind);
    const cruiseSec = (e.distanceNm / gs) * 3600;
    const climbSec = (Math.abs(s.layer - prevLayer) / v.climbFpm) * 60;
    const load = congestion[congestionKey(e.corridor.key, s.layer)] ?? 0;
    const check = checkSegment(e.from, e.to, s.layer, ctx.airspaces, legStart);
    check.clearanceFrom.forEach((z) => clearances.add(z.name));
    e.hazards.forEach((hz) => hazards.set(hz.id, hz.name));
    if (ctx.intents && !e.corridor.key.startsWith('access:')) {
      const occ = ctx.intents.occupancy(e.corridor.key, s.layer, legStart, legStart + (cruiseSec + climbSec) * 1000);
      if (occ >= e.corridor.capacityPerLayer) fullyReserved.push(`${e.corridor.name} @ ${fmtFt(s.layer)}`);
    }

    const transNm = Math.min(e.distanceNm * 0.45, (climbSec / 3600) * gs);
    if (transNm > 0.01) {
      const p = lerpLatLon(e.from, e.to, transNm / e.distanceNm);
      path.push([p.lon, p.lat, s.layer]);
      profile.push({ distanceNm: dist + transNm, altFt: s.layer });
    }

    const corridorTxt = e.corridor.key.startsWith('access:') ? 'a direct track' : `corridor ${e.corridor.name}`;
    let instruction: string;
    if (i === firstAir) {
      instruction = `Depart ${e.from.name}, climb to ${fmtFt(s.layer)} and join ${corridorTxt} heading ${fmtHdg(e.trackDeg)}`;
    } else {
      const turn = turnWord(steps[i - 1].edge!.trackDeg, e.trackDeg);
      const vert = s.layer > prevLayer ? `climb to ${fmtFt(s.layer)}` : s.layer < prevLayer ? `descend to ${fmtFt(s.layer)}` : '';
      const parts = [turn ? `${turn} heading ${fmtHdg(e.trackDeg)}` : `Continue heading ${fmtHdg(e.trackDeg)}`];
      if (vert) parts.push(vert);
      instruction = `At ${e.from.name}: ${parts.join(', ')} onto ${corridorTxt}`;
    }

    const leg: RouteLeg = {
      from: e.from.id, to: e.to.id, mode: 'air', corridor: e.corridor.key,
      corridorName: e.corridor.key.startsWith('access:') ? 'Direct' : e.corridor.name,
      layerFt: s.layer, distanceNm: e.distanceNm, durationSec: cruiseSec + climbSec, headingDeg: e.trackDeg, congestion: load, instruction,
    };
    legs.push(leg);
    dist += e.distanceNm;
    airDist += e.distanceNm;
    duration += cruiseSec + climbSec;
    airSec += cruiseSec;
    climbSecTotal += climbSec;
    congestionWeighted += load * e.distanceNm;
    noiseWeighted += e.noise * Math.sqrt(1500 / s.layer) * e.distanceNm;

    if (i === lastAir) {
      const landAt = e.to;
      const descentSec = (Math.abs(s.layer - landAt.elevationFt) / v.climbFpm) * 60;
      const descNm = Math.min(e.distanceNm * 0.45, (descentSec / 3600) * gs);
      const p = lerpLatLon(e.from, e.to, 1 - descNm / e.distanceNm);
      path.push([p.lon, p.lat, s.layer]);
      profile.push({ distanceNm: dist - descNm, altFt: s.layer });
      path.push([landAt.lon, landAt.lat, landAt.elevationFt]);
      profile.push({ distanceNm: dist, altFt: landAt.elevationFt });
      duration += descentSec;
      leg.durationSec += descentSec;
      climbSecTotal += descentSec;
      leg.instruction += `, then descend and land at ${landAt.name}`;
    } else {
      path.push([e.to.lon, e.to.lat, s.layer]);
      profile.push({ distanceNm: dist, altFt: s.layer });
    }
  });

  if (clearances.size) warnings.push({ code: 'clearance-required', message: `ATC clearance required: ${[...clearances].join(', ')}` });
  if (fullyReserved.length) {
    warnings.push({ code: 'intent-conflict', message: `Fully reserved by other flights at your time: ${fullyReserved.join(', ')} — expect holding or depart later` });
  }
  if (hazards.size) warnings.push({ code: 'hazard-overflight', message: `Overflies sensitive ground: ${[...hazards.values()].join(', ')}` });
  const enduranceSec = (v.rangeNm / v.cruiseKt) * 3600;
  const energyPct = ((airSec + climbSecTotal * 1.6) / enduranceSec) * 100;
  if (energyPct > 100) {
    throw new RoutingError(`${v.label} cannot reach ${dest.name} on one charge (${Math.round(energyPct)}% energy needed)`, 'out-of-range');
  }
  if (energyPct > (1 - v.reserveFraction) * 100) {
    warnings.push({
      code: 'low-reserve',
      message: `Arrives with ${Math.max(0, Math.round(100 - energyPct))}% energy — below ${Math.round(v.reserveFraction * 100)}% reserve`,
    });
  }
  const avgCongestion = airDist ? congestionWeighted / airDist : 0;
  if (avgCongestion > 0.7) warnings.push({ code: 'congested', message: `Heavy traffic on this route (${congestionLabel(avgCongestion)})` });

  return {
    id: `${req.from}-${req.to}-${req.vehicle}-${pref}-${legs.map((l) => `${l.corridor}@${l.layerFt}`).join('.')}`,
    preference: pref,
    label: PREFERENCE_LABELS[pref],
    vehicle: req.vehicle,
    region: ctx.region,
    legs,
    path,
    profile,
    distanceNm: dist,
    durationSec: duration,
    energyPct,
    maxAltFt: Math.max(...legs.map((l) => l.layerFt)),
    congestion: avgCongestion,
    noiseScore: airDist ? noiseWeighted / airDist : 0,
    warnings,
    departAt,
    arriveAt: departAt + duration * 1000,
  };
}

const signature = (r: Route) => r.legs.map((l) => l.corridor).join('>');

/**
 * Plan a route (and optionally alternatives) for any routable vehicle.
 * Corridor vehicles (eVTOL, drone, helicopter, flying car) use the 3-D corridor graph;
 * fixed-wing aircraft use worldwide great-circle airway planning.
 * Throws RoutingError if no route exists.
 */
export function planRoutes(req: RouteRequest, ctx: RoutingContext): Route[] {
  const profile = VEHICLES[req.vehicle];
  if (!profile) throw new RoutingError(`Unknown vehicle "${req.vehicle}"`, 'unsupported-vehicle');
  if (profile.routing === 'none') {
    throw new RoutingError(`${profile.label}s are tracked but not routed (they follow launch, wind or soaring conditions)`, 'unsupported-vehicle');
  }
  if (req.from === req.to) throw new RoutingError('Origin and destination are the same', 'no-route');
  if (profile.routing === 'airway') return planAirway(req, ctx);

  const ends = resolveEndpoints(req, ctx.graph);
  const primaryPref = req.preference ?? 'fastest';
  const prefs: RoutePreference[] =
    req.alternatives === false
      ? [primaryPref]
      : [primaryPref, ...(['fastest', 'least-congested', 'quietest'] as RoutePreference[]).filter((p) => p !== primaryPref)];

  const routes: Route[] = [];
  const seen = new Set<string>();
  let rangeError: RoutingError | undefined;

  const tryAdd = (label: Label | undefined, pref: RoutePreference) => {
    if (!label) return;
    try {
      const r = buildRoute(label, req, pref, ctx, ends);
      if (seen.has(signature(r))) return;
      seen.add(signature(r));
      routes.push(r);
    } catch (err) {
      if (err instanceof RoutingError && err.code === 'out-of-range') rangeError ??= err;
      else throw err;
    }
  };

  for (const pref of prefs) tryAdd(searchRoute(req, pref, ctx, ends), pref);

  // Like Google Maps: if every preference lands on the same corridors, find a genuinely different option.
  if (req.alternatives !== false && routes.length < 2 && routes[0]) {
    const penalties = new Map(routes[0].legs.filter((l) => l.mode === 'air').map((l) => [l.corridor, 1.6]));
    const before = routes.length;
    tryAdd(searchRoute(req, primaryPref, ctx, ends, penalties), primaryPref);
    if (routes.length > before) routes[routes.length - 1].label = 'Alternative';
  }

  if (!routes.length) {
    if (rangeError) throw rangeError;
    throw new RoutingError('No route found — destination may be enclosed by restricted airspace', 'no-route');
  }
  return routes;
}

export function congestionLabel(load: number): 'Light' | 'Moderate' | 'Heavy' | 'Saturated' {
  if (load < 0.4) return 'Light';
  if (load < 0.7) return 'Moderate';
  if (load < 1) return 'Heavy';
  return 'Saturated';
}
