import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { world, type Place } from '@air-maps/core';

interface AirportFile { source: string; generatedAt: string; rows: [string, string, string, number, number, number, string, string, 0 | 1, number | null][] }

const file = resolve(dirname(fileURLToPath(import.meta.url)), '../data/airports.json');

/**
 * Place catalogue: the 12 city regions (vertiports, heliports, airports), spaceports, and every
 * large/medium airport in the world from OurAirports — so planes and jets can route anywhere.
 */
export class Catalog {
  readonly airports: Place[];
  readonly source: string;
  private byId = new Map<string, Place>();

  constructor(path = process.env.AIRPORTS_FILE ?? file) {
    let data: AirportFile = { source: 'none', generatedAt: '', rows: [] };
    try {
      data = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      console.warn('[catalog] apps/server/data/airports.json missing — run `npm run data`');
    }
    this.source = data.source;
    for (const p of world.ALL_PLACES) this.byId.set(p.id, p);
    this.airports = data.rows
      .filter(([icao]) => !this.byId.has(icao))
      .map(([icao, iata, name, lat, lon, elevationFt, country, city, large, rwy]): Place => ({
        id: icao, code: iata || icao, name, kind: 'airport', lat, lon, elevationFt, country, city,
        noiseSensitivity: 0.2, pads: large ? 6 : 3,
        // Landing on runway heading H means arriving FROM the opposite direction.
        finalFromDeg: rwy == null ? undefined : (rwy + 180) % 360,
        status: 'existing', source: 'OurAirports (public domain)',
      }));
    for (const p of this.airports) this.byId.set(p.id, p);
  }

  get(id: string): Place | undefined {
    return this.byId.get(id) ?? this.byId.get(id.toUpperCase());
  }

  has(id: string) {
    return !!this.get(id);
  }

  /** Everything searchable: region places + spaceports + world airports. */
  all(): Place[] {
    return [...this.byId.values()];
  }
}
