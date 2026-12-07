import { PNG } from 'pngjs';
import { fetchWithRetry } from './http.ts';

/**
 * Terrain elevation from AWS Terrain Tiles (Mapzen "terrarium" encoding, AWS Open Data; SRTM,
 * GMTED, ETOPO1, NED and other public sources). elevation_m = R·256 + G + B/256 − 32768.
 */
export const TERRAIN_TILES = process.env.TERRAIN_TILES ?? 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const M_TO_FT = 3.28084;

export type TileLoader = (z: number, x: number, y: number) => Promise<Buffer>;
const httpLoader: TileLoader = async (z, x, y) =>
  Buffer.from(await (await fetchWithRetry(TERRAIN_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), { timeoutMs: 8000, headers: { accept: 'image/png' } })).arrayBuffer());

export class Terrain {
  private cache = new Map<string, Promise<PNG>>();
  constructor(private loader: TileLoader = httpLoader, private maxTiles = 512) {}

  private tile(z: number, x: number, y: number): Promise<PNG> {
    const key = `${z}/${x}/${y}`;
    let t = this.cache.get(key);
    if (!t) {
      t = this.loader(z, x, y).then((buf) => PNG.sync.read(buf));
      t.catch(() => this.cache.delete(key));
      this.cache.set(key, t);
      if (this.cache.size > this.maxTiles) this.cache.delete(this.cache.keys().next().value!);
    }
    return t;
  }

  /** Ground elevation (ft MSL) at a point. Zoom 12 ≈ 30 m pixels; use lower zoom for long paths. */
  async elevationFt(lat: number, lon: number, z = 12): Promise<number> {
    const n = 2 ** z;
    const fx = ((lon + 180) / 360) * n;
    const latR = (lat * Math.PI) / 180;
    const fy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    const png = await this.tile(z, ((x % n) + n) % n, Math.min(n - 1, Math.max(0, y)));
    const px = Math.min(png.width - 1, Math.floor((fx - x) * png.width));
    const py = Math.min(png.height - 1, Math.floor((fy - y) * png.height));
    const i = (py * png.width + px) * 4;
    const m = png.data[i] * 256 + png.data[i + 1] + png.data[i + 2] / 256 - 32768;
    return Math.round(Math.max(m, 0) * M_TO_FT); // sea/bathymetry → 0
  }

  /** Highest terrain along a path ([lon, lat, ...] points), sampled every ~stepNm. */
  async maxAlongFt(path: [number, number, ...number[]][], stepNm = 2, z = 9): Promise<{ maxFt: number; at: [number, number] }> {
    let best = { maxFt: 0, at: [path[0][0], path[0][1]] as [number, number] };
    const pts: [number, number][] = [];
    for (let i = 1; i < path.length; i++) {
      const [lo1, la1] = path[i - 1];
      const [lo2, la2] = path[i];
      const d = Math.hypot(la2 - la1, (lo2 - lo1) * Math.cos((la1 * Math.PI) / 180)) * 60;
      const steps = Math.max(1, Math.ceil(d / stepNm));
      for (let k = 0; k < steps; k++) pts.push([lo1 + ((lo2 - lo1) * k) / steps, la1 + ((la2 - la1) * k) / steps]);
    }
    pts.push([path.at(-1)![0], path.at(-1)![1]]);
    const els = await Promise.all(pts.slice(0, 3000).map(([lo, la]) => this.elevationFt(la, lo, z).catch(() => 0)));
    els.forEach((e, i) => {
      if (e > best.maxFt) best = { maxFt: e, at: pts[i] };
    });
    return best;
  }
}

/** Minimum safe altitude over terrain: 1,000 ft clearance, 2,000 ft in mountainous terrain (> 5,000 ft). */
export const minimumSafeAltitudeFt = (terrainFt: number) => Math.ceil((terrainFt + (terrainFt > 5000 ? 2000 : 1000)) / 100) * 100;
