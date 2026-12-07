import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import {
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
import { AuthorizationService, ValidationError, volumeAround, volumesFromRoute } from './authorization/service.ts';
import { Store } from './db.ts';
import type { LiveEngine, RegionRuntime } from './engine.ts';
import { latestRadar } from './live/radar.ts';
import { parseBroadcastRid, parseTelemetry, type BroadcastRid, type OperatorTelemetry, type RidServiceProvider, type View } from './live/remoteid.ts';
import { timingSafeEqual } from 'node:crypto';
import { log } from './log.ts';
import { minimumSafeAltitudeFt } from './live/terrain.ts';

const within = <T,>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]).catch(() => undefined);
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
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

export interface AppOptions {
  staticDir?: string;
  authorizations?: AuthorizationService;
  corsOrigin?: string;
  /** Requests per minute per client IP (token bucket). */
  rateLimitPerMin?: number;
  /** Trust X-Forwarded-For (behind a load balancer). */
  trustProxy?: boolean;
  /** API keys for receivers / operators posting traffic: name → key. */
  ingestKeys?: Record<string, string>;
  /** Air Maps as an ASTM F3411 Remote ID Service Provider (serves /uss/flights). */
  ridServiceProvider?: RidServiceProvider;
}

/** INGEST_KEYS="acme-air:longrandomkey,rx-sf-01:otherkey" → { 'acme-air': '…', … } */
export function parseIngestKeys(s = process.env.INGEST_KEYS ?? ''): Record<string, string> {
  return Object.fromEntries(s.split(',').map((x) => x.trim().split(':')).filter(([n, k]) => n && k && k.length >= 16));
}

const MAX_BODY = 1_000_000;

