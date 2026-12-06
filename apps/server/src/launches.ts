import { launchHazardArea, rocketStateAt, world, type Airspace, type Place, type Track } from '@air-maps/core';

interface Launch {
  site: Place;
  liftoff: number;
  mission: string;
  callsign: string;
  area: Airspace;
}

const MISSIONS = ['Comms satellite', 'Earth observation', 'Crew resupply', 'Navigation satellite', 'Science probe', 'Rideshare'];
const HAZARD_BEFORE_MS = 8 * 60_000;
const HAZARD_AFTER_MS = 12 * 60_000;

/**
 * Worldwide launch schedule (gap M9). Simulated: one launch every few minutes somewhere on
 * Earth, each closing a downrange aircraft hazard area — production: FAA Space Data
 * Integrator-style feeds and NOTAMs.
 */
export class LaunchScheduler {
  private launches: Launch[] = [];
  private seq = 0;
  constructor(private now: () => number = Date.now, private rand: () => number = Math.random, private everyMs = 6 * 60_000) {}

  start() {
    const t = this.now();
    this.schedule(t - 90_000); // one already climbing
    this.schedule(t + 4 * 60_000); // one upcoming (hazard area already active)
  }

  private schedule(liftoff: number) {
    const site = world.SPACEPORTS[Math.floor(this.rand() * world.SPACEPORTS.length)];
    const mission = MISSIONS[Math.floor(this.rand() * MISSIONS.length)];
    this.seq++;
    this.launches.push({
      site, liftoff, mission, callsign: `LV${100 + this.seq}`,
      area: launchHazardArea(site, liftoff - HAZARD_BEFORE_MS, liftoff + HAZARD_AFTER_MS, mission),
    });
  }

  tick() {
    const t = this.now();
    this.launches = this.launches.filter((l) => t < l.liftoff + HAZARD_AFTER_MS);
    const latest = Math.max(...this.launches.map((l) => l.liftoff), 0);
    if (t + 4 * 60_000 - latest >= this.everyMs) this.schedule(t + 4 * 60_000);
  }

  rockets(): Track[] {
    const t = this.now();
    return this.launches.flatMap((l) => rocketStateAt(l.site, l.liftoff, t, l.callsign) ?? []).map((r) => ({ ...r, destination: 'Orbit' }));
  }

  /** Hazard areas active now or within the next 30 minutes. */
  areas(): Airspace[] {
    const t = this.now();
    return this.launches.map((l) => l.area).filter((a) => (a.activeFrom ?? 0) - t < 30 * 60_000);
  }
}
