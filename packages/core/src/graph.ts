import { bearingDeg, distanceNm, distanceToSegmentNm } from './geo.ts';
import type { Corridor, Hazard, Place } from './types.ts';

export interface Edge {
  corridor: Corridor;
  from: Place;
  to: Place;
  distanceNm: number;
  trackDeg: number;
  /** Mean noise sensitivity of the ground under this edge. */
  noise: number;
  /** Ground-risk features this edge overflies (gap M8). */
  hazards: Hazard[];
}

export interface SkyGraph {
  places: Map<string, Place>;
  corridors: Map<string, Corridor>;
  adjacency: Map<string, Edge[]>;
  hazards: Hazard[];
}

export function buildGraph(places: Place[], corridors: Corridor[], hazards: Hazard[] = []): SkyGraph {
  const placeMap = new Map(places.map((p) => [p.id, p]));
  const adjacency = new Map<string, Edge[]>();
  for (const p of places) adjacency.set(p.id, []);
  for (const c of corridors) {
    const a = placeMap.get(c.from);
    const b = placeMap.get(c.to);
    if (!a || !b) throw new Error(`Corridor ${c.key} references unknown place`);
    const noise = (a.noiseSensitivity + b.noiseSensitivity) / 2;
    const d = distanceNm(a, b);
    const over = hazards.filter((h) => distanceToSegmentNm(h, a, b).distanceNm <= h.radiusNm + 0.15);
    adjacency.get(a.id)!.push({ corridor: c, from: a, to: b, distanceNm: d, trackDeg: bearingDeg(a, b), noise, hazards: over });
    adjacency.get(b.id)!.push({ corridor: c, from: b, to: a, distanceNm: d, trackDeg: bearingDeg(b, a), noise, hazards: over });
  }
  return { places: placeMap, corridors: new Map(corridors.map((c) => [c.key, c])), adjacency, hazards };
}

export const congestionKey = (corridorKey: string, layerFt: number) => `${corridorKey}@${layerFt}`;
