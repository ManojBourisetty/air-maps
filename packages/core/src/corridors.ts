import { distanceNm } from './geo.ts';
import type { Corridor, Place } from './types.ts';

export interface CorridorGenOptions {
  k?: number;
  maxNm?: number;
  capacity?: number;
}

/**
 * Generate a corridor network for any city from its pads (gap M2: onboarding a new region
 * shouldn't need hand-drawn corridors). k-nearest neighbours + a minimum spanning tree so
 * the network is always connected. Real deployments replace this with regulator-published
 * corridors.
 */
export function generateCorridors(places: Place[], opts: CorridorGenOptions = {}): Corridor[] {
  const k = opts.k ?? 3;
  const maxNm = opts.maxNm ?? 18;
  const nodes = places.filter((p) => p.kind !== 'spaceport');
  const edges = new Map<string, [Place, Place]>();
  const key = (a: Place, b: Place) => (a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`);
  const add = (a: Place, b: Place) => edges.set(key(a, b), a.id < b.id ? [a, b] : [b, a]);

  for (const a of nodes) {
    nodes
      .filter((b) => b.id !== a.id)
      .map((b) => ({ b, d: distanceNm(a, b) }))
      .sort((x, y) => x.d - y.d)
      .filter((x, i) => i < k && x.d <= maxNm)
      .forEach(({ b }) => add(a, b));
  }

  // Kruskal MST over all pairs guarantees connectivity even for outlying airports.
  const all: { a: Place; b: Place; d: number }[] = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) all.push({ a: nodes[i], b: nodes[j], d: distanceNm(nodes[i], nodes[j]) });
  all.sort((x, y) => x.d - y.d);
  const parent = new Map(nodes.map((n) => [n.id, n.id]));
  const find = (x: string): string => (parent.get(x) === x ? x : find(parent.get(x)!));
  for (const { a, b } of all) {
    const ra = find(a.id);
    const rb = find(b.id);
    if (ra === rb) continue;
    parent.set(ra, rb);
    add(a, b);
  }

  const short = (p: Place) => p.code ?? p.id;
  return [...edges.values()].map(([a, b]) => ({
    key: `${a.id}-${b.id}`,
    from: a.id,
    to: b.id,
    name: `${short(a)}–${short(b)}`,
    layersFt: [400, 1000, 1500, 2000, 2500],
    capacityPerLayer: opts.capacity ?? 4,
  }));
}
