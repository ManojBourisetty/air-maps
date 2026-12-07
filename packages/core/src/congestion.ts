import { congestionKey } from './graph.ts';
import type { Corridor, Track } from './types.ts';

/**
 * Load factor per corridor *per altitude layer* (gap B1: a busy drone layer must not paint
 * the air-taxi layer above it red). Value = aircraft on layer / layer capacity.
 */
export function computeCongestion(tracks: Track[], corridors: Corridor[]): Record<string, number> {
  const capacity = new Map(corridors.map((c) => [c.key, c.capacityPerLayer]));
  const counts: Record<string, number> = {};
  for (const t of tracks) {
    if (!t.corridor || t.layerFt === undefined) continue;
    const k = congestionKey(t.corridor, t.layerFt);
    counts[k] = (counts[k] ?? 0) + 1;
  }
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(counts)) {
    const cap = capacity.get(k.split('@')[0]) ?? 4;
    out[k] = n / cap;
  }
  return out;
}

/** Worst layer load for a corridor, optionally limited to an altitude band. */
export function corridorLoad(
  congestion: Record<string, number>,
  corridor: Corridor,
  band: [number, number] = [0, Infinity],
): number {
  let max = 0;
  for (const l of corridor.layersFt) {
    if (l < band[0] || l > band[1]) continue;
    max = Math.max(max, congestion[congestionKey(corridor.key, l)] ?? 0);
  }
  return max;
}
