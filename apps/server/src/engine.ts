import {
  bayArea,
  buildGraph,
  checkConformance,
  computeCongestion,
  detectConflicts,
  IntentBook,
  JURISDICTIONS,
  world,
  type Airspace,
  type ConformanceAlert,
  type GlobalLayer,
  type LiveSnapshot,
  type Place,
  type RegionData,
  type RoutingContext,
  type SkyGraph,
  type Track,
} from '@air-maps/core';
import { Catalog } from './catalog.ts';
import { LaunchScheduler } from './launches.ts';
import { ReadsbSource } from './live/adsb.ts';
import { Terrain } from './live/terrain.ts';
import { TfrFeed } from './live/tfr.ts';
import { LiveWeather, SimWeather, type WeatherProvider } from './live/weather.ts';
import { Simulator } from './simulator.ts';
import { SlotBook } from './slots.ts';
import type { TrafficSource } from './sources/types.ts';
import { WeatherModel } from './weather.ts';

const STALE_DROP_MS = 60_000;
const HISTORY_EVERY_MS = 5_000;
const HISTORY_SPAN_MS = 30 * 60_000;

export interface EngineOptions {
  now?: () => number;
  random?: () => number;
  /** Limit which regions run (default: all). */
  regions?: string[];
  simTargets?: ConstructorParameters<typeof Simulator>[0]['targets'];
  /** Extra sources per region id (e.g. OpenSky ADS-B). */
  extraSources?: Record<string, TrafficSource[]>;
  /**
   * sim:    everything simulated (demo, tests).
   * hybrid: real ADS-B, weather, TFRs and launches; air taxis, drones and flying cars simulated
   *         (those services are not operating yet) — the simulator also backfills if ADS-B drops.
   * live:   real feeds only; nothing simulated.
   */
  dataMode?: DataMode;
  /** Override the ADS-B source per region (tests). */
  adsbFactory?: (data: RegionData) => TrafficSource | undefined;
  /** Terrain elevation service (default: AWS Terrain Tiles outside sim mode). */
  terrain?: Terrain | null;
}

export type DataMode = 'sim' | 'hybrid' | 'live';
/** Vehicle classes real feeds cover today; in hybrid mode the simulator leaves them to ADS-B. */
const REAL_CLASSES = ['helicopter', 'airliner', 'bizjet', 'light', 'balloon', 'glider', 'airship'] as const;
const ADSB_BACKFILL_MS = 2 * 60_000;

export interface BoardEntry {
  id: string;
  callsign: string;
  vehicle: string;
  place: string;
  time: number;
  status: string;
}

/** Everything live about one region (city). Production: one stream-processing partition per region. */
export class RegionRuntime {
  readonly graph: SkyGraph;
  readonly weather: WeatherProvider;
  readonly adsb?: TrafficSource;
  private adsbDownSince = 0;
  readonly slots = new SlotBook();
  readonly intents = new IntentBook();
  readonly simulator: Simulator;
  readonly sources: TrafficSource[];
  readonly staticAirspace: Airspace[];
  readonly id: string;
  readonly mode: DataMode;
  private congestion: Record<string, number> = {};
  private last?: Omit<LiveSnapshot, 'global'>;
  private history: Omit<LiveSnapshot, 'global'>[] = [];
  private lastHistoryAt = 0;

