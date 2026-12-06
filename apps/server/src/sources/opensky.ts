import type { Track } from '@air-maps/core';
import type { TrafficSource } from './types.ts';

/**
 * OpenSky Network REST adapter (real ADS-B). Opt-in with OPENSKY_ENABLED=1.
 * NOTE: OpenSky data is free for research/non-commercial use only — a commercial launch
 * needs a licensed aggregator (see docs/GAP_ANALYSIS.md, B4).
 */
export class OpenSkySource implements TrafficSource {
  id = 'opensky';
  label = 'ADS-B (OpenSky)';
  private timer?: NodeJS.Timeout;
  private latest: Track[] = [];
  private lastOk = 0;
  private failed = false;

  constructor(
    private bbox: [number, number, number, number],
    private intervalMs = 10_000,
  ) {}

  start() {
    const poll = () => this.poll().catch(() => (this.failed = true));
    poll();
    this.timer = setInterval(poll, this.intervalMs);
  }

  stop() {
    clearInterval(this.timer);
  }

  tracks() {
    return this.latest;
  }

  status() {
    if (this.failed && Date.now() - this.lastOk > 60_000) return 'offline' as const;
    return this.failed ? ('degraded' as const) : ('ok' as const);
  }

  private async poll() {
    const [w, s, e, n] = this.bbox;
    const url = `https://opensky-network.org/api/states/all?lamin=${s}&lomin=${w}&lamax=${n}&lomax=${e}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`OpenSky ${res.status}`);
    const body = (await res.json()) as { states?: unknown[][] };
    this.latest = (body.states ?? []).flatMap((s) => parseState(s));
    this.lastOk = Date.now();
    this.failed = false;
  }
}

/** OpenSky state vector → Track. Index meanings per OpenSky API docs. */
export function parseState(s: unknown[]): Track[] {
  const [icao24, callsign, , timePosition, lastContact, lon, lat, baroAltM, onGround, velocityMs, trueTrack, vertRateMs, , geoAltM] = s as [
    string, string | null, string, number | null, number, number | null, number | null, number | null, boolean,
    number | null, number | null, number | null, unknown, number | null,
  ];
  if (lat == null || lon == null || onGround) return [];
  const altM = geoAltM ?? baroAltM ?? 0;
  return [
    {
      id: `adsb-${icao24}`,
      callsign: (callsign ?? icao24).trim() || icao24,
      vehicle: altM > 2000 || (velocityMs ?? 0) > 110 ? 'airliner' : 'helicopter',
      lat,
      lon,
      altFt: Math.round(altM / 0.3048),
      headingDeg: trueTrack ?? 0,
      groundSpeedKt: Math.round((velocityMs ?? 0) * 1.94384),
      verticalRateFpm: Math.round((vertRateMs ?? 0) * 196.85),
      source: 'adsb',
      trust: 'cooperative',
      updatedAt: (timePosition ?? lastContact) * 1000,
    },
  ];
}
