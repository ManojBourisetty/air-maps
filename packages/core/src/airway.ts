import { checkSegment } from './airspace.ts';
import { bearingDeg, destination, distanceNm, interpolateGreatCircle, unwrapLongitudes } from './geo.ts';
import type { RoutingContext } from './router.ts';
import { RoutingError } from './errors.ts';
import type { Airspace, LatLon, Place, ProfilePoint, Route, RouteLeg, RouteRequest, RouteWarning } from './types.ts';
import { VEHICLES } from './vehicles.ts';

const DESCENT_FT_PER_NM = 318; // ≈ 3° glide path

export const fmtAlt = (ft: number) => (ft >= 18000 ? `FL${Math.round(ft / 100)}` : `${Math.round(ft).toLocaleString('en-US')} ft`);

function centroid(z: Airspace): { c: LatLon; r: number } {
  const pts = z.polygon.slice(0, -1);
  const c = { lon: pts.reduce((s, p) => s + p[0], 0) / pts.length, lat: pts.reduce((s, p) => s + p[1], 0) / pts.length };
  const r = Math.max(...pts.map(([lon, lat]) => distanceNm(c, { lat, lon })));
  return { c, r };
}

/**
 * Worldwide fixed-wing planning (gap M3): great-circle track between any two airports on
 * Earth, a climb/cruise/descent profile, and lateral detours around blocking airspace
 * (prohibited areas, active TFRs, launch hazard areas, storm cells).
 */
