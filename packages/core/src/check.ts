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
  ctx: {
    airspaces: Airspace[];
    hazards: Hazard[];
    jurisdiction?: Jurisdiction;
    region?: string;
    t?: number;
    /** Ground elevation (ft MSL) — needed to compare an AGL flight altitude with MSL airspace limits. */
    groundFt?: number;
    /**
     * Was official airspace data available for this point? If not, the best possible verdict is "caution":
     * an empty curated dataset must never read as "clear to fly".
     */
    coverage?: 'verified' | 'unverified';
    airspaceSources?: string[];
  },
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

  const ground = ctx.groundFt ?? 0;
  const within = (z: Airspace) => {
    const floor = z.floorFt - (z.floorRef === 'MSL' ? ground : 0);
    const ceiling = z.ceilingFt - (z.ceilingRef === 'MSL' ? ground : 0);
    return altFt >= floor && altFt <= ceiling;
  };
  const here = ctx.airspaces.filter((z) => isActive(z, t) && pointInPolygon(p, z.polygon));
  // UAS facility-map grid cells give the official automatic-authorization ceiling; they are not airspace volumes.
  const grid = here.filter((z) => z.uasCeilingFt !== undefined);
  const uasCeilingFt = grid.length ? Math.min(...grid.map((z) => z.uasCeilingFt!)) : undefined;
  const zones = here.filter((z) => z.uasCeilingFt === undefined && (z.floorRef || z.ceilingRef ? within(z) : altitudeWithin(z, altFt)));
  if (uasCeilingFt !== undefined && vehicle === 'drone') {
    raise('authorization', uasCeilingFt === 0
      ? 'Official UAS facility map: 0 ft — no automatic authorization here; apply for further coordination'
      : altFt <= uasCeilingFt
        ? `Official UAS facility map ceiling ${uasCeilingFt} ft AGL — automatic authorization (e.g. LAANC) available at ${altLabel}`
        : `${altLabel} is above the official UAS facility map ceiling of ${uasCeilingFt} ft AGL — needs further coordination`);
  }
  for (const z of zones) {
    if (z.type === 'controlled') {
      // Drones inside a facility-map cell are already covered by the grid message above.
      if (vehicle === 'drone' && uasCeilingFt !== undefined) continue;
      raise('authorization', `Inside ${z.name}${z.airspaceClass ? ` (Class ${z.airspaceClass})` : ''} — ${j ? j.authorization : 'ATC authorisation required'}`);
    }
    else if (z.type === 'weather') raise('caution', `${z.name} — hazardous weather`);
    else if (z.type === 'advisory') raise('caution', `${z.name}${z.notes ? ` — ${z.notes}` : ''}`);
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

  const coverage = ctx.coverage ?? 'unverified';
  if (coverage !== 'verified') {
    raise('caution', 'Official airspace data is not available here — check the national authority’s airspace map before flying');
  } else if (!reasons.length) {
    reasons.push(`No airspace restrictions in official data (${(ctx.airspaceSources ?? []).join(', ') || 'authority dataset'}) at this altitude`);
  }
  return {
    coverage,
    airspaceSources: ctx.airspaceSources,
    uasCeilingFt,
    verdict,
    reasons,
    zones: zones.map(({ id, name, type, floorFt, ceilingFt, source }) => ({ id, name, type, floorFt, ceilingFt, source })),
    hazards,
    jurisdiction: j,
    region: ctx.region,
  };
}
