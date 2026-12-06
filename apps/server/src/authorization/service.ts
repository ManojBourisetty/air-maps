import { randomUUID } from 'node:crypto';
import {
  canIFlyHere,
  circlePolygon,
  VEHICLES,
  type AuthorizationRecord,
  type AuthorizationRequest,
  type AuthorizationStatus,
  type FlyCheck,
  type OperationVolume,
  type Route,
} from '@air-maps/core';
import type { Store } from '../db.ts';
import type { LiveEngine } from '../engine.ts';
import { InterUssClient, type InterUssConfig } from './interuss.ts';

const KIND = 'authorization';
const RANK: Record<FlyCheck['verdict'], number> = { ok: 0, caution: 1, authorization: 2, prohibited: 3 };

export class ValidationError extends Error {}

/** Build operation volumes along a planned route: one box per leg, ±corridor half-width, leg altitude ± buffer. */
export function volumesFromRoute(route: Route, halfWidthNm = 0.3, bufferFt = 200): OperationVolume[] {
  const vols: OperationVolume[] = [];
  let t = route.departAt;
  const path = route.path;
  const total = route.durationSec * 1000;
  for (let i = 1; i < path.length; i++) {
    const [lo1, la1, a1] = path[i - 1];
    const [lo2, la2, a2] = path[i];
    const segNm = Math.hypot(la2 - la1, (lo2 - lo1) * Math.cos((la1 * Math.PI) / 180)) * 60;
    const dt = route.distanceNm > 0 ? (segNm / route.distanceNm) * total : 0;
    if (segNm < 0.01) continue;
    // Perpendicular offset in degrees.
    const dx = (lo2 - lo1) * Math.cos((la1 * Math.PI) / 180);
    const dy = la2 - la1;
    const len = Math.hypot(dx, dy);
    const ox = ((-dy / len) * halfWidthNm) / 60 / Math.cos((la1 * Math.PI) / 180);
    const oy = ((dx / len) * halfWidthNm) / 60;
    vols.push({
      polygon: [[lo1 + ox, la1 + oy], [lo2 + ox, la2 + oy], [lo2 - ox, la2 - oy], [lo1 - ox, la1 - oy], [lo1 + ox, la1 + oy]],
      floorFt: Math.max(0, Math.min(a1, a2) - bufferFt),
      ceilingFt: Math.max(a1, a2) + bufferFt,
      start: Math.round(t - 60_000),
      end: Math.round(t + dt + 120_000),
    });
    t += dt;
  }
  return vols.slice(0, 40);
}

/** A circular area operation (e.g. a drone survey) around a point. */
export function volumeAround(lat: number, lon: number, radiusNm: number, ceilingFt: number, start: number, end: number): OperationVolume {
  return { polygon: circlePolygon({ lat, lon }, radiusNm, 24), floorFt: 0, ceilingFt, start, end };
}