export function createApp(engine: LiveEngine, opts: AppOptions = {}) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const limit = opts.rateLimitPerMin ?? 600;
  const allow = (ip: string) => {
    const now = Date.now();
    const b = buckets.get(ip) ?? { tokens: limit, at: now };
    b.tokens = Math.min(limit, b.tokens + ((now - b.at) / 60_000) * limit);
    b.at = now;
    if (buckets.size > 50_000) buckets.clear();
    buckets.set(ip, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  };
  const authz = opts.authorizations ?? new AuthorizationService(engine, new Store(':memory:'));
  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [];
  const on = (method: string, path: string, handler: Handler) =>
    routes.push({ method, pattern: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), handler });

  const regionOrThrow = (id: string): RegionRuntime => {
    const r = engine.region(decodeURIComponent(id));
    if (!r) throw new HttpError(404, `Unknown region: ${id}`, 'not-found');
    return r;
  };
  const place = (id: string) => {
    const p = engine.catalog.get(decodeURIComponent(id));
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
    const dest = engine.catalog.get(route.legs.filter((l) => l.mode === 'air').at(-1)!.to);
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
    for (const id of [req.from, req.to]) if (!parsePoint(id) && !engine.catalog.has(id)) throw new HttpError(404, `Unknown place: ${id}`, 'unknown-place');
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

  on('GET', '/api/health', () => ({ ok: true, t: Date.now(), regions: engine.regions.size, mode: engine.mode }));

  /** Data feed status for operators and the UI's source panel. */
  on('GET', '/api/status', () => ({
    mode: engine.mode,
    airports: { count: engine.catalog.airports.length, source: engine.catalog.source },
    launches: { label: engine.launches.label, status: engine.launches.status() },
    tfr: engine.tfr ? { status: engine.tfr.status(), count: engine.tfr.areas().length, lastError: engine.tfr.lastError || undefined } : null,
    regions: [...engine.regions.values()].map((r) => ({ id: r.id, sources: r.snapshot().sources })),
  }));

  on('GET', '/api/launches', () => ({ source: engine.launches.label, launches: engine.launches.upcoming() }));

  on('GET', '/api/radar', async () => ({ radar: await latestRadar() }));

  on('GET', '/api/weather', ({ query }) => {
    const r = regionOrThrow(query.get('region') ?? 'bay-area');
    return { source: r.weather.label, live: r.weather.live, wind: r.weather.wind(), observations: r.weather.observations(), cells: r.weather.cells() };
  });

  on('GET', '/api/regions', () => ({
    regions: [...engine.regions.values()].map((r) => ({ ...r.data.region, jurisdiction: r.jurisdiction })),
    spaceports: world.SPACEPORTS,
    vehicles: VEHICLES,
    vehicleGroups: VEHICLE_GROUPS,
    jurisdictions: JURISDICTIONS,
  }));

  const regionPayload = async (r: RegionRuntime) => {
    // First load after start-up: give official airspace a few seconds so the map shows the authority's zones.
    if (!r.official && r.officialReady) await within(r.officialReady, 8000);
    return regionPayloadNow(r);
  };
  const regionPayloadNow = (r: RegionRuntime) => ({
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

  on('GET', '/api/snapshot', ({ query }) => {
    const r = query.get('region') ?? 'bay-area';
    return engine.snapshot(r === 'world' ? null : r);
  });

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
      metar: r.weather.observations().find((o) => o.station === p.id) ?? null,
      hazards: r.data.hazards.filter((h) => Math.hypot(h.lat - p.lat, (h.lon - p.lon) * Math.cos((p.lat * Math.PI) / 180)) * 60 < 1),
    };
  });

  on('GET', '/api/flights/:id', ({ params }) => {
    const found = engine.track(decodeURIComponent(params[0]));
    if (!found) throw new HttpError(404, 'Flight not found (it may have landed)', 'not-found');
    const f = found.region?.simulator.flights.get(found.track.id);
    return { track: found.track, route: f?.route ?? null, region: found.region?.id ?? null };
  });

  /** Terrain clearance (real elevation data): warn when a fixed-wing route would be below the minimum safe altitude. */
  const withTerrain = async (route: Route): Promise<Route> => {
    if (!engine.terrain || VEHICLES[route.vehicle].routing !== 'airway') return route;
    const air = route.path.slice(1, -1);
    if (air.length < 2) return route;
    const t = await within(engine.terrain.maxAlongFt(air, route.distanceNm > 500 ? 10 : 2, route.distanceNm > 500 ? 7 : 9), 5000);
    if (!t) return route;
    const msa = minimumSafeAltitudeFt(t.maxFt);
    const out = { ...route, terrainMaxFt: t.maxFt, minimumSafeAltitudeFt: msa, warnings: [...route.warnings] };
    if (route.maxAltFt < msa) {
      out.warnings.push({ code: 'terrain', message: `Terrain up to ${t.maxFt.toLocaleString()} ft MSL on this route — minimum safe altitude ${msa.toLocaleString()} ft; cruise is ${route.maxAltFt.toLocaleString()} ft` });
    }
    return out;
  };

  on('POST', '/api/routes', async ({ body }) => ({ routes: await Promise.all(plan(body).routes.map(withTerrain)) }));

  on('GET', '/api/terrain', async ({ query }) => {
    const lat = Number(query.get('lat'));
    const lon = Number(query.get('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new HttpError(400, 'lat/lon required', 'bad-request');
    if (!engine.terrain) throw new HttpError(503, 'Terrain service disabled in sim mode', 'unavailable');
    const ft = await within(engine.terrain.elevationFt(lat, lon), 5000);
    if (ft === undefined) throw new HttpError(503, 'Terrain tiles unreachable', 'unavailable');
    return { lat, lon, elevationFt: ft, source: 'AWS Terrain Tiles (Mapzen terrarium; SRTM/NED/GMTED)' };
  });

  /** Start navigation: plans the route, reserves its 4-D intent and flies it as "ownship". */
  on('POST', '/api/flights', ({ body }) => {
    const { routes, region } = plan({ ...body, alternatives: body?.routeId ? true : false });
    const route = routes.find((r) => r.id === body?.routeId) ?? routes[0];
    if (VEHICLES[route.vehicle].routing !== 'corridor' || !region) {
      throw new HttpError(422, 'Navigation mode is available for air taxis, drones, helicopters and flying cars', 'bad-request');
    }
    const dest = engine.catalog.get(route.legs.filter((l) => l.mode === 'air').at(-1)!.to);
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
  on('GET', '/api/check', async ({ query }) => {
    const lat = Number(query.get('lat'));
    const lon = Number(query.get('lon'));
    const alt = Number(query.get('alt') ?? 200);
    const vehicle = (query.get('vehicle') ?? 'drone') as VehicleType;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new HttpError(400, 'lat/lon required', 'bad-request');
    if (!VEHICLE_TYPES.includes(vehicle)) throw new HttpError(400, `Unknown vehicle "${vehicle}"`, 'bad-request');
    if (!Number.isFinite(alt) || alt < 0 || alt > 60_000) throw new HttpError(400, 'alt must be 0–60000 ft', 'bad-request');
    return engine.checkPoint({ lat, lon }, alt, vehicle);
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

  // ---------------------------------------------------------------- Real drone / air-taxi traffic
  const ingestKeys = opts.ingestKeys ?? parseIngestKeys();
  const ingestor = (req: IncomingMessage): string => {
    const given = Buffer.from(String(req.headers['x-api-key'] ?? ''));
    for (const [name, key] of Object.entries(ingestKeys)) {
      const k = Buffer.from(key);
      if (k.length === given.length && timingSafeEqual(k, given)) return name;
    }
    throw new HttpError(401, 'Valid x-api-key required (INGEST_KEYS)', 'unauthorized');
  };
  /** Broadcast Remote ID receivers: decoded F3411 / OpenDroneID messages. */
  on('POST', '/api/ingest/remoteid', ({ req, body }) => {
    const who = ingestor(req);
    const msgs: BroadcastRid[] = Array.isArray(body?.messages) ? body.messages.slice(0, 2000) : [];
    const now = Date.now();
    const tracks = msgs.map((m) => parseBroadcastRid(m, String(body?.receiver ?? who).slice(0, 40), now)).filter((t) => t !== null);
    engine.ingest.put(tracks);
    return { accepted: tracks.length, rejected: msgs.length - tracks.length };
  });
  /** Operators (air taxis, helicopters, delivery drones): own-fleet telemetry. */
  on('POST', '/api/ingest/telemetry', ({ req, body }) => {
    const who = ingestor(req);
    const items: OperatorTelemetry[] = Array.isArray(body?.tracks) ? body.tracks.slice(0, 2000) : [];
    const now = Date.now();
    const tracks = items.map((t) => parseTelemetry(t, who, now)).filter((t) => t !== null);
    engine.ingest.put(tracks);
    return { accepted: tracks.length, rejected: items.length - tracks.length };
  });
  /** Zoomed-in clients ask for network Remote ID in their view (F3411 limits a view to a 7 km diagonal). */
  on('GET', '/api/remoteid/view', ({ query }) => {
    const v = (query.get('bounds') ?? '').split(',').map(Number) as View;
    if (v.length !== 4 || !v.every(Number.isFinite)) throw new HttpError(400, 'bounds=minLat,minLon,maxLat,maxLon required', 'bad-request');
    if (!engine.remoteId) return { watching: false, reason: 'Network Remote ID not configured' };
    return { watching: engine.remoteId.requestView(v), maxDiagonalKm: 7 };
  });
  /** ASTM F3411 Service Provider endpoints (Display Providers call these with an rid.display_provider token). */
  const viewParam = (q: URLSearchParams): View => {
    const v = (q.get('view') ?? '').split(',').map(Number);
    if (v.length !== 4 || !v.every(Number.isFinite)) throw new HttpError(400, 'view=lat1,lng1,lat2,lng2 required', 'bad-request');
    return v as View;
  };
  on('GET', '/uss/flights', ({ req, query }) => {
    if (!opts.ridServiceProvider) throw new HttpError(404, 'Not a Remote ID Service Provider', 'not-found');
    if (!/^Bearer \S+/.test(String(req.headers.authorization ?? ''))) throw new HttpError(401, 'Bearer token required', 'unauthorized');
    return opts.ridServiceProvider.flightsIn(viewParam(query));
  });

  // ---------------------------------------------------------------- Flight authorizations (gap M17)
  /** Owner = an anonymous per-device ID until accounts (OIDC) are added; scopes listing/cancel. */
  const ownerOf = (req: IncomingMessage) => {
    const o = String(req.headers['x-airmaps-owner'] ?? '');
    if (!/^[A-Za-z0-9-]{16,64}$/.test(o)) throw new HttpError(401, 'x-airmaps-owner header required', 'unauthorized');
    return o;
  };
  on('POST', '/api/authorizations', async ({ req, body }) => {
    const owner = ownerOf(req);
    let volumes = body?.volumes;
    if (!volumes && body?.route?.path) volumes = volumesFromRoute(body.route as Route);
    if (!volumes && body?.area) {
      const a = body.area;
      volumes = [volumeAround(Number(a.lat), Number(a.lon), Math.min(5, Math.max(0.02, Number(a.radiusNm) || 0.25)), Number(a.ceilingFt) || 400, Number(a.start), Number(a.end))];
    }
    try {
      return { authorization: await authz.file(owner, { vehicle: body?.vehicle, operator: body?.operator, purpose: body?.purpose, routeId: body?.route?.id, volumes }) };
    } catch (e) {
      if (e instanceof ValidationError) throw new HttpError(400, e.message, 'bad-request');
      throw e;
    }
  });
  on('GET', '/api/authorizations', ({ req }) => ({ authorizations: authz.list(ownerOf(req)), utm: authz.utmLabel }));
  on('GET', '/api/authorizations/:id', ({ req, params }) => {
    const found = authz.get(params[0]);
    if (!found || found.owner !== ownerOf(req)) throw new HttpError(404, 'Not found', 'not-found');
    return { authorization: found.doc };
  });
  on('DELETE', '/api/authorizations/:id', async ({ req, params }) => {
    try {
      return { authorization: await authz.cancel(ownerOf(req), params[0]) };
    } catch (e) {
      if (e instanceof ValidationError) throw new HttpError(404, 'Not found', 'not-found');
      throw e;
    }
  });
  /** ASTM F3548 USS API: other USSs fetch our operational intent details (bearer token required). */
  on('GET', '/uss/v1/operational_intents/:id', ({ req, params }) => {
    if (!/^Bearer \S+/.test(String(req.headers.authorization ?? ''))) throw new HttpError(401, 'Bearer token required', 'unauthorized');
    const d = authz.ussDetails(params[0]);
    if (!d) throw new HttpError(404, 'Operational intent not found', 'not-found');
    return d;
  });

  const serveStatic = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (!opts.staticDir || req.method !== 'GET') return false;
    const url = new URL(req.url ?? '/', 'http://x');
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return false;
    }
    const root = normalize(opts.staticDir);
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return false;
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(opts.staticDir, 'index.html');
    if (!existsSync(file)) return false;
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      // Hashed build assets never change; everything else (index.html, sw.js) must revalidate so deploys land.
      'cache-control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    createReadStream(file).pipe(res);
    return true;
  };

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('access-control-allow-origin', opts.corsOrigin ?? '*');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
    res.setHeader('x-frame-options', 'SAMEORIGIN');
    res.setHeader('permissions-policy', 'geolocation=(self), camera=(), microphone=()');
    res.setHeader('access-control-allow-headers', 'content-type, x-airmaps-owner, authorization');
    res.setHeader('access-control-allow-methods', 'GET,POST,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    const ip = (opts.trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()) || req.socket.remoteAddress || '?';
    // Ingest is authenticated per key and may legitimately post every second from one IP.
    if ((url.pathname.startsWith('/api/') || url.pathname.startsWith('/uss/')) && !url.pathname.startsWith('/api/ingest/') && !allow(ip)) {
      res.setHeader('retry-after', '10');
      return send(res, 429, { error: 'Too many requests', code: 'rate-limited' });
    }

    const route = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
    if (!route) {
      if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/uss/') && serveStatic(req, res)) return;
      return send(res, 404, { error: 'Not found', code: 'not-found' });
    }
    try {
      let body: any;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > MAX_BODY) throw new HttpError(413, 'Request body too large', 'too-large');
          chunks.push(c as Buffer);
        }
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
      if (e instanceof HttpError) {
        if (e.status === 413) {
          // The rest of the upload is unread: close the socket so a keep-alive client cannot hang on it.
          res.setHeader('connection', 'close');
          res.on('finish', () => req.destroy());
        }
        return send(res, e.status, { error: e.message, code: e.code });
      }
      log.error('request failed', { method: req.method, path: url.pathname, error: (e as Error).message, stack: (e as Error).stack });
      send(res, 500, { error: 'Internal error', code: 'internal' });
    }
  };
}

function send(res: ServerResponse, status: number, data: unknown) {
  if (!res.headersSent) res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}
