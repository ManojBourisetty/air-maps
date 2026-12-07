import type { Airspace, LatLon } from './types.ts';

/** Ray-casting point-in-polygon. Ring is [lon, lat][]. */
export function pointInPolygon(p: LatLon, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsIntersect(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number],
): boolean {
  const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
  const o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
  const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
  const o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** True if the 2-D segment a→b touches the polygon (crosses an edge or lies inside). */
export function segmentIntersectsPolygon(a: LatLon, b: LatLon, ring: [number, number][]): boolean {
  if (pointInPolygon(a, ring) || pointInPolygon(b, ring)) return true;
  const A: [number, number] = [a.lon, a.lat];
  const B: [number, number] = [b.lon, b.lat];
  for (let i = 0; i < ring.length - 1; i++) {
    if (segmentsIntersect(A, B, ring[i], ring[i + 1])) return true;
  }
  return false;
}

export function isActive(z: Airspace, t: number): boolean {
  if (z.activeFrom !== undefined && t < z.activeFrom) return false;
  if (z.activeTo !== undefined && t > z.activeTo) return false;
  return true;
}

export function altitudeWithin(z: Airspace, altFt: number): boolean {
  return altFt >= z.floorFt && altFt <= z.ceilingFt;
}

/** Zones that forbid flight outright (vs. needing a clearance). */
export function isBlocking(z: Airspace): boolean {
  return z.type === 'prohibited' || z.type === 'tfr' || z.type === 'weather' || z.type === 'restricted' || z.type === 'launch';
}

export interface SegmentCheck {
  blockedBy: Airspace[];
  clearanceFrom: Airspace[];
}

/** Which airspaces affect flying a→b at altFt at time t. */
export function checkSegment(a: LatLon, b: LatLon, altFt: number, zones: Airspace[], t: number): SegmentCheck {
  const blockedBy: Airspace[] = [];
  const clearanceFrom: Airspace[] = [];
  for (const z of zones) {
    if (!isActive(z, t) || !altitudeWithin(z, altFt)) continue;
    if (!segmentIntersectsPolygon(a, b, z.polygon)) continue;
    (isBlocking(z) ? blockedBy : clearanceFrom).push(z);
  }
  return { blockedBy, clearanceFrom };
}

/** Airspaces containing a 3-D point at time t. */
export function zonesAt(p: LatLon, altFt: number, zones: Airspace[], t: number): Airspace[] {
  return zones.filter((z) => isActive(z, t) && altitudeWithin(z, altFt) && pointInPolygon(p, z.polygon));
}
