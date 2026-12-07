import { launchHazardArea, rocketStateAt, world, type Airspace, type Place, type Track } from '@air-maps/core';
import { fetchJson, PolledFeed } from './live/http.ts';

export interface Launch {
  id: string;
  site: Place;
  liftoff: number;
  windowEnd: number;
  mission: string;
  vehicle: string;
  provider?: string;
  status: string;
  callsign: string;
  area: Airspace;
  source: 'live' | 'sim';
}

const MISSIONS = ['Comms satellite', 'Earth observation', 'Crew resupply', 'Navigation satellite', 'Science probe', 'Rideshare'];
const HAZARD_BEFORE_MS = 8 * 60_000;
const HAZARD_AFTER_MS = 12 * 60_000;
const nm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 60;

/** Launch Library 2 (The Space Devs) launch record, subset. */
export interface LL2Launch {
  id: string;
  name: string;
  net: string;
  window_end?: string;
  status?: { abbrev?: string; name?: string };
  launch_service_provider?: { name?: string };
  rocket?: { configuration?: { name?: string } };
  mission?: { name?: string; orbit?: { abbrev?: string } } | null;
  pad: { name: string; latitude: string | number; longitude: string | number; location?: { name?: string } };
}

/** Typical flight azimuth: the nearest known spaceport's, else by orbit (polar/SSO south-ish, else east). */
function azimuthFor(lat: number, lon: number, orbit?: string): number {
  const near = world.SPACEPORTS.find((s) => nm(s, { lat, lon }) < 60);
  const polar = orbit === 'SSO' || orbit === 'PO';
  if (near?.launchAzimuthDeg != null && !polar) return near.launchAzimuthDeg;
  if (polar) return lat >= 0 ? 180 : 0;
  return near?.launchAzimuthDeg ?? 90;
}

export function parseLL2(l: LL2Launch): Omit<Launch, 'area' | 'callsign'> | undefined {
  const lat = Number(l.pad.latitude);
  const lon = Number(l.pad.longitude);
  const liftoff = Date.parse(l.net);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(liftoff)) return undefined;
  const orbit = l.mission?.orbit?.abbrev;
  const site: Place = {
    id: `pad-${l.id.slice(0, 8)}`, name: l.pad.name, kind: 'spaceport', lat, lon, elevationFt: 0, noiseSensitivity: 0,
    launchAzimuthDeg: azimuthFor(lat, lon, orbit), city: l.pad.location?.name, status: 'existing', source: 'Launch Library 2 (The Space Devs)',
  };
  return {
    id: l.id, site, liftoff, windowEnd: l.window_end ? Math.max(liftoff, Date.parse(l.window_end)) : liftoff,
    mission: l.mission?.name ?? l.name, vehicle: l.rocket?.configuration?.name ?? l.name.split('|')[0].trim(),
    provider: l.launch_service_provider?.name, status: l.status?.abbrev ?? 'TBD', source: 'live',
  };
}

/**
 * Worldwide launches (gap M9).
 *   live: real schedule from Launch Library 2, hazard areas around each launch window, and a modelled
 *         ascent track while a launch is in progress (trajectories are not published in real time).
 *   sim:  a simulated launch every few minutes (demo/tests).
 */
export class LaunchScheduler {
  private launches: Launch[] = [];
  private seq = 0;
  private feed?: PolledFeed;
  constructor(
    private now: () => number = Date.now,
    private rand: () => number = Math.random,
    private everyMs = 6 * 60_000,
    readonly mode: 'live' | 'sim' = 'sim',
  ) {}

  get label() {
    return this.mode === 'live' ? 'Launch Library 2 (The Space Devs)' : 'Launch schedule (simulated)';
  }

  status(): 'ok' | 'degraded' | 'offline' {
    return this.feed ? this.feed.status(90 * 60_000) : 'ok';
  }

  start() {
    if (this.mode === 'live') {
      const self = this;
      this.feed = new (class extends PolledFeed {
        async poll() {
          // Anonymous LL2 allows 15 requests/hour; one call per 20 minutes.
          const body = await fetchJson<{ results: LL2Launch[] }>('https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=40&hide_recent_previous=false', { timeoutMs: 20_000 });
          self.setSchedule(body.results);
        }
      })(20 * 60_000);
      this.feed.start();
      return;
    }
    const t = this.now();
    this.schedule(t - 90_000); // one already climbing
    this.schedule(t + 4 * 60_000); // one upcoming (hazard area already active)
  }

  stop() {
    this.feed?.stop();
  }

  setSchedule(records: LL2Launch[]) {
    this.launches = records.flatMap((r, i) => {
      const l = parseLL2(r);
      if (!l) return [];
      return [{ ...l, callsign: `LAUNCH${i + 1}`, area: launchHazardArea(l.site, l.liftoff - HAZARD_BEFORE_MS, l.windowEnd + HAZARD_AFTER_MS, `${l.vehicle} · ${l.mission}`) }];
    }).map((l) => ({ ...l, area: { ...l.area, source: 'Launch Library 2 schedule; hazard area approximated from pad & azimuth' } }));
  }

  private schedule(liftoff: number) {
    const site = world.SPACEPORTS[Math.floor(this.rand() * world.SPACEPORTS.length)];
    const mission = MISSIONS[Math.floor(this.rand() * MISSIONS.length)];
    this.seq++;
    this.launches.push({
      id: `sim-${this.seq}`, site, liftoff, windowEnd: liftoff, mission, vehicle: 'Launch vehicle', status: 'Go', source: 'sim',
      callsign: `LV${100 + this.seq}`,
      area: launchHazardArea(site, liftoff - HAZARD_BEFORE_MS, liftoff + HAZARD_AFTER_MS, mission),
    });
  }

  tick() {
    if (this.mode === 'live') return;
    const t = this.now();
    this.launches = this.launches.filter((l) => t < l.liftoff + HAZARD_AFTER_MS);
    const latest = Math.max(...this.launches.map((l) => l.liftoff), 0);
    if (t + 4 * 60_000 - latest >= this.everyMs) this.schedule(t + 4 * 60_000);
  }

  rockets(): Track[] {
    const t = this.now();
    return this.launches
      .flatMap((l) => rocketStateAt(l.site, l.liftoff, t, l.callsign) ?? [])
      .map((r) => ({ ...r, destination: 'Orbit', trust: this.mode === 'live' ? ('unverified' as const) : r.trust }));
  }

  /** Hazard areas active now or within the next 30 minutes. */
  areas(): Airspace[] {
    const t = this.now();
    return this.launches.map((l) => l.area).filter((a) => (a.activeFrom ?? 0) - t < 30 * 60_000 && (a.activeTo ?? Infinity) > t);
  }

  /** Upcoming launches for the launch list (next 14 days). */
  upcoming(limit = 12) {
    const t = this.now();
    return this.launches
      .filter((l) => l.windowEnd + HAZARD_AFTER_MS > t && l.liftoff - t < 14 * 86_400_000)
      .sort((a, b) => a.liftoff - b.liftoff)
      .slice(0, limit)
      .map(({ id, site, liftoff, mission, vehicle, provider, status, source }) => ({ id, pad: site.name, location: site.city, lat: site.lat, lon: site.lon, azimuthDeg: site.launchAzimuthDeg, liftoff, mission, vehicle, provider, status, source }));
  }
}
