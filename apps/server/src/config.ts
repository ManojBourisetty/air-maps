import type { DataMode } from './engine.ts';

/** All runtime configuration, validated once at startup (fail fast on typos). */
export interface Config {
  port: number;
  tickMs: number;
  dataMode: DataMode;
  regions?: string[];
  openskyRegions: string[];
  databasePath: string;
  corsOrigin: string;
  rateLimitPerMin: number;
  trustProxy: boolean;
}

export function loadConfig(env = process.env): Config {
  const num = (k: string, d: number, min: number, max: number) => {
    const v = env[k] === undefined || env[k] === '' ? d : Number(env[k]);
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${k} must be a number between ${min} and ${max} (got "${env[k]}")`);
    return v;
  };
  const dataMode = (env.DATA_MODE ?? 'hybrid') as DataMode;
  if (!['sim', 'hybrid', 'live'].includes(dataMode)) throw new Error(`DATA_MODE must be sim, hybrid or live (got "${dataMode}")`);
  const list = (k: string) => env[k]?.split(',').map((s) => s.trim()).filter(Boolean);
  return {
    port: num('PORT', 8787, 1, 65535),
    tickMs: num('TICK_MS', 1000, 250, 60_000),
    dataMode,
    regions: list('REGIONS'),
    openskyRegions: list('OPENSKY_REGIONS') ?? (env.OPENSKY_ENABLED === '1' ? ['bay-area'] : []),
    databasePath: env.DATABASE_PATH ?? '.data/airmaps.db',
    corsOrigin: env.CORS_ORIGIN ?? '*',
    rateLimitPerMin: num('RATE_LIMIT_PER_MIN', 600, 10, 100_000),
    trustProxy: env.TRUST_PROXY === '1',
  };
}
