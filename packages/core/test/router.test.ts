// @verifies SR-3 H3
import { describe, expect, it } from 'vitest';
import { bayArea, buildGraph, checkSegment, planRoutes, RoutingError, congestionKey, type RoutingContext } from '../src/index.ts';

const graph = buildGraph(bayArea.PLACES, bayArea.CORRIDORS);
const ctx = (over: Partial<RoutingContext> = {}): RoutingContext => ({ graph, airspaces: bayArea.AIRSPACES, now: 0, ...over });

describe('router', () => {
  it('plans an air-taxi route SF Downtown → San José Downtown', () => {
    const [r] = planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'evtol' }, ctx());
    expect(r.legs[0].from).toBe('SFD');
    expect(r.legs.at(-1)!.to).toBe('SJD');
    expect(r.distanceNm).toBeGreaterThan(35);
    expect(r.durationSec).toBeGreaterThan(15 * 60);
    expect(r.path[0][2]).toBeLessThan(100); // starts on the ground
    expect(r.profile.at(-1)!.altFt).toBeLessThan(100); // ends on the ground
    for (const l of r.legs) expect([1000, 1500, 2000, 2500]).toContain(l.layerFt);
  });

  it('returns distinct alternatives', () => {
    const routes = planRoutes({ from: 'SFD', to: 'FRE', vehicle: 'evtol' }, ctx());
    expect(routes.length).toBeGreaterThanOrEqual(2);
    const sigs = new Set(routes.map((r) => r.legs.map((l) => l.corridor).join('>')));
    expect(sigs.size).toBe(routes.length);
  });

  it('never crosses an active TFR, and an inactive TFR has no effect', () => {
    const tfrActive = bayArea.stadiumTfr(0, 10_000);
    const zones = [...bayArea.AIRSPACES, tfrActive];
    for (const [from, to] of [['MTV', 'SJD'], ['FRE', 'MTV'], ['KSJC', 'FRE'], ['PAL', 'SJD']]) {
      for (const r of planRoutes({ from, to, vehicle: 'evtol' }, ctx({ airspaces: zones }))) {
        for (const l of r.legs) {
          const a = graph.places.get(l.from)!;
          const b = graph.places.get(l.to)!;
          expect(checkSegment(a, b, l.layerFt, [tfrActive], 0).blockedBy).toHaveLength(0);
        }
      }
    }
    const base = planRoutes({ from: 'MTV', to: 'SJD', vehicle: 'evtol', alternatives: false }, ctx())[0];
    const later = planRoutes({ from: 'MTV', to: 'SJD', vehicle: 'evtol', alternatives: false }, ctx({ airspaces: [...bayArea.AIRSPACES, bayArea.stadiumTfr(50_000, 60_000)] }))[0];
    expect(later.id).toBe(base.id);
  });

  it('least-congested route avoids a saturated corridor', () => {
    const congestion: Record<string, number> = {};
    for (const l of [1000, 1500, 2000, 2500]) congestion[congestionKey('WCB-WSB', l)] = 1.5;
    const [r] = planRoutes({ from: 'MBY', to: 'RWC', vehicle: 'evtol', preference: 'least-congested', alternatives: false }, ctx({ congestion }));
    expect(r.legs.map((l) => l.corridor)).not.toContain('WCB-WSB');
  });

  it('flags controlled airspace with a clearance warning', () => {
    const [r] = planRoutes({ from: 'MBY', to: 'KSFO', vehicle: 'evtol', alternatives: false }, ctx());
    expect(r.warnings.map((w) => w.code)).toContain('clearance-required');
  });

  it('drones fly the 400 ft layer and are range-limited', () => {
    const [r] = planRoutes({ from: 'SFD', to: 'OKD', vehicle: 'drone', alternatives: false }, ctx());
    expect(r.legs.every((l) => l.layerFt === 400)).toBe(true);
    expect(() => planRoutes({ from: 'SAU', to: 'SJD', vehicle: 'drone' }, ctx())).toThrow(RoutingError);
  });

  it('headwind increases flight time', () => {
    const calm = planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'evtol', alternatives: false }, ctx())[0];
    const head = planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'evtol', alternatives: false }, ctx({ wind: { fromDeg: 150, speedKt: 30 } }))[0];
    expect(head.durationSec).toBeGreaterThan(calm.durationSec);
  });

  it('rejects unknown places and airliners', () => {
    expect(() => planRoutes({ from: 'XXX', to: 'SJD', vehicle: 'evtol' }, ctx())).toThrow(/Unknown origin/);
    expect(() => planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'airliner' }, ctx())).toThrow(RoutingError);
  });
});
