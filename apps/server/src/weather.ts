import { circlePolygon, destination, type Airspace, type Wind } from '@air-maps/core';

/**
 * Simulated weather (gap A5): a slowly veering prevailing westerly and a storm cell that
 * drifts across the bay. Production: METAR/TAF, winds aloft, radar nowcasts.
 */
export class WeatherModel {
  constructor(private startedAt = Date.now()) {}

  wind(t = Date.now()): Wind {
    const m = (t - this.startedAt) / 60_000;
    return {
      fromDeg: Math.round(285 + 20 * Math.sin(m / 9)),
      speedKt: Math.round(14 + 6 * Math.sin(m / 5 + 1)),
    };
  }

  /** Storm cell crossing from the Pacific to the East Bay every 40 minutes. */
  cells(t = Date.now()): Airspace[] {
    const periodMs = 40 * 60_000;
    const phase = ((t - this.startedAt) % periodMs) / periodMs;
    const start = { lat: 37.55, lon: -122.62 };
    const center = destination(start, 70, 4 + phase * 34);
    return [
      {
        id: 'WX-1',
        name: 'Convective cell (thunderstorm)',
        type: 'weather',
        floorFt: 0,
        ceilingFt: 18000,
        polygon: circlePolygon(center, 2.6, 36),
        authority: 'Weather (simulated)',
        notes: 'Moving ENE ≈ 50 kt. Avoid by 5 nm in production.',
      },
    ];
  }
}
