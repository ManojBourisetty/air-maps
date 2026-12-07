import type { Track } from '@air-maps/core';

/**
 * Every data feed (simulator, ADS-B aggregator, Remote ID receivers, UTM/USS) implements
 * this interface, so the engine never depends on one provider (gap B4).
 */
export interface TrafficSource {
  id: string;
  label: string;
  start(): void;
  stop(): void;
  /** Latest tracks known to this source. */
  tracks(): Track[];
  status(): 'ok' | 'degraded' | 'offline';
  /** Human-readable reason when degraded/offline (e.g. "rate limited — add ADSB_API_KEY"). */
  detail?(): string | undefined;
}
