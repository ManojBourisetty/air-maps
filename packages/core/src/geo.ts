import type { LatLon } from './types.ts';

export const EARTH_RADIUS_NM = 3440.065;
export const NM_TO_KM = 1.852;
export const FT_TO_M = 0.3048;
export const KT_TO_KMH = 1.852;

const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function normalizeDeg(d: number): number {
  return ((d % 360) + 360) % 360;
}

/** Great-circle distance in nautical miles. */
export function distanceNm(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial true bearing from a to b in degrees. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lon - a.lon);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return normalizeDeg(toDeg(Math.atan2(y, x)));
}

/** Point reached travelling `distNm` from `p` on true bearing `brg`. */
export function destination(p: LatLon, brg: number, distNm: number): LatLon {
  const δ = distNm / EARTH_RADIUS_NM;
  const θ = toRad(brg);
  const φ1 = toRad(p.lat);
  const λ1 = toRad(p.lon);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: toDeg(φ2), lon: ((toDeg(λ2) + 540) % 360) - 180 };
}

/** Linear interpolation between two nearby points (good enough at metro scale). */
export function lerpLatLon(a: LatLon, b: LatLon, t: number): LatLon {
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

/** Polygon ring approximating a circle, GeoJSON [lon, lat] order, closed. */
export function circlePolygon(center: LatLon, radiusNm: number, steps = 48): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const p = destination(center, (i / steps) * 360, radiusNm);
    ring.push([p.lon, p.lat]);
  }
  return ring;
}

/** Local flat projection (nm) around a reference latitude — for CPA maths. */
export function toLocalNm(p: LatLon, ref: LatLon): { x: number; y: number } {
  const nmPerDegLat = 60;
  const nmPerDegLon = 60 * Math.cos(toRad(ref.lat));
  return { x: (p.lon - ref.lon) * nmPerDegLon, y: (p.lat - ref.lat) * nmPerDegLat };
}

/** Ground speed & track after applying wind to a true airspeed/heading. */
export function applyWind(
  headingDeg: number,
  tasKt: number,
  wind: { fromDeg: number; speedKt: number },
): { groundSpeedKt: number; trackDeg: number } {
  const hx = Math.sin(toRad(headingDeg)) * tasKt;
  const hy = Math.cos(toRad(headingDeg)) * tasKt;
  // wind blows TOWARD fromDeg + 180
  const to = toRad(wind.fromDeg + 180);
  const wx = Math.sin(to) * wind.speedKt;
  const wy = Math.cos(to) * wind.speedKt;
  const gx = hx + wx;
  const gy = hy + wy;
  return { groundSpeedKt: Math.hypot(gx, gy), trackDeg: normalizeDeg(toDeg(Math.atan2(gx, gy))) };
}

/** Headwind-adjusted ground speed when flying a desired track (wind correction). */
export function groundSpeedOnTrack(trackDeg: number, tasKt: number, wind: { fromDeg: number; speedKt: number }): number {
  const rel = toRad(wind.fromDeg - trackDeg);
  const cross = wind.speedKt * Math.sin(rel);
  const head = wind.speedKt * Math.cos(rel);
  if (Math.abs(cross) >= tasKt) return Math.max(1, tasKt * 0.1);
  return Math.max(1, Math.sqrt(tasKt * tasKt - cross * cross) - head);
}

/**
 * Offset a path to the right of its direction of travel by `nm` (keep-right lanes).
 * End points stay put (they are the pads); interior points move along the bisector.
 */
export function offsetPathRight<T extends [number, number, ...number[]]>(pts: T[], nm: number): T[] {
  if (nm <= 0 || pts.length < 3) return pts;
  const ll = (p: T): LatLon => ({ lon: p[0], lat: p[1] });
  return pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p;
    const prev = pts[i - 1];
    const next = pts[i + 1];
    const b1 = distanceNm(ll(prev), ll(p)) > 1e-4 ? bearingDeg(ll(prev), ll(p)) : bearingDeg(ll(p), ll(next));
    const b2 = distanceNm(ll(p), ll(next)) > 1e-4 ? bearingDeg(ll(p), ll(next)) : b1;
    const half = (((b2 - b1 + 540) % 360) - 180) / 2;
    const scale = 1 / Math.max(0.5, Math.cos((half * Math.PI) / 180));
    const q = destination(ll(p), b1 + half + 90, nm * scale);
    return [q.lon, q.lat, ...p.slice(2)] as unknown as T;
  });
}

/** Distance from p to segment a–b (nm) and the fraction along the segment of the closest point. */
export function distanceToSegmentNm(p: LatLon, a: LatLon, b: LatLon): { distanceNm: number; t: number } {
  const ref = p;
  const A = toLocalNm(a, ref);
  const B = toLocalNm(b, ref);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, -(A.x * dx + A.y * dy) / len2)) : 0;
  return { distanceNm: Math.hypot(A.x + dx * t, A.y + dy * t), t };
}

/** Great-circle interpolation (fraction f along a→b). */
export function interpolateGreatCircle(a: LatLon, b: LatLon, f: number): LatLon {
  const φ1 = toRad(a.lat), λ1 = toRad(a.lon), φ2 = toRad(b.lat), λ2 = toRad(b.lon);
  const δ = distanceNm(a, b) / EARTH_RADIUS_NM;
  if (δ < 1e-9) return { ...a };
  const A = Math.sin((1 - f) * δ) / Math.sin(δ);
  const B = Math.sin(f * δ) / Math.sin(δ);
  const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
  const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
  const z = A * Math.sin(φ1) + B * Math.sin(φ2);
  return { lat: toDeg(Math.atan2(z, Math.hypot(x, y))), lon: toDeg(Math.atan2(y, x)) };
}

/** Make consecutive longitudes continuous so lines crossing the antimeridian draw correctly. */
export function unwrapLongitudes<T extends [number, number, ...number[]]>(pts: T[]): T[] {
  let offset = 0;
  return pts.map((p, i) => {
    if (i > 0) {
      const prev = pts[i - 1][0];
      const d = p[0] - prev;
      if (d > 180) offset -= 360;
      else if (d < -180) offset += 360;
    }
    return [p[0] + offset, ...p.slice(1)] as unknown as T;
  });
}

/** "@37.7,-122.4" → LatLon, else undefined. */
export function parsePoint(s: string): LatLon | undefined {
  const m = /^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m) return undefined;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : undefined;
}
