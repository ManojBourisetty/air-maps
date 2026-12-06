import { congestionKey } from './graph.ts';
import type { Route } from './types.ts';

/**
 * 4-D intent book (gap M5 — strategic deconfliction, the core idea of UTM/U-space).
 * Every planned flight reserves its corridor-layer for the minutes it will occupy it;
 * the router avoids reservations that would exceed the layer's capacity *before take-off*.
 */
export class IntentBook {
  private slots = new Map<string, number>();
  private byRoute = new Map<string, string[]>();
  constructor(public readonly bucketSec = 60) {}

  private bucket(ms: number) {
    return Math.floor(ms / 1000 / this.bucketSec);
  }

  /** Max number of reservations on corridor@layer during [fromMs, toMs]. */
  occupancy(corridorKey: string, layerFt: number, fromMs: number, toMs: number): number {
    const k = congestionKey(corridorKey, layerFt);
    let max = 0;
    for (let b = this.bucket(fromMs); b <= this.bucket(toMs); b++) max = Math.max(max, this.slots.get(`${k}|${b}`) ?? 0);
    return max;
  }

  /** Reserve every air leg of a route. Returns a handle id for release(). */
  reserve(route: Route, handle: string = route.id): string {
    const keys: string[] = [];
    let t = route.departAt;
    for (const leg of route.legs) {
      const end = t + leg.durationSec * 1000;
      if (leg.mode === 'air' && leg.corridor !== 'direct') {
        const k = congestionKey(leg.corridor, leg.layerFt);
        for (let b = this.bucket(t); b <= this.bucket(end); b++) {
          const key = `${k}|${b}`;
          this.slots.set(key, (this.slots.get(key) ?? 0) + 1);
          keys.push(key);
        }
      }
      t = end;
    }
    this.release(handle);
    this.byRoute.set(handle, keys);
    return handle;
  }

  release(handle: string) {
    for (const key of this.byRoute.get(handle) ?? []) {
      const n = (this.slots.get(key) ?? 1) - 1;
      if (n <= 0) this.slots.delete(key);
      else this.slots.set(key, n);
    }
    this.byRoute.delete(handle);
  }

  /** Drop buckets entirely in the past. */
  prune(nowMs: number) {
    const cutoff = this.bucket(nowMs) - 1;
    for (const key of this.slots.keys()) if (Number(key.split('|').pop()) < cutoff) this.slots.delete(key);
  }

  get size() {
    return this.byRoute.size;
  }
}
