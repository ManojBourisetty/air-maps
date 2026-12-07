import type { Track } from '@air-maps/core';
import { classify } from '../live/adsb.ts';
import { fetchJson, PolledFeed } from '../live/http.ts';
import type { TrafficSource } from './types.ts';

/** OpenSky emitter categories (state vector index 17) → DO-260B style codes used by classify(). */
const CATEGORY: Record<number, string> = { 2: 'A1', 3: 'A2', 4: 'A3', 5: 'A4', 6: 'A5', 7: 'A6', 8: 'A7', 9: 'B1', 10: 'B2', 12: 'B4', 14: 'B6', 15: 'B7' };
const TOKEN_URL = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';

/**
 * OpenSky Network REST adapter (real ADS-B). Authenticated with OAuth2 client credentials
 * (OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET) for higher quotas; anonymous otherwise.
 * Licence: free for research/non-commercial use — commercial deployments need a licensed feed.
 */
export class OpenSkySource extends PolledFeed implements TrafficSource {
  id = 'opensky';
  label = 'ADS-B (OpenSky Network)';
  private latest: Track[] = [];
  private token?: { value: string; expires: number };

  constructor(
    private bbox: [number, number, number, number],
    intervalMs = Number(process.env.OPENSKY_INTERVAL_MS ?? 15_000),
    private creds = { id: process.env.OPENSKY_CLIENT_ID, secret: process.env.OPENSKY_CLIENT_SECRET },
  ) {
    super(intervalMs);
  }

  tracks() {
    return this.latest;
  }

  status() {
    return super.status(90_000);
  }

  private async auth(): Promise<Record<string, string>> {
    if (!this.creds.id || !this.creds.secret) return {};
    if (!this.token || this.token.expires < Date.now() + 30_000) {
      const t = await fetchJson<{ access_token: string; expires_in: number }>(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.creds.id, client_secret: this.creds.secret }),
      });
      this.token = { value: t.access_token, expires: Date.now() + t.expires_in * 1000 };
    }
    return { authorization: `Bearer ${this.token.value}` };
  }

  async poll() {
    const [w, s, e, n] = this.bbox;
    const url = `https://opensky-network.org/api/states/all?extended=1&lamin=${s}&lomin=${w}&lamax=${n}&lomax=${e}`;
    const body = await fetchJson<{ states?: unknown[][] }>(url, { headers: await this.auth(), timeoutMs: 12_000, retries: 1 });
    this.latest = (body.states ?? []).flatMap((st) => parseState(st));
  }
}

/** OpenSky state vector → Track. Index meanings per OpenSky API docs. */
export function parseState(s: unknown[]): Track[] {
  const [icao24, callsign, , timePosition, lastContact, lon, lat, baroAltM, onGround, velocityMs, trueTrack, vertRateMs, , geoAltM, squawk, , , category] = s as [
    string, string | null, string, number | null, number, number | null, number | null, number | null, boolean,
    number | null, number | null, number | null, unknown, number | null, string | null, boolean, number, number | undefined,
  ];
  if (lat == null || lon == null || onGround) return [];
  const altFt = Math.round((geoAltM ?? baroAltM ?? 0) / 0.3048);
  const gs = Math.round((velocityMs ?? 0) * 1.94384);
  return [
    {
      id: `adsb-${icao24}`,
      callsign: (callsign ?? icao24).trim() || icao24,
      vehicle: classify(category != null ? CATEGORY[category] : undefined, undefined, altFt, gs),
      lat,
      lon,
      altFt,
      headingDeg: trueTrack ?? 0,
      groundSpeedKt: gs,
      verticalRateFpm: Math.round((vertRateMs ?? 0) * 196.85),
      source: 'adsb',
      trust: 'cooperative',
      updatedAt: (timePosition ?? lastContact) * 1000,
      emergency: ['7500', '7600', '7700'].includes(squawk ?? '') ? `squawk ${squawk}` : undefined,
    },
  ];
}
