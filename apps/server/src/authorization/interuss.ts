import type { OperationVolume } from '@air-maps/core';
import { fetchWithRetry } from '../live/http.ts';

/**
 * ASTM F3548-21 (UTM USS interoperability) strategic-coordination client, compatible with the
 * open-source InterUSS DSS (https://github.com/interuss/dss). Air Maps acts as a USS:
 *   1. query the DSS for operational intents intersecting our 4-D volumes
 *   2. if none conflict, create our operational intent reference (state Accepted)
 *   3. serve intent details to other USSs at {USS_BASE_URL}/uss/v1/operational_intents/{id}
 * Production use requires onboarding with a DSS pool operator and the national authority.
 */
export interface InterUssConfig {
  dssUrl: string;
  authUrl: string;
  ussBaseUrl: string;
  /** 'client_credentials' (production OAuth) or 'dummy' (InterUSS local dummy-oauth server). */
  authMode: 'client_credentials' | 'dummy';
  clientId?: string;
  clientSecret?: string;
}

export function interUssConfigFromEnv(env = process.env): InterUssConfig | undefined {
  if (!env.INTERUSS_DSS_URL || !env.INTERUSS_AUTH_URL || !env.USS_BASE_URL) return undefined;
  return {
    dssUrl: env.INTERUSS_DSS_URL.replace(/\/$/, ''),
    authUrl: env.INTERUSS_AUTH_URL,
    ussBaseUrl: env.USS_BASE_URL.replace(/\/$/, ''),
    authMode: env.INTERUSS_AUTH_MODE === 'dummy' ? 'dummy' : 'client_credentials',
    clientId: env.INTERUSS_CLIENT_ID,
    clientSecret: env.INTERUSS_CLIENT_SECRET,
  };
}

const FT_TO_M = 0.3048;
const SCOPE = 'utm.strategic_coordination';
const iso = (t: number) => ({ value: new Date(t).toISOString(), format: 'RFC3339' as const });

export function toVolume4D(v: OperationVolume) {
  const ring = v.polygon.slice(0, -1).length >= 3 && v.polygon[0][0] === v.polygon.at(-1)![0] && v.polygon[0][1] === v.polygon.at(-1)![1] ? v.polygon.slice(0, -1) : v.polygon;
  return {
    volume: {
      outline_polygon: { vertices: ring.map(([lon, lat]) => ({ lat, lng: lon })) },
      altitude_lower: { value: Math.round(v.floorFt * FT_TO_M), reference: 'W84' as const, units: 'M' as const },
      altitude_upper: { value: Math.round(v.ceilingFt * FT_TO_M), reference: 'W84' as const, units: 'M' as const },
    },
    time_start: iso(v.start),
    time_end: iso(v.end),
  };
}

interface OirRef { id: string; ovn?: string; manager: string; uss_base_url: string; time_start: { value: string }; time_end: { value: string } }

/** OAuth2 tokens for DSS / USS calls, cached per scope (production client-credentials or InterUSS dummy-oauth). */
export class UtmAuth {
  private tokens = new Map<string, { value: string; exp: number }>();
  constructor(readonly cfg: Pick<InterUssConfig, 'authUrl' | 'authMode' | 'clientId' | 'clientSecret'>, readonly issuer = 'air-maps') {}

  async token(scope: string, audience: string): Promise<string> {
    const key = `${scope} ${audience}`;
    const hit = this.tokens.get(key);
    if (hit && hit.exp > Date.now() + 30_000) return hit.value;
    let body: { access_token: string; expires_in?: number };
    if (this.cfg.authMode === 'dummy') {
      const u = new URL(this.cfg.authUrl);
      u.searchParams.set('grant_type', 'client_credentials');
      u.searchParams.set('scope', scope);
      u.searchParams.set('intended_audience', audience);
      u.searchParams.set('issuer', this.issuer);
      body = (await (await fetchWithRetry(u.toString(), { timeoutMs: 8000 })).json()) as typeof body;
    } else {
      body = (await (
        await fetchWithRetry(this.cfg.authUrl, {
          method: 'POST',
          timeoutMs: 8000,
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'client_credentials', scope, audience, client_id: this.cfg.clientId ?? '', client_secret: this.cfg.clientSecret ?? '' }),
        })
      ).json()) as typeof body;
    }
    this.tokens.set(key, { value: body.access_token, exp: Date.now() + (body.expires_in ?? 300) * 1000 });
    return body.access_token;
  }
}

export class InterUssClient {
  readonly authz: UtmAuth;
  constructor(readonly cfg: InterUssConfig) {
    this.authz = new UtmAuth(cfg);
  }

  private auth(): Promise<string> {
    return this.authz.token(SCOPE, new URL(this.cfg.dssUrl).hostname);
  }

  private async call<T>(method: string, path: string, json?: unknown): Promise<T> {
    const res = await fetch(`${this.cfg.dssUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${await this.auth()}`, 'content-type': 'application/json' },
      body: json ? JSON.stringify(json) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`DSS ${method} ${path} → HTTP ${res.status}: ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Operational intents (from any USS) intersecting the area of interest. */
  async query(v: OperationVolume): Promise<OirRef[]> {
    const r = await this.call<{ operational_intent_references?: OirRef[] }>('POST', '/dss/v1/operational_intent_references/query', { area_of_interest: toVolume4D(v) });
    return r.operational_intent_references ?? [];
  }

  async create(entityId: string, volumes: OperationVolume[], keyOvns: string[] = []): Promise<{ id: string; ovn: string }> {
    const r = await this.call<{ operational_intent_reference: { id: string; ovn: string } }>('PUT', `/dss/v1/operational_intent_references/${entityId}`, {
      extents: volumes.map(toVolume4D),
      key: keyOvns,
      state: 'Accepted',
      uss_base_url: this.cfg.ussBaseUrl,
      new_subscription: { uss_base_url: this.cfg.ussBaseUrl, notify_for_constraints: false },
    });
    return r.operational_intent_reference;
  }

  async remove(entityId: string, ovn: string): Promise<void> {
    await this.call('DELETE', `/dss/v1/operational_intent_references/${entityId}/${ovn}`);
  }
}
