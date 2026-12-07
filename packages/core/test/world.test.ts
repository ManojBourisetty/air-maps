// @verifies SR-3 SR-4 H3 H5 H7 H8 H14
import { describe, expect, it } from 'vitest';
import {
  buildGraph, canIFlyHere, checkConformance, checkSegment, circlePolygon, IntentBook, JURISDICTIONS, launchHazardArea,
  planRoutes, rocketStateAt, search, VEHICLE_GROUPS, VEHICLE_TYPES, VEHICLES, world, type Airspace, type Track,
} from '../src/index.ts';

const ctxFor = (id: string, extra: Partial<Parameters<typeof planRoutes>[1]> = {}) => {
  const r = world.REGION_BY_ID.get(id)!;
  return { graph: buildGraph(r.places, r.corridors, r.hazards), airspaces: r.airspaces, now: 0, region: id, resolvePlace: (x: string) => world.PLACE_BY_ID.get(x), ...extra };
};

describe('worldwide regions', () => {
  it('covers six continents and many jurisdictions', () => {
    expect(world.REGIONS.length).toBeGreaterThanOrEqual(12);
    const juris = new Set(world.REGIONS.map((r) => r.region.jurisdiction));
    expect(juris.size).toBeGreaterThanOrEqual(10);
    for (const j of juris) expect(JURISDICTIONS[j]).toBeTruthy();
    const lats = world.REGIONS.map((r) => r.region.center.lat);
    expect(Math.min(...lats)).toBeLessThan(-20); // southern hemisphere
  });

  it('has globally unique place ids', () => {
    const ids = world.ALL_PLACES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const r of world.REGIONS) {
    it(`${r.region.name}: pads lie in the region, outside prohibited zones, and are routable`, () => {
      const pads = r.places.filter((p) => p.kind === 'vertiport');
      const [w, s, e, n] = r.region.bounds;
      for (const p of r.places.filter((x) => x.kind !== 'waypoint')) {
        expect(p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n, `${p.id} outside bounds`).toBe(true);
        expect(checkSegment(p, p, 0, r.airspaces.filter((z) => z.type === 'prohibited'), 0).blockedBy, `${p.id} in prohibited`).toHaveLength(0);
      }
      const [route] = planRoutes({ from: pads[0].id, to: pads[pads.length - 1].id, vehicle: 'evtol', alternatives: false }, ctxFor(r.region.id));
      expect(route.legs.length).toBeGreaterThan(0);
      expect(r.region.timezone).toMatch(/\//);
    });
  }

  it('regionAt finds the region for a point', () => {
    expect(world.regionAt({ lat: 51.5, lon: -0.12 })?.region.id).toBe('london');
    expect(world.regionAt({ lat: 0, lon: -30 })).toBeUndefined();
  });

  it('search finds cities and worldwide airports', () => {
    const regions = world.REGIONS.map((r) => r.region);
    expect(search('tokyo', world.ALL_PLACES, [], 8, regions)[0].kind).toBe('region');
    expect(search('LHR', world.ALL_PLACES)[0].id).toBe('EGLL');
  });
});

describe('every vehicle class', () => {
  it('has a profile and belongs to a UI group', () => {
    const grouped = new Set(VEHICLE_GROUPS.flatMap((g) => g.types));
    for (const t of VEHICLE_TYPES) {
      expect(VEHICLES[t].label).toBeTruthy();
      expect(grouped.has(t), t).toBe(true);
    }
    expect(VEHICLE_TYPES).toEqual(expect.arrayContaining(['rocket', 'flying-car', 'balloon', 'glider', 'airship', 'bizjet', 'light']));
  });

  it('routes flying cars, and refuses to route rockets/balloons', () => {
    const [r] = planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'flying-car', alternatives: false }, ctxFor('bay-area'));
    expect(r.legs.every((l) => l.layerFt >= 1000)).toBe(true);
    expect(() => planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'rocket' }, ctxFor('bay-area'))).toThrow(/not routed/);
    expect(() => planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'balloon' }, ctxFor('bay-area'))).toThrow(/not routed/);
  });
});

