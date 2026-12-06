import { altitudeWithin, isActive, pointInPolygon } from './airspace.ts';
import { distanceNm, FT_TO_M } from './geo.ts';
import type { Airspace, FlyCheck, Hazard, Jurisdiction, LatLon, VehicleType } from './types.ts';
import { VEHICLES } from './vehicles.ts';

const RANK = { ok: 0, caution: 1, authorization: 2, prohibited: 3 } as const;

/**
 * "Can I fly here?" (gap M7 — what B4UFLY/AirHub do for the US, for every jurisdiction).
 * Combines airspace volumes, ground hazards and the local regulator's rules.
 */
export function canIFlyHere(
  p: LatLon,
  altFt: number,
  vehicle: VehicleType,
  ctx: { airspaces: Airspace[]; hazards: Hazard[]; jurisdiction?: Jurisdiction; region?: string; t?: number },
): FlyCheck {
  const t = ctx.t ?? Date.now();
  let verdict: FlyCheck['verdict'] = 'ok';
  const reasons: string[] = [];
  const raise = (v: FlyCheck['verdict'], why: string) => {
    if (RANK[v] > RANK[verdict]) verdict = v;
    reasons.push(why);
  };
  const j = ctx.jurisdiction;
  const altLabel = j?.altitudeUnit === 'm' ? `${Math.round(altFt * FT_TO_M)} m` : `${Math.round(altFt)} ft`;

  const zones = ctx.airspaces.filter((z) => isActive(z, t) && pointInPolygon(p, z.polygon) && altitudeWithin(z, altFt));
  for (const z of zones) {
    if (z.type === 'controlled') raise('authorization', `Inside ${z.name} — ${j ? j.authorization : 'ATC authorisation required'}`);
    else if (z.type === 'weather') raise('caution', `${z.name} — hazardous weather`);
    else raise('prohibited', `Inside ${z.name} (${z.type}${z.activeTo ? `, active until ${new Date(z.activeTo).toISOString().slice(11, 16)} UTC` : ''})`);
  }

  if (vehicle === 'drone' && j && altFt > j.droneMaxFt) {
    raise('prohibited', `${altLabel} is above the ${j.name} drone limit of ${j.droneMaxLabel}`);
  }
  if (VEHICLES[vehicle].routing === 'corridor' && vehicle !== 'drone') {
    raise('caution', 'Fly published corridors and file an intent with your operator / USS');
  }

  const hazards = ctx.hazards
    .map((h) => ({ ...h, distanceNm: distanceNm(p, h) }))
    .filter((h) => h.distanceNm <= Math.max(0.5, h.radiusNm + 0.3))
    .sort((a, b) => a.distanceNm - b.distanceNm);
  for (const h of hazards) {
    const near = h.distanceNm <= h.radiusNm;
    raise(near && (h.kind === 'prison' || h.kind === 'stadium') ? 'prohibited' : 'caution', `${near ? 'Over' : 'Near'} ${h.name} (${h.kind})`);
  }

  if (!reasons.length) reasons.push('No restrictions found in this dataset at this altitude');
  return {
    verdict,
    reasons,
    zones: zones.map(({ id, name, type, floorFt, ceilingFt, source }) => ({ id, name, type, floorFt, ceilingFt, source })),
    hazards,
    jurisdiction: j,
    region: ctx.region,
  };
}