  constructor(
    readonly data: RegionData,
    private engine: LiveEngine,
    private now: () => number,
    opts: EngineOptions,
  ) {
    this.id = data.region.id;
    this.graph = buildGraph(data.places, data.corridors, data.hazards);
    const started = now();
    const mode = opts.dataMode ?? 'sim';
    const model = new WeatherModel(started, data.region.center, this.id);
    const stations = data.places.filter((p) => p.kind === 'airport' && /^[A-Z]{4}$/.test(p.id)).map((p) => p.id);
    this.weather = mode === 'sim' ? new SimWeather(model) : new LiveWeather(this.id, data.region.bounds, stations, mode === 'hybrid' ? model : undefined);
    this.staticAirspace = [...data.airspaces];
    // Demo stadium TFR only when real FAA TFRs are not in use.
    if (this.id === 'bay-area' && mode === 'sim') this.staticAirspace.push(bayArea.stadiumTfr(started - 60_000, started + 3 * 3600_000));
    const realOff = Object.fromEntries(REAL_CLASSES.map((v) => [v, 0]));
    const targets = mode === 'sim' ? opts.simTargets : mode === 'hybrid' ? { ...realOff, ...opts.simTargets } : { ...realOff, evtol: 0, drone: 0, 'flying-car': 0 };
    this.simulator = new Simulator({ data, context: () => this.routingContext(), intents: this.intents, targets, random: opts.random, now });
    if (mode !== 'sim') {
      this.simulator.label = mode === 'hybrid' ? 'Simulated air taxis, drones & flying cars (not yet in service)' : 'Navigation (your flights)';
      const [w, s, e, n] = data.region.bounds;
      const radiusNm = (Math.hypot((e - w) * Math.cos((data.region.center.lat * Math.PI) / 180), n - s) / 2) * 60 + 10;
      this.adsb = opts.adsbFactory ? opts.adsbFactory(data) : new ReadsbSource(data.region.center, radiusNm, {
        base: process.env.ADSB_API_BASE, apiKey: process.env.ADSB_API_KEY, label: process.env.ADSB_LABEL,
      });
    }
    this.mode = mode;
    this.sources = [this.simulator, ...(this.adsb ? [this.adsb] : []), ...(opts.extraSources?.[this.id] ?? [])];
  }

  get jurisdiction() {
    return JURISDICTIONS[this.data.region.jurisdiction];
  }

  airspaces(t = this.now()): Airspace[] {
    return [...this.staticAirspace, ...this.weather.cells(t), ...this.engine.launchAreasNear(this.data.region.bounds), ...this.engine.tfrsIn(this.data.region.bounds)];
  }

  routingContext(): RoutingContext {
    const now = this.now();
    return {
      graph: this.graph,
      airspaces: this.airspaces(now),
      congestion: this.congestion,
      wind: this.weather.wind(now),
      now,
      intents: this.intents,
      resolvePlace: (id) => this.engine.catalog.get(id),
      region: this.id,
    };
  }

  start() {
    for (const s of this.sources) s.start();
    this.weather.start();
  }

  stop() {
    for (const s of this.sources) s.stop();
    this.weather.stop();
  }

  /** Hybrid mode: if real ADS-B is down for 2 minutes, the simulator backfills those classes (clearly labelled). */
  private backfill(now: number) {
    if (this.mode !== 'hybrid' || !this.adsb) return;
    const down = this.adsb.status() === 'offline';
    if (down && !this.adsbDownSince) this.adsbDownSince = now;
    if (!down) this.adsbDownSince = 0;
    const want = this.adsbDownSince && now - this.adsbDownSince > ADSB_BACKFILL_MS;
    this.simulator.setTargets(Object.fromEntries(REAL_CLASSES.map((v) => [v, want ? this.simulator.defaultTargets[v] : 0])));
  }

