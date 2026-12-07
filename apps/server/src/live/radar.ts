import { fetchJson } from './http.ts';

interface RainViewerMaps { host: string; radar: { past: { time: number; path: string }[]; nowcast?: { time: number; path: string }[] } }

let cache: { at: number; value: RadarInfo | null } = { at: 0, value: null };
export interface RadarInfo { tileUrl: string; time: number; maxZoom: number; attribution: string }

/** Latest global precipitation radar mosaic (RainViewer, free tier) — cached 5 minutes. */
export async function latestRadar(now = Date.now()): Promise<RadarInfo | null> {
  if (now - cache.at < 5 * 60_000) return cache.value;
  try {
    const m = await fetchJson<RainViewerMaps>('https://api.rainviewer.com/public/weather-maps.json', { timeoutMs: 8000, retries: 1 });
    const last = m.radar.past.at(-1);
    cache = {
      at: now,
      value: last ? { tileUrl: `${m.host}${last.path}/256/{z}/{x}/{y}/2/1_1.png`, time: last.time * 1000, maxZoom: 7, attribution: 'Radar © RainViewer' } : null,
    };
  } catch {
    cache = { at: now - 4 * 60_000, value: cache.value }; // retry in a minute, keep last good
  }
  return cache.value;
}
