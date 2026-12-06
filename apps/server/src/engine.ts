import {
  bayArea,
  buildGraph,
  computeCongestion,
  detectConflicts,
  type Airspace,
  type LiveSnapshot,
  type RoutingContext,
  type Track,
} from '@air-maps/core';
import { Simulator } from './simulator.ts';
import { SlotBook } from './slots.ts';
import type { TrafficSource } from './sources/types.ts';
import { WeatherModel } from './weather.ts';

const STALE_DROP_MS = 60_000;

export interface EngineOptions {
  now?: () => number;
  random?: () => number;
  simTargets?: ConstructorParameters<typeof Simulator>[0]['targets'];
  extraSources?: TrafficSource[];
}

/**
 * The live engine: fuses all sources, computes congestion, alerts and pad occupancy,
 * and produces snapshots for clients (production: stream processors over Kafka).
 */
export class LiveEngine {
  readonly graph = buildGraph(bayArea.PLACES, bayArea.CORRIDORS);
  readonly weather: WeatherModel;
  readonly slots = new SlotBook();
  readonly simulator: Simulator;
  readonly sources: TrafficSource[];
  readonly staticAirspace: Airspace[];
  private now: () => number;
  private last?: LiveSnapshot;
  private congestion: Record<string, number> = {};

  constructor(opts: EngineOptions = {}) {
    this.now = opts.now ?? Date.now;
    const started = this.now();
    this.weather = new WeatherModel(started);
    // A stadium TFR active for the next 3 hours — demonstrates time-bounded restrictions.
    this.staticAirspace = [...bayArea.AIRSPACES, bayArea.stadiumTfr(started - 60_000, started + 3 * 3600_000)];
    this.simulator = new Simulator({
      context: () => this.routingContext(),
      targets: opts.simTargets,
      random: opts.random,
      now: this.now,
    });
    this.sources = [this.simulator, ...(opts.extraSources ?? [])];
  }

  airspaces(t = this.now()): Airspace[] {
    return [...this.staticAirspace, ...this.weather.cells(t)];
  }

  routingContext(): RoutingContext {
    const now = this.now();
    return {
      graph: this.graph,
      airspaces: this.airspaces(now),
      congestion: this.congestion,
      wind: this.weather.wind(now),
      now,
    };
  }

  start() {
    for (const s of this.sources) s.start();
    this.tick();
  }

  stop() {
    for (const s of this.sources) s.stop();
  }

  tick(): LiveSnapshot {
    this.simulator.tick();
    const now = this.now();
    const tracks: Track[] = [];
    const seen = new Set<string>();
    for (const s of this.sources) {
      for (const t of s.tracks()) {
        if (now - t.updatedAt > STALE_DROP_MS || seen.has(t.id)) continue;
        seen.add(t.id);
        tracks.push(t);
      }
    }
    this.congestion = computeCongestion(tracks, bayArea.CORRIDORS);
    const occupancy = this.simulator.padOccupancy();
    const vertiports: LiveSnapshot['vertiports'] = {};
    for (const p of bayArea.PLACES) {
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
      tracks,
      congestion: this.congestion,
      vertiports,
      alerts: detectConflicts(tracks, { lookaheadSec: 60 }),
      weather: { wind: this.weather.wind(now), cells: this.weather.cells(now) },
      sources: this.sources.map((s) => ({
        id: s.id,
        label: s.label,
        status: s.status(),
        tracks: tracks.filter((t) => (s.id === 'sim' ? t.source === 'sim' : t.source !== 'sim')).length,
      })),
    };
    return this.last;
  }

  snapshot(): LiveSnapshot {
    return this.last ?? this.tick();
  }

  track(id: string): Track | undefined {
    return this.snapshot().tracks.find((t) => t.id === id);
  }
}
