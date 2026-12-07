import { toLocalNm } from './geo.ts';
import type { ConflictAlert, Track } from './types.ts';

export interface ConflictOptions {
  lookaheadSec?: number;
  /** Ignore aircraft below this altitude (taking off / landing at pads). */
  minAltFt?: number;
}

/** Separation minima (horizontal nm, vertical ft) for a pair. Demo values, not regulatory. */
const JETS = new Set(['airliner', 'bizjet']);
const SLOW_VFR = new Set(['light', 'balloon', 'glider', 'airship']);

export function separationMinima(a: Track, b: Track): { h: number; v: number } {
  if (JETS.has(a.vehicle) && JETS.has(b.vehicle)) return { h: 3, v: 1000 };
  if (JETS.has(a.vehicle) || JETS.has(b.vehicle)) return { h: 1, v: 500 };
  if (SLOW_VFR.has(a.vehicle) || SLOW_VFR.has(b.vehicle)) return { h: 0.5, v: 500 };
  if (a.vehicle === 'drone' && b.vehicle === 'drone') return { h: 0.1, v: 100 };
  return { h: 0.3, v: 300 };
}

export interface Cpa {
  tSec: number;
  horizontalNm: number;
  verticalFt: number;
}

/** Closest point of approach assuming constant velocity, clamped to [0, lookahead]. */
export function closestApproach(a: Track, b: Track, lookaheadSec: number): Cpa {
  const ref = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
  const pa = toLocalNm(a, ref);
  const pb = toLocalNm(b, ref);
  const vel = (t: Track) => {
    const r = (t.headingDeg * Math.PI) / 180;
    const nmPerSec = t.groundSpeedKt / 3600;
    return { x: Math.sin(r) * nmPerSec, y: Math.cos(r) * nmPerSec };
  };
  const va = vel(a);
  const vb = vel(b);
  const rx = pb.x - pa.x;
  const ry = pb.y - pa.y;
  const vx = vb.x - va.x;
  const vy = vb.y - va.y;
  const vv = vx * vx + vy * vy;
  let t = vv > 1e-12 ? -(rx * vx + ry * vy) / vv : 0;
  t = Math.max(0, Math.min(lookaheadSec, t));
  const horizontalNm = Math.hypot(rx + vx * t, ry + vy * t);
  const altA = a.altFt + (a.verticalRateFpm / 60) * t;
  const altB = b.altFt + (b.verticalRateFpm / 60) * t;
  return { tSec: t, horizontalNm, verticalFt: Math.abs(altA - altB) };
}

/**
 * Detect predicted losses of separation. Uses a uniform grid (cell ≈ 0.1°) so we only
 * compare nearby pairs (gap B9) instead of all n² pairs.
 */
export function detectConflicts(tracks: Track[], opts: ConflictOptions = {}): ConflictAlert[] {
  const lookahead = opts.lookaheadSec ?? 60;
  const minAlt = opts.minAltFt ?? 300;
  // Rockets are separated by hazard areas, not pairwise minima; road-mode flying cars aren't flying.
  const airborne = tracks.filter((t) => t.altFt >= minAlt && t.vehicle !== 'rocket' && !t.onRoad);
  const cell = 0.1;
  const grid = new Map<string, Track[]>();
  const keyOf = (x: number, y: number) => `${x}:${y}`;
  for (const t of airborne) {
    const k = keyOf(Math.floor(t.lon / cell), Math.floor(t.lat / cell));
    let bucket = grid.get(k);
    if (!bucket) grid.set(k, (bucket = []));
    bucket.push(t);
  }
  const alerts: ConflictAlert[] = [];
  const seen = new Set<string>();
  for (const a of airborne) {
    const cx = Math.floor(a.lon / cell);
    const cy = Math.floor(a.lat / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const b of grid.get(keyOf(cx + dx, cy + dy)) ?? []) {
          if (a.id >= b.id) continue;
          const pair = `${a.id}|${b.id}`;
          if (seen.has(pair)) continue;
          seen.add(pair);
          const min = separationMinima(a, b);
          const cpa = closestApproach(a, b, lookahead);
          if (cpa.horizontalNm >= min.h || cpa.verticalFt >= min.v) continue;
          // Warning = imminent (≤ 20 s) and well inside the minima; otherwise an advisory to watch.
          const severity = cpa.tSec <= 20 && cpa.horizontalNm < min.h / 2 ? 'warning' : 'advisory';
          alerts.push({
            id: pair,
            a: a.id,
            b: b.id,
            severity,
            timeToCpaSec: Math.round(cpa.tSec),
            horizontalNm: +cpa.horizontalNm.toFixed(2),
            verticalFt: Math.round(cpa.verticalFt),
            lat: (a.lat + b.lat) / 2,
            lon: (a.lon + b.lon) / 2,
          });
        }
      }
    }
  }
  return alerts.sort((x, y) => (x.severity === y.severity ? x.timeToCpaSec - y.timeToCpaSec : x.severity === 'warning' ? -1 : 1));
}
