import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import {
  canIFlyHere,
  JURISDICTIONS,
  parsePoint,
  planRoutes,
  RoutingError,
  search,
  VEHICLE_GROUPS,
  VEHICLES,
  world,
  zonesAt,
  type Route,
  type RoutePreference,
  type VehicleType,
} from '@air-maps/core';
import type { LiveEngine, RegionRuntime } from './engine.ts';
import { SLOT_MINUTES } from './slots.ts';

type Handler = (ctx: { req: IncomingMessage; res: ServerResponse; params: string[]; query: URLSearchParams; body: any }) => unknown;

class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'error') {
    super(message);
  }
}

const VEHICLE_TYPES = Object.keys(VEHICLES) as VehicleType[];
const PREFS: RoutePreference[] = ['fastest', 'least-congested', 'quietest', 'efficient'];
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function createApp(engine: LiveEngine, opts: { staticDir?: string } = {}) {
  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [];
  const on = (method: string, path: string, handler: Handler) =>
    routes.push({ method, pattern: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), handler });

  const regionOrThrow = (id: string): RegionRuntime => {
    const r = engine.region(decodeURIComponent(id));
    if (!r) throw new HttpError(404, `Unknown region: ${id}`, 'not-found');
    return r;
  };
  const place = (id: string) => {
    const p = world.PLACE_BY_ID.get(decodeURIComponent(id));
    if (!p) throw new HttpError(404, `Unknown place: ${id}`, 'not-found');
    return p;
  };
  const endpointRegion = (id: string) => {
    const pt = parsePoint(id);
    return pt ? engine.regionAt(pt) : engine.regionOf(id);
  };

  const slotExtra = (r: RegionRuntime, placeId: string) => (start: number) =>
    r.simulator.arrivalsBetween(placeId, start, start + SLOT_MINUTES * 60_000);

  const withSlot = (r: RegionRuntime | undefined, route: Route): Route => {
    const dest = world.PLACE_BY_ID.get(route.legs.filter((l) => l.mode === 'air').at(-1)!.to);
    const rr = dest?.region ? engine.region(dest.region) : r;
    if (!dest?.pads || !rr) return route;
    const w = rr.slots.window(dest, route.arriveAt, slotExtra(rr, dest.id)(rr.slots.windowStart(route.arriveAt)));
    const out = { ...route, arrivalSlot: w, warnings: [...route.warnings] };
    if (w.booked >= w.capacity) out.warnings.push({ code: 'slot-unavailable', message: `${dest.name} has no free landing slot at arrival time` });
    return out;
  };

  const parseRouteRequest = (body: any) => {
    const from = String(body?.from ?? '');
    const to = String(body?.to ?? '');
    const vehicle = (body?.vehicle ?? 'evtol') as VehicleType;
    const preference = (body?.preference ?? 'fastest') as RoutePreference;
    if (!from || !to) throw new HttpError(400, '"from" and "to" are required', 'bad-request');
    if (!VEHICLE_TYPES.includes(vehicle)) throw new HttpError(400, `Unknown vehicle "${vehicle}"`, 'bad-request');
    if (!PREFS.includes(preference)) throw new HttpError(400, `Unknown preference "${preference}"`, 'bad-request');
    const departAt = body?.departAt ? Number(body.departAt) : undefined;
    return { from, to, vehicle, preference, departAt, alternatives: body?.alternatives !== false };
  };

  /** Pick the routing context: a city region for corridor vehicles, the whole world for fixed-wing. */
  const plan = (body: any): { routes: Route[]; region?: RegionRuntime } => {
    const req = parseRouteRequest(body);
    const profile = VEHICLES[req.vehicle];
    for (const id of [req.from, req.to]) if (!parsePoint(id) && !world.PLACE_BY_ID.has(id)) throw new HttpError(404, `Unknown place: ${id}`, 'unknown-place');
    try {
      if (profile.routing === 'airway') {
        const r = endpointRegion(req.from) ?? engine.bay;
        const ctx = { ...r.routingContext(), airspaces: engine.allAirspace() };
        return { routes: planRoutes(req, ctx).map((x) => withSlot(r, x)), region: r };
      }
      const ra = endpointRegion(req.from);
      const rb = endpointRegion(req.to);
      if (!ra || !rb) throw new HttpError(422, 'That point is outside every supported city region', 'no-route');
      if (ra !== rb) {
        throw new HttpError(422, `${profile.label}s fly within one city region — ${ra.data.region.name} → ${rb.data.region.name} needs a plane or jet`, 'no-route');
      }
      return { routes: planRoutes(req, ra.routingContext()).map((x) => withSlot(ra, x)), region: ra };
    } catch (e) {
      if (e instanceof RoutingError) throw new HttpError(e.code === 'unknown-place' ? 404 : 422, e.message, e.code);
      throw e;
    }
  };

  on('GET', '/api/health', () => ({ ok: true, t: Date.now(), regions: engine.regions.size }));

  on('GET', '/api/regions', () => ({
    regions: [...engine.regions.values()].map((r) => ({ ...r.data.region, jurisdiction: r.jurisdiction })),
    spaceports: world.SPACEPORTS,
    vehicles: VEHICLES,
    vehicleGroups: VEHICLE_GROUPS,
    jurisdictions: JURISDICTIONS,
  }));

  const regionPayload = (r: RegionRuntime) => ({
    region: r.data.region,
    jurisdiction: r.jurisdiction,
    places: r.data.places,
    corridors: r.data.corridors,
    airspaces: r.airspaces(),
    hazards: r.data.hazards,
    vehicles: VEHICLES,
  });
  on('GET', '/api/regions/:id', ({ params }) => regionPayload(regionOrThrow(params[0])));
  /** Back-compat: default region. */
  on('GET', '/api/region', () => regionPayload(engine.bay));

  on('GET', '/api/snapshot', ({ query }) => engine.snapshot(query.get('region') ?? 'bay-area'));

  on('GET', '/api/replay', ({ query }) => {
    const r = regionOrThrow(query.get('region') ?? 'bay-area');
    const t = Number(query.get('t') ?? Date.now());
    const s = r.replay(t);
    return { range: r.historyRange(), snapshot: s ? { ...s, global: engine.global(), replay: true } : null };
  });

  on('GET', '/api/search', ({ query }) => ({
    results: search(
      query.get('q') ?? '',
      engine.allPlaces(),
      engine.allTracks(),
      Number(query.get('limit') ?? 8),
      [...engine.regions.values()].map((r) => r.data.region),
    ),
  }));

  on('GET', '/api/places/:id', ({ params }) => {
    const p = place(params[0]);
    const r = p.region ? engine.region(p.region) : undefined;
    const now = Date.now();
    if (!r) return { place: p, live: null, slots: [], wind: null, airspace: [], corridors: [], board: { arrivals: [], departures: [] }, region: null };
    const snap = r.snapshot();
    return {
      place: p,
      region: r.id,
      timezone: r.data.region.timezone,
      jurisdiction: r.jurisdiction,
      live: snap.vertiports[p.id] ?? null,
      slots: p.pads ? r.slots.windows(p, now, 6, slotExtra(r, p.id)) : [],
      wind: snap.weather.wind,
      airspace: zonesAt(p, 1000, r.airspaces(), now).map(({ id, name, type, floorFt, ceilingFt, source, validUntil }) => ({ id, name, type, floorFt, ceilingFt, source, validUntil })),
      corridors: (r.graph.adjacency.get(p.id) ?? []).map((e) => ({ key: e.corridor.key, name: e.corridor.name, to: e.to.id })),
      board: r.board(p.id),
      hazards: r.data.hazards.filter((h) => Math.hypot(h.lat - p.lat, (h.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180)) * 60 < 1),
    };
  });

  on('GET', '/api/flights/:id', ({ params }) => {
    const found = engine.track(decodeURIComponent(params[0]));
    if (!found) throw new HttpError(404, 'Flight not found (it may have landed)', 'not-found');
    const f = found.region?.simulator.flights.get(found.track.id);
    return { track: found.track, route: f?.route ?? null, region: found.region?.id ?? null };
  });

  on('POST', '/api/routes', ({ body }) => ({ routes: plan(body).routes }));

  /** Start navigation: plans the route, reserves its 4-D intent and flies it as "ownship". */
  on('POST', '/api/flights', ({ body }) => {
    const { routes, region } = plan({ ...body, alternatives: body?.routeId ? true : false });
    const route = routes.find((r) => r.id === body?.routeId) ?? routes[0];
    if (VEHICLES[route.vehicle].routing !== 'corridor' || !region) {
      throw new HttpError(422, 'Navigation mode is available for air taxis, drones, helicopters and flying cars', 'bad-request');
    }
    const dest = world.PLACE_BY_ID.get(route.legs.filter((l) => l.mode === 'air').at(-1)!.to);
    let slot;
    if (dest?.pads) {
      try {
        slot = region.slots.book(dest, route.arriveAt, slotExtra(region, dest.id)(region.slots.windowStart(route.arriveAt)));
      } catch {
        slot = undefined; // proceed; warning already on the route
      }
    }
    const f = region.simulator.flyRoute(route);
    return { flightId: f.id, route, slot, region: region.id };
  });

  on('DELETE', '/api/flights/:id', ({ params }) => {
    const id = decodeURIComponent(params[0]);
    for (const r of engine.regions.values()) {
      const f = r.simulator.flights.get(id);
      if (f?.ownship) {
        r.simulator.flights.delete(id);
        r.intents.release(id);
        return { ok: true };
      }
    }
    throw new HttpError(404, 'No such navigation flight', 'not-found');
  });

  const padRegion = (id: string) => {
    const p = place(id);
    const r = p.region ? engine.region(p.region) : undefined;
    if (!p.pads || !r) throw new HttpError(400, `${p.name} does not take slot bookings`, 'bad-request');
    return { p, r };
  };
  on('GET', '/api/vertiports/:id/slots', ({ params, query }) => {
    const { p, r } = padRegion(params[0]);
    const from = Number(query.get('from') ?? Date.now());
    const count = Math.min(36, Number(query.get('count') ?? 6));
    return { place: p.id, slotMinutes: SLOT_MINUTES, windows: r.slots.windows(p, from, count, slotExtra(r, p.id)) };
  });
  on('POST', '/api/vertiports/:id/slots', ({ params, body }) => {
    const { p, r } = padRegion(params[0]);
    const t = Number(body?.at ?? Date.now());
    try {
      return { booked: r.slots.book(p, t, slotExtra(r, p.id)(r.slots.windowStart(t))) };
    } catch (e) {
      throw new HttpError(409, (e as Error).message, 'slot-full');
    }
  });

  on('GET', '/api/airspace', ({ query }) => {
    const lat = Number(query.get('lat'));
    const lon = Number(query.get('lon'));
    const alt = Number(query.get('alt') ?? 1000);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { airspaces: engine.bay.airspaces() };
    const r = engine.regionAt({ lat, lon });
    const zones = r ? r.airspaces() : engine.launches.areas();
    return { airspaces: zonesAt({ lat, lon }, alt, zones, Date.now()) };
  });

  /** "Can I fly here?" — any point on Earth, any vehicle, local rules (gap M7). */
  on('GET', '/api/check', ({ query }) => {
    const lat = Number(query.get('lat'));
    const lon = Number(query.get('lon'));
    const alt = Number(query.get('alt') ?? 200);
    const vehicle = (query.get('vehicle') ?? 'drone') as VehicleType;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, 'lat/lon required', 'bad-request');
    if (!VEHICLE_TYPES.includes(vehicle)) throw new HttpError(400, `Unknown vehicle "${vehicle}"`, 'bad-request');
    const r = engine.regionAt({ lat, lon });
    const result = canIFlyHere({ lat, lon }, alt, vehicle, {
      airspaces: r ? r.airspaces() : engine.launches.areas(),
      hazards: r?.data.hazards ?? [],
      jurisdiction: r?.jurisdiction,
      region: r?.id,
    });
    if (!r) result.reasons.push('Outside Air Maps city coverage — local data unavailable; check your national authority');
    return result;
  });

  /** Open data export (gap M14): no lock-in — take the region's aeronautical layers with you. */
  on('GET', '/api/export/:id', ({ params, res }) => {
    const r = regionOrThrow(params[0].replace(/\.geojson$/, ''));
    const fc = {
      type: 'FeatureCollection',
      metadata: { region: r.data.region, jurisdiction: r.jurisdiction, generatedAt: new Date().toISOString(), license: 'Demo data — not for navigation' },
      features: [
        ...r.airspaces().map((z) => ({ type: 'Feature', properties: { layer: 'airspace', ...z, polygon: undefined }, geometry: { type: 'Polygon', coordinates: [z.polygon] } })),
        ...r.data.corridors.map((c) => {
          const a = r.graph.places.get(c.from)!;
          const b = r.graph.places.get(c.to)!;
          return { type: 'Feature', properties: { layer: 'corridor', ...c }, geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] } };
        }),
        ...r.data.places.map((p) => ({ type: 'Feature', properties: { layer: 'place', ...p }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
        ...r.data.hazards.map((h) => ({ type: 'Feature', properties: { layer: 'hazard', ...h }, geometry: { type: 'Point', coordinates: [h.lon, h.lat] } })),
      ],
    };
    res.setHeader('content-disposition', `attachment; filename="air-maps-${r.id}.geojson"`);
    return fc;
  });

  const serveStatic = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (!opts.staticDir || req.method !== 'GET') return false;
    const url = new URL(req.url ?? '/', 'http://x');
    let file = normalize(join(opts.staticDir, decodeURIComponent(url.pathname)));
    if (!file.startsWith(normalize(opts.staticDir))) return false;
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(opts.staticDir, 'index.html');
    if (!existsSync(file)) return false;
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
    return true;
  };

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type');
    res.setHeader('access-control-allow-methods', 'GET,POST,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();

    const route = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
    if (!route) {
      if (!url.pathname.startsWith('/api/') && serveStatic(req, res)) return;
      return send(res, 404, { error: 'Not found', code: 'not-found' });
    }
    try {
      let body: any;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          throw new HttpError(400, 'Invalid JSON body', 'bad-request');
        }
      }
      const params = url.pathname.match(route.pattern)!.slice(1);
      send(res, 200, await route.handler({ req, res, params, query: url.searchParams, body }));
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, code: e.code });
      console.error(e);
      send(res, 500, { error: 'Internal error', code: 'internal' });
    }
  };
}

function send(res: ServerResponse, status: number, data: unknown) {
  if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}