function validate(req: AuthorizationRequest, now: number) {
  if (!req || typeof req !== 'object') throw new ValidationError('Request body required');
  if (!VEHICLES[req.vehicle]) throw new ValidationError(`Unknown vehicle "${req.vehicle}"`);
  if (!req.operator?.name?.trim() || !req.operator?.registration?.trim()) throw new ValidationError('Operator name and registration ID are required');
  if (!Array.isArray(req.volumes) || !req.volumes.length || req.volumes.length > 40) throw new ValidationError('1–40 operation volumes required');
  for (const v of req.volumes) {
    if (!Array.isArray(v.polygon) || v.polygon.length < 4) throw new ValidationError('Each volume needs a closed polygon');
    if (!v.polygon.every((p) => Array.isArray(p) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) throw new ValidationError('Invalid coordinates');
    if (!(v.ceilingFt > v.floorFt) || v.floorFt < 0) throw new ValidationError('Ceiling must be above floor');
    if (!(v.end > v.start)) throw new ValidationError('End time must be after start time');
    if (v.end < now) throw new ValidationError('Operation is in the past');
    if (v.end - v.start > 24 * 3600_000) throw new ValidationError('Maximum operation length is 24 hours');
  }
}

/**
 * Flight authorization workflow (gap M17):
 *   1. Pre-check against airspace, TFRs, launch areas, weather, ground hazards and local drone rules
 *   2. UTM strategic coordination via ASTM F3548 (InterUSS DSS), when configured
 *   3. Hand-off to the national system (LAANC, DIPS 2.0, DigitalSky, SARPAS, UOM…) with a prefilled application
 * Air Maps never claims a regulatory approval it cannot obtain: filing with a national authority
 * requires that authority's accreditation of the operator/app.
 */
export class AuthorizationService {
  readonly utm?: InterUssClient;
  constructor(private engine: LiveEngine, private store: Store, utm?: InterUssConfig | InterUssClient) {
    this.utm = utm instanceof InterUssClient ? utm : utm ? new InterUssClient(utm) : undefined;
  }

  get utmLabel() {
    return this.utm ? `ASTM F3548 UTM (${new URL(this.utm.cfg.dssUrl).host})` : null;
  }

  list(owner: string) {
    return this.store.list<AuthorizationRecord>(KIND, owner);
  }

  get(id: string) {
    return this.store.get<AuthorizationRecord>(KIND, id);
  }

  async precheck(req: AuthorizationRequest) {
    const reasons = new Set<string>();
    let worst: FlyCheck['verdict'] = 'ok';
    let region: string | undefined;
    let jurisdiction: FlyCheck['jurisdiction'];
    let verified = true;
    let uasCeilingFt: number | undefined;
    for (const v of req.volumes) {
      const ring = v.polygon.slice(0, -1);
      const c = { lon: ring.reduce((s, p) => s + p[0], 0) / ring.length, lat: ring.reduce((s, p) => s + p[1], 0) / ring.length };
      region ??= this.engine.regionAt(c)?.id;
      // Centre + every vertex, each against official airspace (FAA facility map grid, classes, SUA, TFRs…).
      const probes = [c, ...ring.map(([lon, lat]) => ({ lat, lon }))];
      const results = await Promise.all(probes.map((p) => this.engine.checkPoint(p, v.ceilingFt, req.vehicle, v.start)));
      for (const res of results) {
        jurisdiction ??= res.jurisdiction;
        if (res.coverage !== 'verified') verified = false;
        if (res.uasCeilingFt !== undefined) uasCeilingFt = Math.min(uasCeilingFt ?? Infinity, res.uasCeilingFt);
        if (RANK[res.verdict] > RANK[worst]) worst = res.verdict;
        if (res.verdict !== 'ok') res.reasons.forEach((x) => reasons.add(x));
      }
    }
    return { verdict: worst, reasons: [...reasons].slice(0, 12), region, jurisdiction, verified, uasCeilingFt };
  }

  async file(owner: string, req: AuthorizationRequest, now = Date.now()): Promise<AuthorizationRecord> {
    validate(req, now);
    const id = randomUUID();
    const pre = await this.precheck(req);
    const steps: AuthorizationRecord['steps'] = [];
    const drone = req.vehicle === 'drone';
    // "Not required" only on verified official data; anything uncertain goes to the authority.
    const precheckStatus: AuthorizationStatus =
      pre.verdict === 'prohibited' ? 'prohibited' : pre.verdict === 'authorization' || !drone || !pre.verified ? 'handoff' : 'not-required';
    steps.push({
      provider: 'Air Maps pre-check', kind: 'precheck', status: precheckStatus, at: now,
      detail: pre.verdict === 'prohibited' ? 'Operation enters prohibited airspace or exceeds local limits'
        : pre.verdict === 'authorization' ? 'Controlled or restricted airspace — authorization required'
        : drone && !pre.verified ? 'Official airspace data unavailable here — confirm with the national authority'
        : drone ? 'Within open-category rules for this jurisdiction (verified against official airspace data)' : 'Crewed / passenger operations require ATC flight plan and operator approvals',
    });

    let status: AuthorizationStatus = precheckStatus;
    if (status !== 'prohibited' && this.utm) {
      try {
        const others = (await Promise.all(req.volumes.map((v) => this.utm!.query(v)))).flat().filter((o) => o.uss_base_url !== this.utm!.cfg.ussBaseUrl);
        if (others.length) {
          status = 'conflict';
          steps.push({ provider: this.utmLabel!, kind: 'utm', status: 'conflict', at: Date.now(), detail: `Overlaps ${new Set(others.map((o) => o.id)).size} operational intent(s) from other operators — change time, area or altitude` });
        } else {
          const ref = await this.utm.create(id, req.volumes);
          steps.push({ provider: this.utmLabel!, kind: 'utm', status: 'accepted', at: Date.now(), reference: `${ref.id}/${ref.ovn}`, detail: 'Operational intent accepted — strategically deconflicted with other UTM participants' });
          if (status === 'not-required') status = 'accepted';
        }
      } catch (e) {
        steps.push({ provider: this.utmLabel!, kind: 'utm', status: 'error', at: Date.now(), detail: (e as Error).message });
      }
    }

    const portal = pre.jurisdiction?.portal;
    if ((status === 'handoff' || precheckStatus === 'handoff') && status !== 'conflict') {
      status = 'handoff';
      steps.push({
        provider: portal?.name ?? pre.jurisdiction?.authority ?? 'National aviation authority', kind: 'portal', status: 'handoff', at: Date.now(),
        detail: portal ? `File with ${portal.name}. Your application is prefilled below.` : 'Contact the national aviation authority with the prefilled application below.',
      });
    }

    const record: AuthorizationRecord = {
      id, createdAt: now, updatedAt: now, request: req, jurisdiction: pre.jurisdiction?.id, region: pre.region,
      status, steps, reasons: pre.reasons, portal: portal ?? (pre.jurisdiction ? { name: pre.jurisdiction.authority, url: pre.jurisdiction.url } : undefined),
      application: applicationText(id, req, pre.jurisdiction?.authority, pre.uasCeilingFt),
    };
    return this.store.put(KIND, owner, record);
  }

  async cancel(owner: string, id: string): Promise<AuthorizationRecord> {
    const found = this.get(id);
    if (!found || found.owner !== owner) throw new ValidationError('Not found');
    const rec = found.doc;
    const utm = rec.steps.find((s) => s.kind === 'utm' && s.status === 'accepted' && s.reference);
    if (utm && this.utm) {
      const [entity, ovn] = utm.reference!.split('/');
      try {
        await this.utm.remove(entity, ovn);
      } catch (e) {
        rec.steps.push({ provider: this.utmLabel!, kind: 'utm', status: 'error', at: Date.now(), detail: `Cancel failed: ${(e as Error).message}` });
      }
    }
    rec.status = 'cancelled';
    rec.updatedAt = Date.now();
    rec.steps.push({ provider: 'Air Maps', kind: 'precheck', status: 'cancelled', at: rec.updatedAt, detail: 'Cancelled by operator' });
    return this.store.put(KIND, owner, rec);
  }

  /** ASTM F3548 USS endpoint payload: details of one of our operational intents, for other USSs. */
  ussDetails(id: string) {
    const found = this.get(id);
    const step = found?.doc.steps.find((s) => s.kind === 'utm' && s.status === 'accepted');
    if (!found || !step || found.doc.status === 'cancelled') return undefined;
    const [, ovn] = step.reference!.split('/');
    const vols = found.doc.request.volumes;
    return {
      operational_intent: {
        reference: {
          id, ovn, manager: 'air-maps', uss_availability: 'Normal', version: 1, state: 'Accepted',
          time_start: { value: new Date(Math.min(...vols.map((v) => v.start))).toISOString(), format: 'RFC3339' },
          time_end: { value: new Date(Math.max(...vols.map((v) => v.end))).toISOString(), format: 'RFC3339' },
          uss_base_url: this.utm?.cfg.ussBaseUrl,
        },
        details: { volumes: vols.map((v) => ({ ...toV4(v) })), off_nominal_volumes: [], priority: 0 },
      },
    };
  }
}

function toV4(v: OperationVolume) {
  const ring = v.polygon.slice(0, -1);
  return {
    volume: {
      outline_polygon: { vertices: ring.map(([lon, lat]) => ({ lat, lng: lon })) },
      altitude_lower: { value: Math.round(v.floorFt * 0.3048), reference: 'W84', units: 'M' },
      altitude_upper: { value: Math.round(v.ceilingFt * 0.3048), reference: 'W84', units: 'M' },
    },
    time_start: { value: new Date(v.start).toISOString(), format: 'RFC3339' },
    time_end: { value: new Date(v.end).toISOString(), format: 'RFC3339' },
  };
}

function applicationText(id: string, req: AuthorizationRequest, authority?: string, uasCeilingFt?: number): string {
  const start = Math.min(...req.volumes.map((v) => v.start));
  const end = Math.max(...req.volumes.map((v) => v.end));
  const ceil = Math.max(...req.volumes.map((v) => v.ceilingFt));
  const pts = req.volumes.flatMap((v) => v.polygon.slice(0, -1));
  const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const radiusNm = Math.max(...pts.map(([lo, la]) => Math.hypot(la - lat, (lo - lon) * Math.cos((lat * Math.PI) / 180)) * 60));
  return [
    `Flight authorization request${authority ? ` — ${authority}` : ''}`,
    `Reference: AIRMAPS-${id.slice(0, 8).toUpperCase()}`,
    `Operator: ${req.operator.name}`,
    `Registration ID: ${req.operator.registration}`,
    req.operator.pilotId ? `Remote pilot / licence: ${req.operator.pilotId}` : '',
    `Aircraft: ${VEHICLES[req.vehicle].label}`,
    `Date/time (UTC): ${new Date(start).toISOString().replace('T', ' ').slice(0, 16)} – ${new Date(end).toISOString().replace('T', ' ').slice(11, 16)}`,
    `Area: centre ${lat.toFixed(5)}, ${lon.toFixed(5)}; radius ${(radiusNm * 1852).toFixed(0)} m (${req.volumes.length} volume${req.volumes.length > 1 ? 's' : ''})`,
    `Maximum altitude: ${Math.round(ceil)} ft (${Math.round(ceil * 0.3048)} m)`,
    uasCeilingFt !== undefined
      ? `UAS facility map ceiling: ${uasCeilingFt} ft AGL — ${ceil <= uasCeilingFt ? 'eligible for automatic (LAANC) authorization' : 'request exceeds the grid: further coordination'}`
      : '',
    req.purpose ? `Purpose: ${req.purpose}` : '',
  ].filter(Boolean).join('\n');
}
