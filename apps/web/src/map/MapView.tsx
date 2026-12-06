import maplibregl, { type GeoJSONSource, type Map as MlMap, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { corridorLoad, destination, type LiveSnapshot, type Route, type Track } from '@air-maps/core';
import type { RegionData } from '../api';
import { fmt, loadColor, type Units } from '../units';
import { ONLINE_STYLE, offlineStyle } from './basemap';
import { addAircraftIcons } from './icons';

export type Basemap = 'auto' | 'online' | 'offline';
export interface Layers {
  traffic: boolean;
  congestion: boolean;
  airspace: boolean;
  weather: boolean;
  places: boolean;
}

export interface MapHandle {
  flyTo(lat: number, lon: number, zoom?: number): void;
  fitPath(path: [number, number, number][]): void;
  toggle3d(): boolean;
}

interface Props {
  region: RegionData;
  snapshot: LiveSnapshot | null;
  receivedAt: React.MutableRefObject<number>;
  layers: Layers;
  band: [number, number];
  vehicles: Set<string>;
  routes: Route[];
  selectedRoute: number;
  selectedFlight?: string;
  selectedPlace?: string;
  followId?: string;
  basemap: Basemap;
  units: Units;
  onBasemapResolved(b: 'online' | 'offline'): void;
  onSelectPlace(id: string): void;
  onSelectFlight(id: string): void;
  onSelectRoute(idx: number): void;
  onUserPan(): void;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const BLANK: StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8eaed' } }] };
const STALE_SEC = 15;

function setData(map: MlMap, id: string, data: GeoJSON.FeatureCollection) {
  (map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
}

function addOverlays(map: MlMap) {
  addAircraftIcons(map);
  for (const id of ['airspace', 'corridors', 'routes', 'trail', 'alerts', 'tracks']) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY });
  }
  const typeColor: any = ['match', ['get', 'type'], 'controlled', '#1a73e8', 'weather', '#ef6c00', 'restricted', '#c5221f', '#d93025'];
  map.addLayer({ id: 'airspace-fill', type: 'fill', source: 'airspace', paint: { 'fill-color': typeColor, 'fill-opacity': ['match', ['get', 'type'], 'controlled', 0.06, 'weather', 0.28, 0.15] } });
  map.addLayer({ id: 'airspace-line', type: 'line', source: 'airspace', paint: { 'line-color': typeColor, 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': 0.8 } });
  map.addLayer({
    id: 'corridors-line',
    type: 'line',
    source: 'corridors',
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 12, 5], 'line-opacity': 0.85 },
  });
  map.addLayer({
    id: 'routes-casing',
    type: 'line',
    source: 'routes',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['get', 'selected'], '#174ea6', '#80868b'], 'line-width': ['case', ['get', 'selected'], 10, 8] },
  });
  map.addLayer({
    id: 'routes-line',
    type: 'line',
    source: 'routes',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['get', 'selected'], '#4285f4', '#bdc1c6'], 'line-width': ['case', ['get', 'selected'], 6, 5] },
  });
  map.addLayer({ id: 'trail-line', type: 'line', source: 'trail', paint: { 'line-color': '#5f6368', 'line-width': 2, 'line-dasharray': [1, 1.5] } });
  map.addLayer({
    id: 'alerts-circle',
    type: 'circle',
    source: 'alerts',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 10, 13, 26],
      'circle-color': ['case', ['==', ['get', 'severity'], 'warning'], '#d93025', '#f9ab00'],
      'circle-opacity': 0.18,
      'circle-stroke-color': ['case', ['==', ['get', 'severity'], 'warning'], '#d93025', '#f9ab00'],
      'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'tracks-halo',
    type: 'circle',
    source: 'tracks',
    filter: ['any', ['get', 'selected'], ['get', 'own']],
    paint: { 'circle-radius': 18, 'circle-color': '#ffffff', 'circle-opacity': 0.9, 'circle-stroke-color': '#4285f4', 'circle-stroke-width': 2 },
  });
  map.addLayer({
    id: 'tracks-symbol',
    type: 'symbol',
    source: 'tracks',
    layout: {
      'icon-image': ['concat', 'ac-', ['get', 'vehicle'], ['case', ['get', 'own'], '-own', '']],
      'icon-rotate': ['get', 'heading'],
      'icon-rotation-alignment': 'map',
      'icon-pitch-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 8, ['case', ['==', ['get', 'vehicle'], 'drone'], 0.6, 0.8], 13, 1.3],
      'symbol-sort-key': ['get', 'alt'],
    },
    paint: { 'icon-opacity': ['case', ['get', 'stale'], 0.35, 1] },
  });
}