describe('worldwide fixed-wing planning', () => {
  it('plans a business jet SFO → LHR on a great circle at cruise altitude', () => {
    const [r] = planRoutes({ from: 'KSFO', to: 'EGLL', vehicle: 'bizjet' }, ctxFor('bay-area'));
    expect(r.distanceNm).toBeGreaterThan(4500);
    expect(r.distanceNm).toBeLessThan(4700);
    expect(r.maxAltFt).toBe(43000);
    const maxLat = Math.max(...r.path.map((p) => p[1]));
    expect(maxLat).toBeGreaterThan(55); // great circle bows north over Canada/Greenland
    expect(r.profile[0].altFt).toBe(0);
    expect(r.profile.at(-1)!.altFt).toBe(0);
  });

  it('unwraps longitudes across the antimeridian (SFO → Tokyo)', () => {
    const [r] = planRoutes({ from: 'KSFO', to: 'RJTT', vehicle: 'airliner' }, ctxFor('bay-area'));
    for (let i = 1; i < r.path.length; i++) expect(Math.abs(r.path[i][0] - r.path[i - 1][0])).toBeLessThan(180);
  });

  it('limits cruise altitude on short hops and detours around blocking airspace', () => {
    const zone: Airspace = { id: 'X', name: 'Test closure', type: 'prohibited', floorFt: 0, ceilingFt: 60000, polygon: circlePolygon({ lat: 37.69, lon: -122.2 }, 3) };
    const [r] = planRoutes({ from: 'KSFO', to: 'KHWD', vehicle: 'light' }, ctxFor('bay-area', { airspaces: [zone] }));
    expect(r.maxAltFt).toBeLessThan(6500);
    expect(r.label).toMatch(/detour/);
    expect(r.warnings.find((w) => w.code === 'airspace-conflict')).toBeUndefined();
  });

  it('rejects out-of-range trips and non-airports', () => {
    expect(() => planRoutes({ from: 'KSFO', to: 'EGLL', vehicle: 'light' }, ctxFor('bay-area'))).toThrow(/range/);
    expect(() => planRoutes({ from: 'SFD', to: 'EGLL', vehicle: 'bizjet' }, ctxFor('bay-area'))).toThrow(/airport/);
  });
});

describe('door-to-door routing', () => {
  const home = '@37.7599,-122.4148'; // Mission District
  const office = '@37.3318,-121.8916'; // downtown San José
  it('air taxi: road to the nearest vertiport, fly, road to the door', () => {
    const [r] = planRoutes({ from: home, to: office, vehicle: 'evtol', alternatives: false }, ctxFor('bay-area'));
    expect(r.legs[0].mode).toBe('ground');
    expect(r.legs.at(-1)!.mode).toBe('ground');
    expect(r.legs.some((l) => l.mode === 'air')).toBe(true);
    expect(r.path[0][0]).toBeCloseTo(-122.4148);
  });
  it('flying car drives itself to and from the pads', () => {
    const [r] = planRoutes({ from: home, to: office, vehicle: 'flying-car', alternatives: false }, ctxFor('bay-area'));
    expect(r.legs[0].mode).toBe('drive');
    expect(r.legs[0].instruction).toMatch(/flight mode/);
    expect(r.legs.at(-1)!.instruction).toMatch(/drive mode/);
  });
  it('drone flies directly from the point', () => {
    const [r] = planRoutes({ from: '@37.79,-122.40', to: 'OKD', vehicle: 'drone', alternatives: false }, ctxFor('bay-area'));
    expect(r.legs[0].mode).toBe('air');
  });
});