  tick(): Omit<LiveSnapshot, 'global'> {
    const now = this.now();
    this.backfill(now);
    this.simulator.tick();
    this.intents.prune(now);
    const tracks: Track[] = [];
    const seen = new Set<string>();
    for (const s of this.sources) {
      for (const t of s.tracks()) {
        if (now - t.updatedAt > STALE_DROP_MS || seen.has(t.id)) continue;
        seen.add(t.id);
        tracks.push(t);
      }
    }
    this.congestion = computeCongestion(tracks, this.data.corridors);

    // Conformance monitoring: compare each flight with its filed route.
    const conformance: ConformanceAlert[] = [];
    for (const t of tracks) {
      const f = this.simulator.flights.get(t.id);
      if (!f?.route || t.onRoad || t.altFt < 300) continue;
      const c = checkConformance(t, f.route);
      if (!c.conforming) {
        conformance.push({ id: t.id, callsign: t.callsign, lateralNm: +c.lateralNm.toFixed(2), verticalFt: Math.round(c.verticalFt), lat: t.lat, lon: t.lon });
      }
    }

    const occupancy = this.simulator.padOccupancy();
    const vertiports: LiveSnapshot['vertiports'] = {};
    for (const p of this.data.places) {
      if (!p.pads) continue;
      const inUse = occupancy.get(p.id) ?? 0;
      vertiports[p.id] = {
        pads: p.pads,
        padsInUse: Math.min(p.pads, inUse),
        queue: Math.max(0, inUse - p.pads) + this.simulator.arrivalsBetween(p.id, now, now + 120_000),
      };
    }
    this.last = {
      type: 'snapshot',
      t: now,
      region: this.id,
      tracks,
      congestion: this.congestion,
      vertiports,
      alerts: detectConflicts(tracks, { lookaheadSec: 60 }),
      conformance,
      weather: { wind: this.weather.wind(now), cells: this.weather.cells(now) },
      sources: [
        ...this.sources.map((s) => ({
          id: s.id,
          label: s.label,
          status: s.status(),
          detail: s.detail?.(),
          tracks: tracks.filter((t) => (s.id === 'sim' ? t.source === 'sim' : t.source !== 'sim')).length,
        })),
        { id: 'weather', label: this.weather.label, status: this.weather.status(), tracks: 0 },
      ],
    };
    if (now - this.lastHistoryAt >= HISTORY_EVERY_MS) {
      this.history.push(this.last);
      this.lastHistoryAt = now;
      while (this.history.length && now - this.history[0].t > HISTORY_SPAN_MS) this.history.shift();
    }
    return this.last;
  }

  snapshot() {
    return this.last ?? this.tick();
  }

  /** Replay (gap M10): the stored snapshot closest to time t. */
  replay(t: number) {
    if (!this.history.length) return undefined;
    return this.history.reduce((best, s) => (Math.abs(s.t - t) < Math.abs(best.t - t) ? s : best));
  }

  historyRange(): [number, number] | null {
    return this.history.length ? [this.history[0].t, this.history[this.history.length - 1].t] : null;
  }

  /** Arrivals / departures board (gap M11). */
  board(placeId: string): { arrivals: BoardEntry[]; departures: BoardEntry[] } {
    const now = this.now();
    const arrivals: BoardEntry[] = [];
    const departures: BoardEntry[] = [];
    const place = (id: string) => this.graph.places.get(id)?.code ?? id;
    for (const f of this.simulator.flights.values()) {
      if (!f.segments.length) continue;
      const takeoff = f.startedAt + f.padSec * 1000;
      const arrive = this.simulator.arrivalTime(f);
      const matches = (id: string) => id === placeId || id === this.graph.places.get(placeId)?.code;
      if (matches(f.destination) && arrive > now - 120_000) {
        arrivals.push({ id: f.id, callsign: f.callsign, vehicle: f.vehicle, place: place(f.origin), time: arrive, status: arrive < now ? 'Landed' : 'En route' });
      }
      if (matches(f.origin) && takeoff > now - 180_000) {
        departures.push({ id: f.id, callsign: f.callsign, vehicle: f.vehicle, place: place(f.destination), time: takeoff, status: takeoff > now ? 'Boarding' : 'Departed' });
      }
    }
    const sort = (xs: BoardEntry[]) => xs.sort((a, b) => a.time - b.time).slice(0, 8);
    return { arrivals: sort(arrivals), departures: sort(departures) };
  }
}

/**
 * The live engine: one runtime per region plus world-level layers (rockets, launch hazard
 * areas, region summaries). Production: regional stream processors over Kafka, deployed in
 * multiple cloud regions for data residency.
 */
export class LiveEngine {
  readonly regions = new Map<string, RegionRuntime>();
  readonly launches: LaunchScheduler;
  readonly tfr?: TfrFeed;
  readonly mode: DataMode;
  readonly catalog = new Catalog();
  readonly terrain: Terrain | null;
  private now: () => number;
  private globalLayer?: GlobalLayer;

