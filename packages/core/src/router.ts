import { checkSegment } from './airspace.ts';
import { distanceNm, groundSpeedOnTrack, lerpLatLon } from './geo.ts';
import { congestionKey, type Edge, type SkyGraph } from './graph.ts';
import type {
  Airspace,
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
}

export class RoutingError extends Error {
  constructor(
    message: string,
    public code: 'unknown-place' | 'no-route' | 'out-of-range' | 'unsupported-vehicle',
  ) {
    super(message);
  }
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

interface Label {
  node: string;
  layer: number; // 0 = on the ground
  g: number;
  f: number;
  prev?: Label;
  edge?: Edge;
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

/**
 * Edge cost in "seconds-equivalent" so the time-based heuristic stays admissible
 * (every penalty is >= 0 and the base is the true flying time).
 */
function edgeCost(
  e: Edge,
  layer: number,
  prevLayer: number,
  pref: RoutePreference,
  ctx: Required<Pick<RoutingContext, 'congestion' | 'wind'>>,
  vehicle: RouteRequest['vehicle'],
  clearance: boolean,
  edgePenalty: number,
): number {
  const v = VEHICLES[vehicle];
  const gs = groundSpeedOnTrack(e.trackDeg, v.cruiseKt, ctx.wind);
  const cruiseSec = (e.distanceNm / gs) * 3600;
  const climbSec = (Math.abs(layer - prevLayer) / v.climbFpm) * 60;
  const load = ctx.congestion[congestionKey(e.corridor.key, layer)] ?? 0;

  let cost = cruiseSec + climbSec;
  // Congestion slows everyone a little (spacing/holding) once a layer gets busy.
  cost += cruiseSec * Math.max(0, load - 0.6) * 0.8;
  if (clearance) cost += CLEARANCE_DELAY_SEC;
  if (!preferredLayers(vehicle, e.trackDeg).includes(layer)) cost += OFF_RULE_LAYER_SEC;

  switch (pref) {
    case 'least-congested':
      cost += cruiseSec * load * 3;
      break;
    case 'quietest':
      // Lower layers over sensitive ground are louder for people below.
      cost += cruiseSec * e.noise * 2.5 * Math.sqrt(1500 / layer);
      break;
    case 'efficient':
      cost += climbSec * 1.5 + cruiseSec * (layer / 2500) * 0.15;
      break;
  }
  return cost * edgePenalty;
}

function searchRoute(
  req: RouteRequest,
  pref: RoutePreference,
  ctx: RoutingContext,
  edgePenalties: Map<string, number> = new Map(),
): Label | undefined {
  const { graph } = ctx;
  const vehicle = VEHICLES[req.vehicle];
  const start = graph.places.get(req.from)!;
  const goal = graph.places.get(req.to)!;
  const wind = ctx.wind ?? NO_WIND;
  const congestion = ctx.congestion ?? {};
  const t = req.departAt ?? ctx.now ?? Date.now();
  const fastestGs = vehicle.cruiseKt + wind.speedKt;
  const h = (id: string) => (distanceNm(graph.places.get(id)!, goal) / fastestGs) * 3600;

  const open = new MinHeap();
  const best = new Map<string, number>();
  open.push({ node: start.id, layer: 0, g: 0, f: h(start.id) });
  best.set(`${start.id}|0`, 0);

  while (open.size) {
    const cur = open.pop()!;
    if (cur.node === goal.id && cur.layer !== 0) return cur;
    if (cur.g > (best.get(`${cur.node}|${cur.layer}`) ?? Infinity)) continue;

    for (const e of graph.adjacency.get(cur.node) ?? []) {
      // Only airports/vertiports at the ends of a trip; waypoints and other pads can be overflown.
      for (const layer of vehicle.allowedLayersFt) {
        if (!e.corridor.layersFt.includes(layer)) continue;
        const check = checkSegment(e.from, e.to, layer, ctx.airspaces, t);
        if (check.blockedBy.length) continue;
        const g =
          cur.g +
          edgeCost(
            e,
            layer,
            cur.layer,
            pref,
            { congestion, wind },
            req.vehicle,
            check.clearanceFrom.length > 0,
            edgePenalties.get(e.corridor.key) ?? 1,
          );
        const key = `${e.to.id}|${layer}`;
        if (g >= (best.get(key) ?? Infinity)) continue;
        best.set(key, g);
        open.push({ node: e.to.id, layer, g, f: g + h(e.to.id), prev: cur, edge: e });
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

const fmtFt = (ft: number) => `${ft.toLocaleString('en-US')} ft`;
const fmtHdg = (d: number) => `${String(Math.round(d) % 360).padStart(3, '0')}°`;

function buildRoute(end: Label, req: RouteRequest, pref: RoutePreference, ctx: RoutingContext): Route {
  const steps: Label[] = [];
  for (let l: Label | undefined = end; l?.edge; l = l.prev) steps.unshift(l);
  const v = VEHICLES[req.vehicle];
  const wind = ctx.wind ?? NO_WIND;
  const congestion = ctx.congestion ?? {};
  const departAt = req.departAt ?? ctx.now ?? Date.now();
  const warnings: RouteWarning[] = [];
  const clearances = new Set<string>();

  const legs: RouteLeg[] = [];
  const path: [number, number, number][] = [];
  const profile: ProfilePoint[] = [];
  let dist = 0;
  let duration = 0;
  let climbSecTotal = 0;
  let cruiseSecTotal = 0;
  let congestionWeighted = 0;
  let noiseWeighted = 0;

  const origin = steps[0].edge!.from;
  const dest = steps[steps.length - 1].edge!.to;
  path.push([origin.lon, origin.lat, origin.elevationFt]);
  profile.push({ distanceNm: 0, altFt: origin.elevationFt });

  steps.forEach((s, i) => {
    const e = s.edge!;
    const prevLayer = i === 0 ? origin.elevationFt : steps[i - 1].layer;
    const gs = groundSpeedOnTrack(e.trackDeg, v.cruiseKt, wind);
    const cruiseSec = (e.distanceNm / gs) * 3600;
    const climbSec = (Math.abs(s.layer - prevLayer) / v.climbFpm) * 60;
    const load = congestion[congestionKey(e.corridor.key, s.layer)] ?? 0;
    const check = checkSegment(e.from, e.to, s.layer, ctx.airspaces, departAt);
    check.clearanceFrom.forEach((z) => clearances.add(z.name));

    // Vertical transition happens over the first part of the leg.
    const transNm = Math.min(e.distanceNm * 0.45, (climbSec / 3600) * gs);
    if (transNm > 0.01) {
      const p = lerpLatLon(e.from, e.to, transNm / e.distanceNm);
      path.push([p.lon, p.lat, s.layer]);
      profile.push({ distanceNm: dist + transNm, altFt: s.layer });
    }

    let instruction: string;
    const corridorTxt = `corridor ${e.corridor.name}`;
    if (i === 0) {
      instruction = `Depart ${e.from.name}, climb to ${fmtFt(s.layer)} and join ${corridorTxt} heading ${fmtHdg(e.trackDeg)}`;
    } else {
      const turn = turnWord(steps[i - 1].edge!.trackDeg, e.trackDeg);
      const vert =
        s.layer > prevLayer ? `climb to ${fmtFt(s.layer)}` : s.layer < prevLayer ? `descend to ${fmtFt(s.layer)}` : '';
      const parts = [turn ? `${turn} heading ${fmtHdg(e.trackDeg)}` : `Continue heading ${fmtHdg(e.trackDeg)}`];
      if (vert) parts.push(vert);
      instruction = `At ${e.from.name}: ${parts.join(', ')} onto ${corridorTxt}`;
    }

    legs.push({
      from: e.from.id,
      to: e.to.id,
      corridor: e.corridor.key,
      corridorName: e.corridor.name,
      layerFt: s.layer,
      distanceNm: e.distanceNm,
      durationSec: cruiseSec + climbSec,
      headingDeg: e.trackDeg,
      congestion: load,
      instruction,
    });

    dist += e.distanceNm;
    duration += cruiseSec + climbSec;
    climbSecTotal += climbSec;
    cruiseSecTotal += cruiseSec;
    congestionWeighted += load * e.distanceNm;
    noiseWeighted += e.noise * Math.sqrt(1500 / s.layer) * e.distanceNm;

    const isLast = i === steps.length - 1;
    if (isLast) {
      const descentSec = (Math.abs(s.layer - dest.elevationFt) / v.climbFpm) * 60;
      const descNm = Math.min(e.distanceNm * 0.45, (descentSec / 3600) * gs);
      const p = lerpLatLon(e.from, e.to, 1 - descNm / e.distanceNm);
      path.push([p.lon, p.lat, s.layer]);
      profile.push({ distanceNm: dist - descNm, altFt: s.layer });
      path.push([dest.lon, dest.lat, dest.elevationFt]);
      profile.push({ distanceNm: dist, altFt: dest.elevationFt });
      duration += descentSec;
      climbSecTotal += descentSec;
      legs[legs.length - 1].instruction += `, then descend and land at ${dest.name}`;
    } else {
      path.push([e.to.lon, e.to.lat, s.layer]);
      profile.push({ distanceNm: dist, altFt: s.layer });
    }
  });

  if (clearances.size) {
    warnings.push({ code: 'clearance-required', message: `ATC clearance required: ${[...clearances].join(', ')}` });
  }
  const enduranceSec = (v.rangeNm / v.cruiseKt) * 3600;
  const energyPct = ((cruiseSecTotal + climbSecTotal * 1.6) / enduranceSec) * 100;
  if (energyPct > 100) {
    throw new RoutingError(`${v.label} cannot reach ${dest.name} on one charge (${Math.round(energyPct)}% energy needed)`, 'out-of-range');
  }
  if (energyPct > (1 - v.reserveFraction) * 100) {
    warnings.push({
      code: 'low-reserve',
      message: `Arrives with ${Math.max(0, Math.round(100 - energyPct))}% energy — below ${Math.round(v.reserveFraction * 100)}% reserve`,
    });
  }
  const avgCongestion = dist ? congestionWeighted / dist : 0;
  if (avgCongestion > 0.7) warnings.push({ code: 'congested', message: `Heavy traffic on this route (${congestionLabel(avgCongestion)})` });

  return {
    id: `${req.from}-${req.to}-${pref}-${legs.map((l) => `${l.corridor}@${l.layerFt}`).join('.')}`,
    preference: pref,
    label: PREFERENCE_LABELS[pref],
    vehicle: req.vehicle,
    legs,
    path,
    profile,
    distanceNm: dist,
    durationSec: duration,
    energyPct,
    maxAltFt: Math.max(...legs.map((l) => l.layerFt)),
    congestion: avgCongestion,
    noiseScore: dist ? noiseWeighted / dist : 0,
    warnings,
    departAt,
    arriveAt: departAt + duration * 1000,
  };
}

const signature = (r: Route) => r.legs.map((l) => l.corridor).join('>');

/**
 * Plan a route (and optionally alternatives). The requested preference is always first.
 * Throws RoutingError if no route exists.
 */
export function planRoutes(req: RouteRequest, ctx: RoutingContext): Route[] {
  const { graph } = ctx;
  if (!graph.places.has(req.from)) throw new RoutingError(`Unknown origin: ${req.from}`, 'unknown-place');
  if (!graph.places.has(req.to)) throw new RoutingError(`Unknown destination: ${req.to}`, 'unknown-place');
  if (!VEHICLES[req.vehicle]?.allowedLayersFt.length) {
    throw new RoutingError(`Vehicle type "${req.vehicle}" is not routed on low-altitude corridors`, 'unsupported-vehicle');
  }
  if (req.from === req.to) throw new RoutingError('Origin and destination are the same', 'no-route');

  const primaryPref = req.preference ?? 'fastest';
  const prefs: RoutePreference[] = req.alternatives === false
    ? [primaryPref]
    : [primaryPref, ...(['fastest', 'least-congested', 'quietest'] as RoutePreference[]).filter((p) => p !== primaryPref)];

  const routes: Route[] = [];
  const seen = new Set<string>();
  let rangeError: RoutingError | undefined;

  const tryAdd = (label: Label | undefined, pref: RoutePreference) => {
    if (!label) return;
    try {
      const r = buildRoute(label, req, pref, ctx);
      if (seen.has(signature(r))) return;
      seen.add(signature(r));
      routes.push(r);
    } catch (err) {
      if (err instanceof RoutingError && err.code === 'out-of-range') rangeError ??= err;
      else throw err;
    }
  };

  for (const pref of prefs) tryAdd(searchRoute(req, pref, ctx), pref);

  // Like Google Maps: if every preference lands on the same corridors, find a genuinely different option.
  if (req.alternatives !== false && routes.length < 2 && routes[0]) {
    const penalties = new Map(routes[0].legs.map((l) => [l.corridor, 1.6]));
    const before = routes.length;
    tryAdd(searchRoute(req, primaryPref, ctx, penalties), primaryPref);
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
