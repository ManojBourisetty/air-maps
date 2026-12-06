import type { StyleSpecification } from 'maplibre-gl';

/** Free, keyless vector basemap. Override with VITE_BASEMAP_STYLE. */
export const ONLINE_STYLE: string = import.meta.env.VITE_BASEMAP_STYLE ?? 'https://tiles.openfreemap.org/styles/positron';

/**
 * Offline basemap (gap B5): Natural Earth land polygons bundled with the app, loaded lazily.
 * No glyphs/sprites needed — all overlay labels are HTML markers.
 */
export async function offlineStyle(): Promise<StyleSpecification> {
  const [{ feature }, topo] = await Promise.all([import('topojson-client'), import('world-atlas/land-10m.json')]);
  const data = topo.default as any;
  const land = feature(data, data.objects.land);
  return {
    version: 8,
    name: 'Air Maps offline',
    sources: { land: { type: 'geojson', data: land as any } },
    layers: [
      { id: 'water', type: 'background', paint: { 'background-color': '#aadaff' } },
      { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#f1f3f4' } },
      { id: 'coast', type: 'line', source: 'land', paint: { 'line-color': '#9fc7e8', 'line-width': 1 } },
    ],
  };
}