/** Dead-reckon a track forward from its last report (smooth motion between 1 Hz updates). */
function extrapolate(t: Track, dtSec: number): [number, number] {
  if (dtSec <= 0 || t.groundSpeedKt < 1) return [t.lon, t.lat];
  const p = destination(t, t.headingDeg, (t.groundSpeedKt / 3600) * Math.min(dtSec, 3));
  return [p.lon, p.lat];
}

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [styleGen, setStyleGen] = useState(0);
  const markers = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLElement }>());
  const trails = useRef(new Map<string, [number, number][]>());
  const labelMarker = useRef<maplibregl.Marker | null>(null);

  useImperativeHandle(ref, () => ({
    flyTo(lat, lon, zoom) {
      mapRef.current?.flyTo({ center: [lon, lat], zoom: zoom ?? Math.max(mapRef.current.getZoom(), 11.5), essential: true });
    },
    fitPath(path) {
      const map = mapRef.current;
      if (!map || !path.length) return;
      const b = new maplibregl.LngLatBounds();
      path.forEach(([lon, lat]) => b.extend([lon, lat]));
      const wide = window.innerWidth > 720;
      map.fitBounds(b, { padding: { top: 120, bottom: wide ? 80 : window.innerHeight * 0.5, left: wide ? 460 : 40, right: 90 }, duration: 800 });
    },
    toggle3d() {
      const map = mapRef.current!;
      const to3d = map.getPitch() < 10;
      map.easeTo({ pitch: to3d ? 55 : 0, bearing: to3d ? -20 : 0, duration: 600 });
      return to3d;
    },
  }));

  // Create the map once.
  useEffect(() => {
    const { region } = propsRef.current;
    const map = new maplibregl.Map({
      container: container.current!,
      style: BLANK,
      center: [region.region.center.lon, region.region.center.lat],
      zoom: region.region.zoom,
      attributionControl: { compact: true },
      maxPitch: 70,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'nautical' }), 'bottom-right');
    map.on('style.load', () => {
      addOverlays(map);
      setStyleGen((g) => g + 1);
    });
    map.on('click', 'tracks-symbol', (e) => {
      const id = e.features?.[0]?.properties?.id;
      if (id) propsRef.current.onSelectFlight(String(id));
    });
    map.on('click', 'routes-line', (e) => {
      const idx = e.features?.[0]?.properties?.idx;
      if (idx !== undefined) propsRef.current.onSelectRoute(Number(idx));
    });
    for (const layer of ['tracks-symbol', 'routes-line']) {
      map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
    }
    map.on('dragstart', () => propsRef.current.onUserPan());
    const zoomClass = () => container.current?.classList.toggle('zoom-high', map.getZoom() >= 10.4);
    map.on('zoom', zoomClass);
    zoomClass();
    return () => map.remove();
  }, []);

  // Basemap: online vector tiles, with automatic offline fallback.
  useEffect(() => {
    const map = mapRef.current!;
    let cancelled = false;
    let loaded = false;
    const goOffline = async () => {
      if (cancelled || loaded) return;
      cancelled = true;
      map.setStyle(await offlineStyle(), { diff: false });
      propsRef.current.onBasemapResolved('offline');
    };
    if (props.basemap === 'offline') {
      goOffline();
      return () => void (cancelled = true);
    }
    const onLoad = () => {
      if (cancelled) return;
      loaded = true;
      propsRef.current.onBasemapResolved('online');
    };
    const onError = () => {
      if (!loaded && props.basemap === 'auto') goOffline();
    };
    map.once('style.load', onLoad);
    map.on('error', onError);
    map.setStyle(ONLINE_STYLE, { diff: false });
    const timer = setTimeout(onError, 8000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      map.off('error', onError);
      map.off('style.load', onLoad);
    };
  }, [props.basemap]);

  // Place markers (HTML so they work on any basemap, even without glyphs).
  useEffect(() => {
    const map = mapRef.current!;
    for (const p of props.region.places) {
      const el = document.createElement('button');
      el.className = `place-marker place-${p.kind}`;
      el.setAttribute('aria-label', p.name);
      el.innerHTML =
        p.kind === 'vertiport'
          ? `<span class="pm-icon">H</span><span class="pm-label">${p.code}</span>`
          : p.kind === 'airport'
            ? `<span class="pm-icon">✈</span><span class="pm-label">${p.code}</span>`
            : `<span class="pm-icon"></span><span class="pm-label">${p.name}</span>`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        propsRef.current.onSelectPlace(p.id);
      });
      const marker = new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map);
      markers.current.set(p.id, { marker, el });
    }
    return () => {
      markers.current.forEach(({ marker }) => marker.remove());
      markers.current.clear();
    };
  }, [props.region]);

  // Marker state: pad load, selection, visibility.
  useEffect(() => {
    const vp = props.snapshot?.vertiports ?? {};
    markers.current.forEach(({ el }, id) => {
      const v = vp[id];
      if (v) {
        const load = (v.padsInUse + v.queue * 0.5) / v.pads;
        el.style.setProperty('--load', loadColor(load));
        el.title = `${v.padsInUse}/${v.pads} pads in use · ${v.queue} inbound`;
      }
      el.classList.toggle('selected', id === props.selectedPlace);
      el.classList.toggle('hidden', !props.layers.places);
    });
    container.current?.classList.toggle('show-waypoints', props.layers.congestion);
  }, [props.snapshot, props.selectedPlace, props.layers.places, props.layers.congestion]);

  // Corridors coloured by congestion within the selected altitude band.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleGen) return;
    const places = new Map(props.region.places.map((p) => [p.id, p]));
    const congestion = props.snapshot?.congestion ?? {};
    setData(map, 'corridors', {
      type: 'FeatureCollection',
      features: props.region.corridors.map((c) => {
        const a = places.get(c.from)!;
        const b = places.get(c.to)!;
        const load = corridorLoad(congestion, c, props.band);
        return {
          type: 'Feature',
          properties: { key: c.key, load, color: loadColor(load) },
          geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] },
        };
      }),
    });
  }, [props.snapshot?.congestion, props.band, styleGen, props.region]);

  // Airspace (static + live weather), filtered by altitude band.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleGen) return;
    const zones = [...props.region.airspaces.filter((z) => z.type !== 'weather'), ...(props.snapshot?.weather.cells ?? [])];
    const now = Date.now();
    setData(map, 'airspace', {
      type: 'FeatureCollection',
      features: zones
        .filter((z) => z.floorFt <= props.band[1] && z.ceilingFt >= props.band[0])
        .filter((z) => (z.activeTo ?? Infinity) > now)
        .filter((z) => (z.type === 'weather' ? props.layers.weather : props.layers.airspace))
        .map((z) => ({ type: 'Feature', properties: { id: z.id, type: z.type, name: z.name }, geometry: { type: 'Polygon', coordinates: [z.polygon] } })),
    });
  }, [props.snapshot?.weather, props.band, props.layers.airspace, props.layers.weather, styleGen, props.region]);

  // Planned routes (selected on top).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleGen) return;
    const order = props.routes.map((r, idx) => ({ r, idx })).sort((a, b) => Number(a.idx === props.selectedRoute) - Number(b.idx === props.selectedRoute));
    setData(map, 'routes', {
      type: 'FeatureCollection',
      features: order.map(({ r, idx }) => ({
        type: 'Feature',
        properties: { idx, selected: idx === props.selectedRoute },
        geometry: { type: 'LineString', coordinates: r.path.map(([lon, lat]) => [lon, lat]) },
      })),
    });
  }, [props.routes, props.selectedRoute, styleGen]);

  // Alerts.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleGen) return;
    setData(map, 'alerts', {
      type: 'FeatureCollection',
      features: (props.snapshot?.alerts ?? []).map((a) => ({
        type: 'Feature',
        properties: { id: a.id, severity: a.severity },
        geometry: { type: 'Point', coordinates: [a.lon, a.lat] },
      })),
    });
  }, [props.snapshot?.alerts, styleGen]);

  // Layer visibility.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleGen) return;
    const vis = (on: boolean) => (on ? 'visible' : 'none');
    map.setLayoutProperty('corridors-line', 'visibility', vis(props.layers.congestion));
    for (const l of ['tracks-symbol', 'tracks-halo', 'trail-line', 'alerts-circle']) map.setLayoutProperty(l, 'visibility', vis(props.layers.traffic));
  }, [props.layers, styleGen]);

  // Trails for the selected aircraft.
  useEffect(() => {
    const s = props.snapshot;
    if (!s) return;
    const live = new Set(s.tracks.map((t) => t.id));
    for (const t of s.tracks) {
      if (t.id !== props.selectedFlight && !t.isOwnship) continue;
      const tr = trails.current.get(t.id) ?? [];
      tr.push([t.lon, t.lat]);
      if (tr.length > 120) tr.shift();
      trails.current.set(t.id, tr);
    }
    for (const id of trails.current.keys()) if (!live.has(id)) trails.current.delete(id);
  }, [props.snapshot, props.selectedFlight]);

  // Animation loop: extrapolated aircraft positions at ~12 fps, follow camera, selection label.
  useEffect(() => {
    if (!styleGen) return;
    let raf = 0;
    let last = 0;
    const frame = (ts: number) => {
      raf = requestAnimationFrame(frame);
      if (ts - last < 80) return;
      last = ts;
      const map = mapRef.current;
      const p = propsRef.current;
      const s = p.snapshot;
      if (!map || !s) return;
      const dt = (performance.now() - p.receivedAt.current) / 1000;
      const nowSec = Date.now() / 1000;
      let followPos: [number, number] | undefined;
      let selected: { t: Track; pos: [number, number] } | undefined;
      const features: GeoJSON.Feature[] = [];
      for (const t of s.tracks) {
        const own = !!t.isOwnship;
        if (!own && !p.vehicles.has(t.vehicle)) continue;
        if (!own && (t.altFt < p.band[0] || t.altFt > p.band[1])) continue;
        const stale = nowSec - t.updatedAt / 1000 > STALE_SEC;
        const pos = stale ? ([t.lon, t.lat] as [number, number]) : extrapolate(t, dt);
        if (t.id === p.followId) followPos = pos;
        if (t.id === p.selectedFlight || own) selected = { t, pos };
        features.push({
          type: 'Feature',
          properties: { id: t.id, vehicle: t.vehicle, heading: t.headingDeg, alt: t.altFt, stale, own, selected: t.id === p.selectedFlight },
          geometry: { type: 'Point', coordinates: pos },
        });
      }
      setData(map, 'tracks', { type: 'FeatureCollection', features });
      const trailId = p.selectedFlight ?? s.tracks.find((t) => t.isOwnship)?.id;
      const tr = trailId ? trails.current.get(trailId) : undefined;
      setData(map, 'trail', tr && tr.length > 1 ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: tr } }] } : EMPTY);
      if (followPos && !map.isMoving()) map.jumpTo({ center: followPos });

      if (selected && p.layers.traffic) {
        if (!labelMarker.current) {
          const el = document.createElement('div');
          el.className = 'ac-label';
          labelMarker.current = new maplibregl.Marker({ element: el, anchor: 'left', offset: [18, 0] });
        }
        labelMarker.current.getElement().textContent = `${selected.t.callsign} · ${fmt.alt(selected.t.altFt, p.units)}`;
        labelMarker.current.setLngLat(selected.pos).addTo(map);
      } else labelMarker.current?.remove();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [styleGen]);

  return <div ref={container} className="map" />;
});
