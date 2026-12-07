import { circlePolygon, type Airspace, type LatLon, type Wind } from '@air-maps/core';
import { WeatherModel } from '../weather.ts';
import { fetchJson, hostCoolingDown, PolledFeed } from './http.ts';

/** aviationweather.gov METAR JSON record (subset). */
export interface MetarRecord {
  icaoId: string;
  obsTime: number;
  temp?: number;
  dewp?: number;
  wdir?: number | string;
  wspd?: number;
  wgst?: number;
  visib?: number | string;
  altim?: number;
  rawOb: string;
  fltCat?: string;
  name?: string;
  lat: number;
  lon: number;
  clouds?: { cover: string; base?: number }[];
}

export interface Observation {
  station: string;
  name?: string;
  observedAt: number;
  wind: Wind & { gustKt?: number; variable?: boolean };
  tempC?: number;
  visibility?: string;
  flightCategory?: string;
  ceilingFt?: number;
  raw: string;
}

export function parseMetar(m: MetarRecord): Observation {
  const variable = typeof m.wdir === 'string';
  const ceiling = m.clouds?.filter((c) => (c.cover === 'BKN' || c.cover === 'OVC') && c.base != null).map((c) => c.base!)[0];
  return {
    station: m.icaoId,
    name: m.name,
    observedAt: m.obsTime * 1000,
    wind: { fromDeg: variable ? 0 : Number(m.wdir ?? 0), speedKt: m.wspd ?? 0, gustKt: m.wgst, variable },
    tempC: m.temp,
    visibility: m.visib == null ? undefined : String(m.visib),
    flightCategory: m.fltCat,
    ceilingFt: ceiling,
    raw: m.rawOb,
  };
}

/** WMO weather codes: 95–99 thunderstorm, 65/82 heavy rain, 75/86 heavy snow. */
const SEVERE = new Set([65, 67, 75, 82, 86, 95, 96, 99]);

export interface WeatherProvider {
  label: string;
  live: boolean;
  wind(t?: number): Wind;
  cells(t?: number): Airspace[];
  observations(): Observation[];
  status(): 'ok' | 'degraded' | 'offline';
  start(): void;
  stop(): void;
}

/**
 * Real weather for one region:
 *   METARs (surface wind, visibility, ceiling, flight category) — NOAA aviationweather.gov, public domain
 *   precipitation / thunderstorm cells on a 4×4 grid — Open-Meteo (CC BY 4.0)
 * Falls back to the simulated model (labelled as such) until/unless live data arrives, when allowed.
 */
export class LiveWeather implements WeatherProvider {
  private metars: Observation[] = [];
  private grid: Airspace[] = [];
  private metarFeed: PolledFeed;
  private gridFeed: PolledFeed;
  live = true;

  constructor(
    private regionId: string,
    private bounds: [number, number, number, number],
    private stations: string[],
    private fallback?: WeatherModel,
  ) {
    const self = this;
    this.metarFeed = new (class extends PolledFeed {
      async poll() {
        if (!self.stations.length) return;
        const recs = await fetchJson<MetarRecord[]>(`https://aviationweather.gov/api/data/metar?ids=${self.stations.join(',')}&format=json`, { timeoutMs: 15_000 });
        self.metars = recs.map(parseMetar).sort((a, b) => self.stations.indexOf(a.station) - self.stations.indexOf(b.station));
      }
    })(5 * 60_000);
    this.gridFeed = new (class extends PolledFeed {
      async poll() {
        const url = gridUrl(self.bounds);
        if (hostCoolingDown(url)) throw new Error('Open-Meteo rate limited');
        const body = await fetchJson<OpenMeteoPoint | OpenMeteoPoint[]>(url, { timeoutMs: 15_000, retries: 1 });
        self.grid = gridCells(self.regionId, self.bounds, Array.isArray(body) ? body : [body]);
      }
    })(15 * 60_000);
  }

  get label() {
    if (this.metars.length) return `METAR (NOAA)${this.gridFeed.lastOk ? ' + Open-Meteo' : ''}`;
    return this.fallback ? 'Weather: simulated (live feed unavailable)' : 'Weather: unavailable';
  }

  start() {
    this.metarFeed.start();
    this.gridFeed.start();
  }

  stop() {
    this.metarFeed.stop();
    this.gridFeed.stop();
  }

  status() {
    const m = this.metarFeed.status(20 * 60_000);
    return m === 'ok' && this.gridFeed.status(60 * 60_000) !== 'ok' ? 'degraded' : m;
  }

  observations() {
    return this.metars;
  }

  wind(t = Date.now()): Wind {
    const m = this.metars[0];
    if (m && t - m.observedAt < 3 * 3600_000) return { fromDeg: m.wind.fromDeg, speedKt: m.wind.speedKt };
    return this.fallback?.wind(t) ?? { fromDeg: 0, speedKt: 0 };
  }

  cells(t = Date.now()): Airspace[] {
    if (this.gridFeed.lastOk) return this.grid;
    return this.fallback?.cells(t) ?? [];
  }
}

/** The simulated model behind the same interface (sim mode / tests). */
export class SimWeather implements WeatherProvider {
  label = 'Weather: simulated';
  live = false;
  constructor(private model: WeatherModel) {}
  wind(t?: number) { return this.model.wind(t); }
  cells(t?: number) { return this.model.cells(t); }
  observations() { return []; }
  status() { return 'ok' as const; }
  start() {}
  stop() {}
}

interface OpenMeteoPoint {
  latitude: number;
  longitude: number;
  current?: { time: string; precipitation?: number; weather_code?: number; wind_speed_10m?: number; wind_direction_10m?: number };
}

function gridPoints([w, s, e, n]: [number, number, number, number]): LatLon[] {
  const pts: LatLon[] = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) pts.push({ lat: s + ((i + 0.5) * (n - s)) / 4, lon: w + ((j + 0.5) * (e - w)) / 4 });
  return pts;
}

export function gridUrl(bounds: [number, number, number, number]) {
  const pts = gridPoints(bounds);
  return `https://api.open-meteo.com/v1/forecast?latitude=${pts.map((p) => p.lat.toFixed(3)).join(',')}&longitude=${pts.map((p) => p.lon.toFixed(3)).join(',')}&current=precipitation,weather_code,wind_speed_10m,wind_direction_10m&wind_speed_unit=kn`;
}

export function gridCells(regionId: string, bounds: [number, number, number, number], points: OpenMeteoPoint[]): Airspace[] {
  const [w, s, e, n] = bounds;
  const cellNm = Math.min(((n - s) / 4) * 60, ((e - w) / 4) * 60 * Math.cos((((n + s) / 2) * Math.PI) / 180)) / 2;
  const now = Date.now();
  return points.flatMap((p, i) => {
    const code = p.current?.weather_code ?? 0;
    const precip = p.current?.precipitation ?? 0;
    if (!SEVERE.has(code) && precip < 4) return [];
    const storm = code >= 95;
    return [{
      id: `WX-${regionId}-${i}`,
      name: storm ? 'Thunderstorm' : 'Heavy precipitation',
      type: 'weather' as const,
      floorFt: 0,
      ceilingFt: storm ? 45000 : 12000,
      polygon: circlePolygon({ lat: p.latitude, lon: p.longitude }, Math.max(1.5, cellNm)),
      authority: 'Open-Meteo',
      notes: `WMO code ${code}, ${precip} mm/h. Model grid cell — check radar before flight.`,
      source: 'Open-Meteo forecast model (CC BY 4.0)',
      validUntil: now + 30 * 60_000,
    }];
  });
}