  constructor(opts: EngineOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.mode = opts.dataMode ?? 'sim';
    this.terrain = opts.terrain !== undefined ? opts.terrain : this.mode === 'sim' ? null : new Terrain();
    this.launches = new LaunchScheduler(this.now, opts.random, undefined, this.mode === 'sim' ? 'sim' : 'live');
    if (this.mode !== 'sim') this.tfr = new TfrFeed();
    for (const data of world.REGIONS) {
      if (opts.regions && !opts.regions.includes(data.region.id)) continue;
      this.regions.set(data.region.id, new RegionRuntime(data, this, this.now, opts));
    }
  }

  region(id: string): RegionRuntime | undefined {
    return this.regions.get(id);
  }

  /** Default region (kept for single-region callers). */
  get bay(): RegionRuntime {
    return this.regions.get('bay-area') ?? [...this.regions.values()][0];
  }

  regionOf(placeId: string): RegionRuntime | undefined {
    const p = world.PLACE_BY_ID.get(placeId);
    return p?.region ? this.regions.get(p.region) : undefined;
  }

  regionAt(p: { lat: number; lon: number }): RegionRuntime | undefined {
    const r = world.regionAt(p);
    return r ? this.regions.get(r.region.id) : undefined;
  }

  launchAreasNear([w, s, e, n]: [number, number, number, number]): Airspace[] {
    return this.launches.areas().filter((a) => a.polygon.some(([lon, lat]) => lon >= w - 2 && lon <= e + 2 && lat >= s - 2 && lat <= n + 2));
  }

  /** FAA TFRs touching a bounding box. */
  tfrsIn([w, s, e, n]: [number, number, number, number]): Airspace[] {
    return (this.tfr?.areas() ?? []).filter((a) => a.polygon.some(([lon, lat]) => lon >= w && lon <= e && lat >= s && lat <= n));
  }

  /** All airspace on Earth we know about — for worldwide fixed-wing planning. */
  allAirspace(): Airspace[] {
    return [
      ...[...this.regions.values()].flatMap((r) => [...r.staticAirspace, ...r.weather.cells(this.now())]),
      ...this.launches.areas(),
      ...(this.tfr?.areas() ?? []),
    ];
  }

  allPlaces(): Place[] {
    return this.catalog.all();
  }

  start() {
    this.launches.start();
    this.tfr?.start();
    for (const r of this.regions.values()) r.start();
    this.tick();
  }

  stop() {
    for (const r of this.regions.values()) r.stop();
    this.launches.stop();
    this.tfr?.stop();
  }

  tick() {
    this.launches.tick();
    const summaries = [];
    for (const r of this.regions.values()) {
      const s = r.tick();
      summaries.push({ id: r.id, name: r.data.region.name, country: r.data.region.country, center: r.data.region.center, aircraft: s.tracks.length, alerts: s.alerts.length });
    }
    this.globalLayer = { rockets: this.launches.rockets(), launchAreas: this.launches.areas(), regions: summaries };
  }

  global(): GlobalLayer {
    if (!this.globalLayer) this.tick();
    return this.globalLayer!;
  }

  /** Snapshot for one region (or the world view when region is null). */
  snapshot(regionId: string | null = 'bay-area'): LiveSnapshot {
    const global = this.global();
    const r = regionId ? this.regions.get(regionId) : undefined;
    if (!r) {
      return {
        type: 'snapshot', t: this.now(), region: null, tracks: [], congestion: {}, vertiports: {}, alerts: [], conformance: [],
        weather: { wind: { fromDeg: 0, speedKt: 0 }, cells: [] }, sources: [{ id: 'launch', label: this.launches.label, status: this.launches.status(), tracks: global.rockets.length }], global,
      };
    }
    return { ...r.snapshot(), global };
  }

  /** Every live track worldwide (for global search). */
  allTracks(): Track[] {
    return [...[...this.regions.values()].flatMap((r) => r.snapshot().tracks), ...this.global().rockets];
  }

  track(id: string): { track: Track; region?: RegionRuntime } | undefined {
    for (const r of this.regions.values()) {
      const t = r.snapshot().tracks.find((x) => x.id === id);
      if (t) return { track: t, region: r };
    }
    const rocket = this.global().rockets.find((x) => x.id === id);
    return rocket ? { track: rocket } : undefined;
  }
}
