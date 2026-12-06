import { bearingDeg, distanceNm } from './geo.ts';
import type { Corridor, Place } from './types.ts';

export interface Edge {
  corridor: Corridor;
  from: Place;
  to: Place;
  distanceNm: number;
  trackDeg: number;
  /** Mean noise sensitivity of the ground under this edge. */
  noise: number;
}

export interface SkyGraph {
  places: Map<string, Place>;
  corridors: Map<string, Corridor>;
  adjacency: Map<string, Edge[]>;
}

export function buildGraph(places: Place[], corridors: Corridor[]): SkyGraph {
  const placeMap = new Map(places.map((p) => [p.id, p]));
  const adjacency = new Map<string, Edge[]>();
  for (const p of places) adjacency.set(p.id, []);
  for (const c of corridors) {
    const a = placeMap.get(c.from);
    const b = placeMap.get(c.to);
    if (!a || !b) throw new Error(`Corridor ${c.key} references unknown place`);
    const noise = (a.noiseSensitivity + b.noiseSensitivity) / 2;
    const d = distanceNm(a, b);
    adjacency.get(a.id)!.push({ corridor: c, from: a, to: b, distanceNm: d, trackDeg: bearingDeg(a, b), noise });
    adjacency.get(b.id)!.push({ corridor: c, from: b, to: a, distanceNm: d, trackDeg: bearingDeg(b, a), noise });
  }
  return { places: placeMap, corridors: new Map(corridors.map((c) => [c.key, c])), adjacency };
}

export const congestionKey = (corridorKey: string, layerFt: number) => `${corridorKey}@${layerFt}`;