export function planAirway(req: RouteRequest, ctx: RoutingContext): Route[] {
  const v = VEHICLES[req.vehicle];
  const lookup = (id: string) => ctx.resolvePlace?.(id) ?? ctx.graph.places.get(id);
  const a = lookup(req.from);
  const b = lookup(req.to);
  if (!a) throw new RoutingError(`Unknown origin: ${req.from}`, 'unknown-place');
  if (!b) throw new RoutingError(`Unknown destination: ${req.to}`, 'unknown-place');
  for (const p of [a, b]) {
    if (p.kind !== 'airport') throw new RoutingError(`${v.label}s need an airport — ${p.name} is a ${p.kind}`, 'no-route');
  }
  const total = distanceNm(a, b);
  if (total > v.rangeNm) {
    throw new RoutingError(`${a.code} → ${b.code} is ${Math.round(total).toLocaleString()} nm, beyond a typical ${v.label.toLowerCase()}'s ${v.rangeNm.toLocaleString()} nm range`, 'out-of-range');
  }
  const departAt = req.departAt ?? ctx.now ?? Date.now();

  // Altitude: limited by trip length so short hops don't "climb to FL370".
  let cruise = v.cruiseAltFt ?? 10000;
  const climbNmFor = (alt: number) => (alt / v.climbFpm / 60) * v.cruiseKt * 0.7;
  while (cruise > 3000 && climbNmFor(cruise) + cruise / DESCENT_FT_PER_NM > total * 0.8) cruise -= 1000;
  const climbNm = climbNmFor(cruise);
  const descNm = cruise / DESCENT_FT_PER_NM;
  const altAt = (x: number) => Math.max(0, Math.min(cruise, x < climbNm ? (cruise * x) / climbNm : cruise, total - x < descNm ? (cruise * (total - x)) / descNm : cruise));

  // Waypoints (start, optional detours, end) — up to 3 detour passes.
  let waypoints: (Place | LatLon)[] = [a, b];
  const avoided: string[] = [];
  const conflicts = new Set<string>();
  const sample = (wps: (Place | LatLon)[]) => {
    const pts: { p: LatLon; along: number }[] = [];
    let along = 0;
    for (let i = 0; i < wps.length - 1; i++) {
      const d = distanceNm(wps[i], wps[i + 1]);
      const n = Math.min(80, Math.max(6, Math.ceil(d / 25)));
      for (let k = i === 0 ? 0 : 1; k <= n; k++) pts.push({ p: interpolateGreatCircle(wps[i], wps[i + 1], k / n), along: along + (d * k) / n });
      along += d;
    }
    return pts;
  };
  for (let pass = 0; pass < 3; pass++) {
    const pts = sample(waypoints);
    let blocker: { z: Airspace; at: number } | undefined;
    for (let i = 0; i < pts.length - 1 && !blocker; i++) {
      const alt = altAt(Math.min(pts[i].along, total));
      const hit = checkSegment(pts[i].p, pts[i + 1].p, alt, ctx.airspaces, departAt).blockedBy[0];
      if (hit) blocker = { z: hit, at: i };
    }
    if (!blocker) break;
    const { c, r } = centroid(blocker.z);
    const prev = pts[Math.max(0, blocker.at)].p;
    const course = bearingDeg(prev, pts[Math.min(pts.length - 1, blocker.at + 1)].p);
    const left = destination(c, course - 90, r + 4);
    const right = destination(c, course + 90, r + 4);
    const via = distanceNm(prev, left) < distanceNm(prev, right) ? left : right;
    // Insert the detour point in the leg that contains the blockage.
    let acc = 0;
    let legIdx = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
      acc += distanceNm(waypoints[i], waypoints[i + 1]);
      if (pts[blocker.at].along <= acc) {
        legIdx = i;
        break;
      }
    }
    waypoints = [...waypoints.slice(0, legIdx + 1), via, ...waypoints.slice(legIdx + 1)];
    avoided.push(blocker.z.name);
  }
  // Re-verify after detours.
  const finalPts = sample(waypoints);
  const routeNm = finalPts[finalPts.length - 1].along;
  const altOnRoute = (x: number) => altAt((x / routeNm) * total);
  for (let i = 0; i < finalPts.length - 1; i++) {
    checkSegment(finalPts[i].p, finalPts[i + 1].p, altOnRoute(finalPts[i].along), ctx.airspaces, departAt).blockedBy.forEach((z) => conflicts.add(z.name));
  }

  const path = unwrapLongitudes(finalPts.map(({ p, along }) => [p.lon, p.lat, Math.round(altOnRoute(along))] as [number, number, number]));
  const profile: ProfilePoint[] = finalPts.map(({ along }) => ({ distanceNm: along, altFt: Math.round(altOnRoute(along)) }));
  const durationSec = (routeNm / v.cruiseKt) * 3600 + (v.type === 'light' ? 360 : 900);

  const legs: RouteLeg[] = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const from = waypoints[i];
    const to = waypoints[i + 1];
    const d = distanceNm(from, to);
    const hdg = bearingDeg(from, to);
    const name = (p: Place | LatLon) => ('name' in p ? p.name : `detour point`);
    const instruction =
      i === 0
        ? `Depart ${a.name}, climb to ${fmtAlt(cruise)}, initial course ${String(Math.round(hdg)).padStart(3, '0')}°${waypoints.length > 2 ? ` (routing around ${avoided[0]})` : ''}`
        : `At the ${name(from)}: turn to ${String(Math.round(hdg)).padStart(3, '0')}°${avoided[i] ? `, avoiding ${avoided[i]}` : ''}`;
    legs.push({
      from: 'id' in from ? (from as Place).id : `wp${i}`, to: 'id' in to ? (to as Place).id : `wp${i + 1}`, mode: 'air',
      corridor: 'direct', corridorName: 'Direct (great circle)', layerFt: cruise, distanceNm: d,
      durationSec: (d / routeNm) * durationSec, headingDeg: hdg, congestion: 0, instruction,
    });
  }
  legs[legs.length - 1].instruction += `, then descend and land at ${b.name}`;

  const warnings: RouteWarning[] = [];
  if (conflicts.size) warnings.push({ code: 'airspace-conflict', message: `Route still crosses: ${[...conflicts].join(', ')} — needs coordination with ATC` });
  if (avoided.length) warnings.push({ code: 'weather-nearby', message: `Detoured around: ${avoided.join(', ')}` });
  warnings.push({ code: 'clearance-required', message: 'File a flight plan and obtain ATC clearance (instrument/controlled airspace)' });
  const energyPct = (routeNm / v.rangeNm) * 100;
  if (energyPct > (1 - v.reserveFraction) * 100) warnings.push({ code: 'low-reserve', message: 'Fuel reserve below minimum — plan a stop' });

  return [
    {
      id: `${a.id}-${b.id}-${req.vehicle}-airway-${waypoints.length}`,
      preference: req.preference ?? 'fastest',
      label: waypoints.length > 2 ? 'Direct with detour' : 'Direct (great circle)',
      vehicle: req.vehicle,
      region: a.region === b.region ? a.region : undefined,
      legs,
      path,
      profile,
      distanceNm: routeNm,
      durationSec,
      energyPct,
      maxAltFt: cruise,
      congestion: 0,
      noiseScore: 0,
      warnings,
      departAt,
      arriveAt: departAt + durationSec * 1000,
    },
  ];
}