describe('strategic deconfliction (4-D intents)', () => {
  it('a fully reserved corridor-layer is avoided or flagged', () => {
    const ctx = ctxFor('bay-area', { intents: new IntentBook() });
    const req = { from: 'SFD', to: 'OKD', vehicle: 'evtol' as const, alternatives: false, departAt: 0 };
    const [first] = planRoutes(req, ctx);
    const key = first.legs.find((l) => l.corridor === 'WBB-OKD')!;
    const cap = ctx.graph.corridors.get('WBB-OKD')!.capacityPerLayer;
    for (let i = 0; i < cap; i++) ctx.intents!.reserve(first, `other-${i}`);
    const [second] = planRoutes(req, ctx);
    const sameSlot = second.legs.find((l) => l.corridor === key.corridor && l.layerFt === key.layerFt);
    expect(sameSlot === undefined || second.warnings.some((w) => w.code === 'intent-conflict')).toBe(true);
  });
  it('release frees the reservation', () => {
    const book = new IntentBook();
    const [r] = planRoutes({ from: 'SFD', to: 'OKD', vehicle: 'evtol', alternatives: false, departAt: 0 }, ctxFor('bay-area'));
    book.reserve(r, 'a');
    const leg = r.legs.find((l) => l.mode === 'air')!;
    expect(book.occupancy(leg.corridor, leg.layerFt, 0, 60_000)).toBe(1);
    book.release('a');
    expect(book.occupancy(leg.corridor, leg.layerFt, 0, 60_000)).toBe(0);
  });
});

describe('conformance monitoring', () => {
  const [route] = planRoutes({ from: 'SFD', to: 'SJD', vehicle: 'evtol', alternatives: false }, ctxFor('bay-area'));
  const at = (i: number, dLat = 0, altDelta = 0): Track => ({
    id: 'x', callsign: 'X', vehicle: 'evtol', lat: route.path[i][1] + dLat, lon: route.path[i][0], altFt: route.path[i][2] + altDelta,
    headingDeg: 0, groundSpeedKt: 120, verticalRateFpm: 0, source: 'sim', trust: 'simulated', updatedAt: 0,
  });
  it('on-route aircraft conform', () => expect(checkConformance(at(3), route).conforming).toBe(true));
  it('lateral and vertical deviations are flagged', () => {
    expect(checkConformance(at(3, 0.03), route).conforming).toBe(false); // ~1.8 nm off
    expect(checkConformance(at(3, 0, 800), route).conforming).toBe(false);
  });
});

describe('can I fly here?', () => {
  const bay = world.REGION_BY_ID.get('bay-area')!;
  const ctx = { airspaces: bay.airspaces, hazards: bay.hazards, jurisdiction: JURISDICTIONS.FAA };
  it('controlled airspace needs authorisation', () => {
    expect(canIFlyHere({ lat: 37.6213, lon: -122.379 }, 200, 'drone', ctx).verdict).toBe('authorization');
  });
  it('drone above the national limit is prohibited', () => {
    const r = canIFlyHere({ lat: 37.9, lon: -122.0 }, 600, 'drone', ctx);
    expect(r.verdict).toBe('prohibited');
    expect(r.reasons.join(' ')).toMatch(/400 ft/);
  });
  it('flags ground hazards and uses metric in China', () => {
    expect(canIFlyHere({ lat: 37.768, lon: -122.3893 }, 200, 'drone', ctx).hazards.length).toBeGreaterThan(0);
    const cn = world.REGION_BY_ID.get('shenzhen')!;
    const r = canIFlyHere(cn.region.center, 600, 'drone', { airspaces: cn.airspaces, hazards: cn.hazards, jurisdiction: JURISDICTIONS.CAAC });
    expect(r.reasons.join(' ')).toMatch(/183 m/);
  });
});

describe('rockets', () => {
  const site = world.SPACEPORTS.find((s) => s.id === 'CCSFS')!;
  it('hazard area extends downrange and closes airspace while active', () => {
    const z = launchHazardArea(site, 0, 1000, 'Test');
    const down = { lat: site.lat, lon: site.lon + 0.5 };
    expect(checkSegment(down, down, 35000, [z], 500).blockedBy).toHaveLength(1);
    expect(checkSegment(down, down, 35000, [z], 2000).blockedBy).toHaveLength(0);
  });
  it('ascends and accelerates after lift-off', () => {
    const a = rocketStateAt(site, 0, 60_000, 'R')!;
    const b = rocketStateAt(site, 0, 240_000, 'R')!;
    expect(b.altFt).toBeGreaterThan(a.altFt);
    expect(b.groundSpeedKt).toBeGreaterThan(a.groundSpeedKt);
    expect(rocketStateAt(site, 0, -1, 'R')).toBeUndefined();
  });
});
