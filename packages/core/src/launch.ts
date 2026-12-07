import { destination } from './geo.ts';
import type { Airspace, Place, Track } from './types.ts';

/** Aircraft hazard area for a launch (gap M9): a corridor downrange of the pad, surface to space. */
export function launchHazardArea(site: Place, activeFrom: number, activeTo: number, mission: string): Airspace {
  const az = site.launchAzimuthDeg ?? 90;
  const lengthNm = 80;
  const halfWidthNm = 8;
  const back = destination(site, az + 180, 6);
  const front = destination(site, az, lengthNm);
  const ring: [number, number][] = [
    destination(back, az - 90, halfWidthNm),
    destination(front, az - 90, halfWidthNm * 2),
    destination(front, az + 90, halfWidthNm * 2),
    destination(back, az + 90, halfWidthNm),
  ].map((p) => [p.lon, p.lat]);
  ring.push(ring[0]);
  return {
    id: `LAUNCH-${site.id}-${activeFrom}`,
    name: `Launch hazard area — ${mission} (${site.name})`,
    type: 'launch',
    floorFt: 0,
    ceilingFt: 10_000_000,
    polygon: ring,
    activeFrom,
    activeTo,
    authority: 'Launch range / ATC',
    notes: 'Airspace closed for launch; reopens once the vehicle has passed.',
    source: 'Launch schedule (simulated)',
    validUntil: activeTo,
  };
}

/** Simple ascent model: downrange distance and altitude grow with time since lift-off. */
export function rocketStateAt(site: Place, liftoff: number, now: number, callsign: string): Track | undefined {
  const t = (now - liftoff) / 1000;
  if (t < 0 || t > 540) return undefined;
  const a = 0.0075; // nm/s² — reaches ≈ 1,100 nm downrange at 9 min
  const downrange = 0.5 * a * t * t;
  const altFt = Math.round(420_000 * (1 - Math.exp(-t / 170)));
  const p = destination(site, site.launchAzimuthDeg ?? 90, downrange);
  return {
    id: `rocket-${site.id}-${liftoff}`,
    callsign,
    vehicle: 'rocket',
    lat: p.lat,
    lon: p.lon,
    altFt,
    headingDeg: site.launchAzimuthDeg ?? 90,
    groundSpeedKt: Math.round(a * t * 3600),
    verticalRateFpm: Math.round((420_000 / 170) * Math.exp(-t / 170) * 60),
    source: 'launch',
    trust: 'simulated',
    updatedAt: now,
    origin: site.name,
    progress: t / 540,
  };
}
