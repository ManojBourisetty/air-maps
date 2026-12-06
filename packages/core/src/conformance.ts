import { distanceToSegmentNm } from './geo.ts';
import type { Route, Track, VehicleType } from './types.ts';

export interface ConformanceResult {
  lateralNm: number;
  verticalFt: number;
  alongNm: number;
  conforming: boolean;
}

/** Allowed deviation from the planned 4-D route before an aircraft is "non-conforming". */
export const CONFORMANCE_LIMITS: Partial<Record<VehicleType, { lateralNm: number; verticalFt: number }>> = {
  drone: { lateralNm: 0.25, verticalFt: 150 },
  evtol: { lateralNm: 0.5, verticalFt: 300 },
  helicopter: { lateralNm: 0.5, verticalFt: 300 },
  'flying-car': { lateralNm: 0.5, verticalFt: 300 },
};

/**
 * Conformance monitoring (gap M6, as in OneSky/U-space): how far is an aircraft from where
 * its filed route says it should be — laterally, and vertically at that point along the route?
 */
export function checkConformance(track: Track, route: Route): ConformanceResult {
  const lim = CONFORMANCE_LIMITS[track.vehicle] ?? { lateralNm: 1, verticalFt: 500 };
  let best = { d: Infinity, along: 0, alt: 0 };
  for (let i = 0; i < route.path.length - 1; i++) {
    const [lon0, lat0, alt0] = route.path[i];
    const [lon1, lat1, alt1] = route.path[i + 1];
    const { distanceNm, t } = distanceToSegmentNm(track, { lon: lon0, lat: lat0 }, { lon: lon1, lat: lat1 });
    if (distanceNm < best.d) {
      const d0 = route.profile[i]?.distanceNm ?? 0;
      const d1 = route.profile[i + 1]?.distanceNm ?? d0;
      best = { d: distanceNm, along: d0 + (d1 - d0) * t, alt: alt0 + (alt1 - alt0) * t };
    }
  }
  const verticalFt = Math.abs(track.altFt - best.alt);
  return {
    lateralNm: best.d,
    verticalFt,
    alongNm: best.along,
    conforming: best.d <= lim.lateralNm && verticalFt <= lim.verticalFt,
  };
}
