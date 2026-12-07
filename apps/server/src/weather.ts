import { circlePolygon, destination, type Airspace, type LatLon, type Wind } from '@air-maps/core';

/**
 * Simulated weather (gap A5) per region: a slowly veering prevailing wind and a storm cell
 * drifting across the area. Production: METAR/TAF, winds aloft, radar nowcasts.
 */
export class WeatherModel {
  private seed: number;
  constructor(
    private startedAt = Date.now(),
    private center: LatLon = { lat: 37.66, lon: -122.2 },
    private id = 'bay-area',
  ) {
    this.seed = [...id].reduce((s, c) => s + c.charCodeAt(0), 0);
  }

  wind(t = Date.now()): Wind {
    const m = (t - this.startedAt) / 60_000;
    return {
      fromDeg: Math.round((285 + this.seed * 37 + 20 * Math.sin(m / 9)) % 360),
      speedKt: Math.round(14 + 6 * Math.sin(m / 5 + 1)),
    };
  }

  /** Storm cell crossing the region every 40 minutes. */
  cells(t = Date.now()): Airspace[] {
    const periodMs = 40 * 60_000;
    const phase = ((t - this.startedAt) % periodMs) / periodMs;
    const start = destination(this.center, 250, 22);
    const c = destination(start, 70, 4 + phase * 34);
    return [
      {
        id: `WX-${this.id}`,
        name: 'Convective cell (thunderstorm)',
        type: 'weather',
        floorFt: 0,
        ceilingFt: 18000,
        polygon: circlePolygon(c, 2.6, 36),
        authority: 'Weather (simulated)',
        notes: 'Moving ENE ≈ 50 kt. Avoid by 5 nm in production.',
        source: 'Simulated weather model',
        validUntil: t + 10 * 60_000,
      },
    ];
  }
}
