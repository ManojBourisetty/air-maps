import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import {
  bayArea,
  planRoutes,
  RoutingError,
  search,
  VEHICLES,
  zonesAt,
  type Route,
  type RoutePreference,
  type VehicleType,
} from '@air-maps/core';
import type { LiveEngine } from './engine.ts';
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
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function createApp(engine: LiveEngine, opts: { staticDir?: string } = {}) {
  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [];
  const on = (method: string, path: string, handler: Handler) =>
    routes.push({ method, pattern: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), handler });

  const place = (id: string) => {
    const p = engine.graph.places.get(decodeURIComponent(id));
    if (!p) throw new HttpError(404, `Unknown place: ${id}`, 'not-found');
    return p;
  };

  const slotExtra = (placeId: string) => (start: number) =>
    engine.simulator.arrivalsBetween(placeId, start, start + SLOT_MINUTES * 60_000);

  const withSlot = (r: Route): Route => {
    const dest = engine.graph.places.get(r.legs.at(-1)!.to)!;
    if (!dest.pads) return r;
    const w = engine.slots.window(dest, r.arriveAt, slotExtra(dest.id)(engine.slots.windowStart(r.arriveAt)));
    const out = { ...r, arrivalSlot: w, warnings: [...r.warnings] };
    if (w.booked >= w.capacity) {
      out.warnings.push({ code: 'slot-unavailable', message: `${dest.name} has no free landing slot at arrival time` });
    }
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

  const plan = (body: any) => {
    try {
      return planRoutes(parseRouteRequest(body), engine.routingContext()).map(withSlot);
    } catch (e) {
      if (e instanceof RoutingError) throw new HttpError(e.code === 'unknown-place' ? 404 : 422, e.message, e.code);
      throw e;
    }
  };

  on('GET', '/api/health', () => ({ ok: true, t: Date.now() }));

  on('GET', '/api/region', () => ({
    region: bayArea.REGION,
    places: bayArea.PLACES,
    corridors: bayArea.CORRIDORS,
    airspaces: engine.airspaces(),
    vehicles: VEHICLES,
  }));

  on('GET', '/api/snapshot', () => engine.snapshot());

  on('GET', '/api/search', ({ query }) => ({
    results: search(query.get('q') ?? '', bayArea.PLACES, engine.snapshot().tracks, Number(query.get('limit') ?? 8)),
  }));

  on('GET', '/api/places/:id', ({ params }) => {
    const p = place(params[0]);
    const snap = engine.snapshot();
    const now = Date.now();
    return {
      place: p,
      live: snap.vertiports[p.id] ?? null,
      slots: p.pads ? engine.slots.windows(p, now, 6, slotExtra(p.id)) : [],
      wind: snap.weather.wind,
      airspace: zonesAt(p, 1000, engine.airspaces(), now).map(({ id, name, type, floorFt, ceilingFt }) => ({ id, name, type, floorFt, ceilingFt })),
      corridors: (engine.graph.adjacency.get(p.id) ?? []).map((e) => ({ key: e.corridor.key, name: e.corridor.name, to: e.to.id })),
    };
  });

  on('GET', '/api/flights/:id', ({ params }) => {
    const t = engine.track(decodeURIComponent(params[0]));
    if (!t) throw new HttpError(404, 'Flight not found (it may have landed)', 'not-found');
    const f = engine.simulator.flights.get(t.id);
    return { track: t, route: f?.route ?? null };
  });

  on('POST', '/api/routes', ({ body }) => ({ routes: plan(body) }));

  /** Start navigation: plans the route and flies it as "ownship". */
  on('POST', '/api/flights', ({ body }) => {
    const routes = plan({ ...body, alternatives: body?.routeId ? true : false });
    const route = routes.find((r) => r.id === body?.routeId) ?? routes[0];
    const dest = engine.graph.places.get(route.legs.at(-1)!.to)!;
    let slot;
    if (dest.pads) {
      try {
        slot = engine.slots.book(dest, route.arriveAt, slotExtra(dest.id)(engine.slots.windowStart(route.arriveAt)));
      } catch {
        slot = undefined; // proceed; warning already on the route
      }
    }
    const f = engine.simulator.flyRoute(route);
    return { flightId: f.id, route, slot };
  });

  on('DELETE', '/api/flights/:id', ({ params }) => {
    const f = engine.simulator.flights.get(decodeURIComponent(params[0]));
    if (!f?.ownship) throw new HttpError(404, 'No such navigation flight', 'not-found');
    engine.simulator.flights.delete(f.id);
    return { ok: true };
  });

  on('GET', '/api/vertiports/:id/slots', ({ params, query }) => {
    const p = place(params[0]);
    if (!p.pads) throw new HttpError(400, `${p.name} does not take slot bookings`, 'bad-request');
    const from = Number(query.get('from') ?? Date.now());
    const count = Math.min(36, Number(query.get('count') ?? 6));
    return { place: p.id, slotMinutes: SLOT_MINUTES, windows: engine.slots.windows(p, from, count, slotExtra(p.id)) };
  });

  on('POST', '/api/vertiports/:id/slots', ({ params, body }) => {
    const p = place(params[0]);
    if (!p.pads) throw new HttpError(400, `${p.name} does not take slot bookings`, 'bad-request');
    const t = Number(body?.at ?? Date.now());
    try {
      return { booked: engine.slots.book(p, t, slotExtra(p.id)(engine.slots.windowStart(t))) };
    } catch (e) {
      throw new HttpError(409, (e as Error).message, 'slot-full');
    }
  });

  on('GET', '/api/airspace', ({ query }) => {
    const lat = Number(query.get('lat'));
    const lon = Number(query.get('lon'));
    const alt = Number(query.get('alt') ?? 1000);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { airspaces: engine.airspaces() };
    return { airspaces: zonesAt({ lat, lon }, alt, engine.airspaces(), Date.now()) };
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
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}
