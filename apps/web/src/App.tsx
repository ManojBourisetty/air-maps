import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveSnapshot, Route, SearchResult, VehicleType } from '@air-maps/core';
import { api, useLiveFeed, type RadarInfo, type RegionData, type WorldInfo } from './api';
import { AlertsPanel } from './components/AlertsPanel';
import { AuthorizePanel } from './components/AuthorizePanel';
import { LaunchesPanel } from './components/LaunchesPanel';
import { AltitudeFilter } from './components/AltitudeFilter';
import { CheckPanel } from './components/CheckPanel';
import { DirectionsPanel, type DirectionsState } from './components/DirectionsPanel';
import { FlightPanel } from './components/FlightPanel';
import { LayersControl } from './components/LayersControl';
import { NavigationPanel } from './components/NavigationPanel';
import { PlacePanel } from './components/PlacePanel';
import { RegionPicker } from './components/RegionPicker';
import { ReplayBar } from './components/ReplayBar';
import { SearchBox } from './components/SearchBox';
import { SourcesPanel } from './components/SourcesPanel';
import { useI18n, type I18nKey } from './i18n';
import { MapView, type Basemap, type Layers, type MapHandle } from './map/MapView';
import { fmt, setDisplayTimezone, VEHICLE_COLORS, type Units } from './units';

type Panel =
  | { kind: 'none' }
  | { kind: 'place'; id: string }
  | { kind: 'flight'; id: string }
  | { kind: 'directions' }
  | { kind: 'nav'; flightId: string; route: Route }
  | { kind: 'alerts' }
  | { kind: 'check'; lat: number; lon: number }
  | { kind: 'authorize'; lat?: number; lon?: number; route?: Route; vehicle?: VehicleType }
  | { kind: 'launches' }
  | { kind: 'sources' };

/** Below this zoom the app shows the world view (region bubbles, rockets, launch areas). */
const WORLD_ZOOM = 5;
const DAY = 86_400_000;

// Read deep-link params once at startup (the URL is rewritten as the user navigates).
const INITIAL = new URLSearchParams(location.search);
const urlParam = (k: string) => INITIAL.get(k) ?? undefined;

export function App() {
  const { t } = useI18n();
  const [world, setWorld] = useState<WorldInfo | null>(null);
  const [region, setRegion] = useState<RegionData | null>(null);
  const [worldView, setWorldView] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const liveRegion = worldView ? null : (region?.region.id ?? urlParam('region') ?? 'bay-area');
  const { snapshot: liveSnap, state: conn, receivedAt } = useLiveFeed(liveRegion);
  const [replaySnap, setReplaySnap] = useState<LiveSnapshot | null>(null);
  const [replaying, setReplaying] = useState(false);
  const snapshot = replaying && replaySnap ? replaySnap : liveSnap;
  const [panel, setPanel] = useState<Panel>(() => {
    const p = urlParam('place');
    return p ? { kind: 'place', id: p } : { kind: 'none' };
  });
  const [layers, setLayers] = useState<Layers>({ traffic: true, congestion: true, airspace: true, weather: true, places: true, hazards: true, radar: false, terrain: false });
  const [band, setBand] = useState<[number, number]>([0, Infinity]);
  const [vehicles, setVehicles] = useState<Set<string>>(new Set());
  const [basemap, setBasemap] = useState<Basemap>('auto');
  const [resolvedBasemap, setResolvedBasemap] = useState<'online' | 'offline'>();
  const [units, setUnits] = useState<Units>('aviation');
  const unitsChosen = useRef(false);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [selectedRoute, setSelectedRoute] = useState(0);
  const [dir, setDir] = useState<DirectionsState>({ vehicle: 'evtol', preference: 'fastest', departIn: 0 });
  const [pin, setPin] = useState<{ lat: number; lon: number }>();
  const [follow, setFollow] = useState<string>();
  const [watching, setWatching] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState('');
  const [is3d, setIs3d] = useState(false);
  const [radar, setRadar] = useState<RadarInfo | null>(null);
  const [, setClock] = useState(0);
  const map = useRef<MapHandle>(null);
  const loadingRegion = useRef<string | undefined>(undefined);

  const loadRegion = useCallback(async (id: string) => {
    if (loadingRegion.current === id) return;
    loadingRegion.current = id;
    try {
      const r = await api.region(id);
      setRegion(r);
      setDisplayTimezone(r.region.timezone);
      // Metric altitudes where the local aviation system uses metres (e.g. China), unless the user chose.
      if (!unitsChosen.current) setUnits(r.jurisdiction.altitudeUnit === 'm' ? 'metric' : 'aviation');
    } catch (e) {
      setLoadErr((e as Error).message);
    } finally {
      loadingRegion.current = undefined;
    }
  }, []);

  // Boot: world catalogue, then the region from the URL (?region= or the deep-linked place), else the Bay Area.
  useEffect(() => {
    api
      .world()
      .then(async (w) => {
        setWorld(w);
        setVehicles(new Set(w.vehicleGroups.flatMap((g) => g.types)));
        let id = urlParam('region') ?? 'bay-area';
        const place = urlParam('place');
        if (place) id = (await api.place(place).catch(() => null))?.region ?? id;
        await loadRegion(id);
      })
      .catch((e) => setLoadErr(e.message));
  }, [loadRegion]);

  // Radar tiles: fetch when the layer is enabled, refresh every 5 minutes.
  useEffect(() => {
    if (!layers.radar) return;
    const load = () => api.radar().then(setRadar).catch(() => setToast('Radar unavailable right now'));
    load();
    const id = setInterval(load, 5 * 60_000);
    return () => clearInterval(id);
  }, [layers.radar]);

  // Deep link: centre on the place once the region is loaded.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!region || deepLinked.current) return;
    deepLinked.current = true;
    const p = region.places.find((x) => x.id === urlParam('place'));
    if (p) setTimeout(() => map.current?.flyTo(p.lat, p.lon, 12), 300);
  }, [region]);

  // Re-render every second so "data age" stays honest even if the feed stalls.
  useEffect(() => {
    const id = setInterval(() => setClock((c) => c + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // Watch & notify (gap M12): tell the user when a watched flight lands.
  const lastSeen = useRef(new Map<string, string>());
  useEffect(() => {
    if (!liveSnap || replaying || !watching.size) return;
    const live = new Map(liveSnap.tracks.map((tr) => [tr.id, tr]));
    for (const id of watching) {
      const tr = live.get(id);
      if (tr) lastSeen.current.set(id, tr.callsign);
      else if (lastSeen.current.has(id)) {
        const msg = `${lastSeen.current.get(id)} has landed`;
        if ('Notification' in window && Notification.permission === 'granted') new Notification('Air Maps', { body: msg });
        setToast(msg);
        setWatching((w) => new Set([...w].filter((x) => x !== id)));
        lastSeen.current.delete(id);
      }
    }
  }, [liveSnap, watching, replaying]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 6000);
    return () => clearTimeout(id);
  }, [toast]);

  const closePanel = useCallback(() => {
    setPanel({ kind: 'none' });
    setRoutes([]);
    setFollow(undefined);
    setPin(undefined);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.activeElement?.tagName !== 'INPUT' && panel.kind !== 'nav') closePanel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const url = new URL(location.href);
    if (panel.kind === 'place') url.searchParams.set('place', panel.id);
    else url.searchParams.delete('place');
    if (region && !worldView) url.searchParams.set('region', region.region.id);
    else url.searchParams.delete('region');
    history.replaceState(null, '', url);
  }, [panel, region, worldView]);

  /** Switch regions automatically as the user pans/zooms (like Google Maps loading tiles for wherever you look). */
  const onView = useCallback(
    (lat: number, lon: number, zoom: number) => {
      if (!world) return;
      setWorldView(zoom < WORLD_ZOOM);
      // Network Remote ID is only served for small views (F3411: ≤ 7 km across), like every RID display app.
      if (zoom >= 13) {
        const b = map.current?.bounds();
        if (b) api.ridView(b).catch(() => undefined);
      }
      if (zoom < WORLD_ZOOM) return;
      const hit = world.regions.find((r) => lon >= r.bounds[0] && lat >= r.bounds[1] && lon <= r.bounds[2] && lat <= r.bounds[3]);
      if (hit && hit.id !== region?.region.id) loadRegion(hit.id);
    },
    [world, region, loadRegion],
  );

  const pickRegion = useCallback(
    (id: string | null) => {
      setReplaying(false);
      if (!id) return map.current?.flyTo(20, 10, 1.6);
      const r = world?.regions.find((x) => x.id === id);
      if (!r) return;
      loadRegion(id);
      map.current?.flyTo(r.center.lat, r.center.lon, r.zoom);
    },
    [world, loadRegion],
  );

  const showPlace = useCallback(
    async (id: string, hint?: { lat: number; lon: number; region?: string }) => {
      setPanel({ kind: 'place', id });
      setRoutes([]);
      setFollow(undefined);
      const local = region?.places.find((x) => x.id === id) ?? world?.spaceports.find((x) => x.id === id);
      const target = local ?? hint;
      if (hint?.region && hint.region !== region?.region.id) loadRegion(hint.region);
      if (target) map.current?.flyTo(target.lat, target.lon, local?.kind === 'spaceport' ? 9 : 12);
    },
    [region, world, loadRegion],
  );

  const showFlight = useCallback((id: string) => {
    setPanel({ kind: 'flight', id });
    setRoutes([]);
  }, []);

  const onSearchPick = (r: SearchResult) => {
    if (r.kind === 'region') return pickRegion(r.id);
    if (r.kind === 'flight') {
      if (r.region && r.region !== region?.region.id) loadRegion(r.region);
      showFlight(r.id);
      setFollow(r.id);
      map.current?.flyTo(r.lat, r.lon, 12);
    } else showPlace(r.id, r);
  };

  const openDirections = (patch: Partial<DirectionsState> = {}) => {
    setDir((d) => ({ ...d, ...patch }));
    setPanel({ kind: 'directions' });
    setFollow(undefined);
  };

  useEffect(() => {
    if (panel.kind === 'directions' && routes[selectedRoute]) map.current?.fitPath(routes[selectedRoute].path);
  }, [routes, selectedRoute, panel.kind]);

  const startNav = async (route: Route) => {
    try {
      const res = await api.startFlight({ from: dir.from!, to: dir.to!, vehicle: dir.vehicle, preference: dir.preference, routeId: route.id });
      setRoutes([res.route]);
      setSelectedRoute(0);
      setPanel({ kind: 'nav', flightId: res.flightId, route: res.route });
      setFollow(res.flightId);
      const [lon, lat] = res.route.path[0];
      map.current?.flyTo(lat, lon, 12.5);
    } catch (e) {
      setToast((e as Error).message);
    }
  };

  const endNav = async () => {
    if (panel.kind === 'nav') await api.endFlight(panel.flightId).catch(() => undefined);
    closePanel();
  };

  const onContextMenu = (lat: number, lon: number) => {
    setPin({ lat, lon });
    if (panel.kind !== 'directions' && panel.kind !== 'nav') setPanel({ kind: 'check', lat, lon });
  };

  const toggleWatch = async (id: string, on: boolean) => {
    if (on && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    setWatching((w) => {
      const n = new Set(w);
      if (on) n.add(id); else n.delete(id);
      return n;
    });
  };

  const age = snapshot ? Math.max(0, (Date.now() - snapshot.t) / 1000) : Infinity;
  const freshness = replaying ? 'replay' : conn !== 'live' ? 'offline' : age > 15 ? 'stale' : age > 5 ? 'delayed' : 'live';
  const alerts = snapshot?.alerts ?? [];
  const conformance = snapshot?.conformance ?? [];
  const warningCount = alerts.filter((a) => a.severity === 'warning').length + conformance.length;
  const sourcesLabel = useMemo(() => snapshot?.sources.map((s) => s.label).join(', ') ?? '—', [snapshot?.sources]);
  const aircraftCount = worldView
    ? (snapshot?.global.regions.reduce((n, r) => n + r.aircraft, 0) ?? 0) + (snapshot?.global.rockets.length ?? 0)
    : (snapshot?.tracks.length ?? 0);
  const panelOpen = panel.kind !== 'none';
  const groups = world?.vehicleGroups ?? [];

  if (loadErr) return <div className="fatal">Could not reach the Air Maps server: {loadErr}. Is it running on port 8787?</div>;
  if (!region || !world) return <div className="fatal">Loading Air Maps…</div>;

  const validUntil = region.region.dataValidUntil;
  const expiring = validUntil - Date.now() < 30 * DAY;

  return (
    <div className={`app ${panelOpen ? 'panel-open' : ''}`}>
      <MapView
        ref={map}
        region={region}
        world={world}
        checkPin={pin}
        radar={radar}
        snapshot={snapshot}
        receivedAt={receivedAt}
        layers={layers}
        band={band}
        vehicles={vehicles}
        routes={routes}
        selectedRoute={selectedRoute}
        selectedFlight={panel.kind === 'flight' ? panel.id : undefined}
        selectedPlace={panel.kind === 'place' ? panel.id : undefined}
        followId={follow}
        basemap={basemap}
        units={units}
        onBasemapResolved={setResolvedBasemap}
        onSelectPlace={(id) => showPlace(id)}
        onSelectFlight={showFlight}
        onSelectRoute={setSelectedRoute}
        onSelectRegion={pickRegion}
        onUserPan={() => panel.kind !== 'nav' && setFollow(undefined)}
        onContextMenu={onContextMenu}
        onView={onView}
      />

      <aside className={`panel ${panelOpen ? 'open' : ''}`} aria-hidden={!panelOpen}>
        {panelOpen && (
          <>
            <div className="panel-top">
              {panel.kind === 'directions' && <b>{t('directions')}</b>}
              {panel.kind === 'nav' && <b>Navigation</b>}
              <span />
              {panel.kind !== 'nav' && <button className="icon-btn" aria-label="Close panel" onClick={closePanel}>✕</button>}
            </div>
            {panel.kind === 'place' && (
              <PlacePanel id={panel.id} snapshot={snapshot} units={units} onClose={closePanel} onPlace={(id) => showPlace(id)}
                onDirections={(to) => openDirections({ to })} onDirectionsFrom={(from) => openDirections({ from })} />
            )}
            {panel.kind === 'flight' && (
              <FlightPanel id={panel.id} snapshot={snapshot} region={region} units={units} following={follow === panel.id}
                watching={watching.has(panel.id)} onWatch={(on) => toggleWatch(panel.id, on)}
                onFollow={(on) => setFollow(on ? panel.id : undefined)} onPlace={(id) => showPlace(id)} />
            )}
            {panel.kind === 'directions' && (
              <DirectionsPanel region={region} state={dir} onState={setDir} routes={routes} onRoutes={setRoutes} pin={pin}
                selected={selectedRoute} onSelect={setSelectedRoute} units={units} onStart={startNav}
                onAuthorize={(route) => setPanel({ kind: 'authorize', route, vehicle: route.vehicle })} />
            )}
            {panel.kind === 'nav' && <NavigationPanel flightId={panel.flightId} route={panel.route} snapshot={snapshot} units={units} onEnd={endNav} />}
            {panel.kind === 'alerts' && (
              <AlertsPanel snapshot={snapshot} units={units} onPick={(id, lat, lon) => { showFlight(id); map.current?.flyTo(lat, lon, 13); }} />
            )}
            {panel.kind === 'check' && (
              <CheckPanel lat={panel.lat} lon={panel.lon} units={units} onAuthorize={(vehicle) => setPanel({ kind: 'authorize', lat: panel.lat, lon: panel.lon, vehicle })}>
                  <button className="pill" onClick={() => openDirections({ from: `@${panel.lat.toFixed(4)},${panel.lon.toFixed(4)}` })}>📍 Directions from here</button>
                  <button className="pill" onClick={() => openDirections({ to: `@${panel.lat.toFixed(4)},${panel.lon.toFixed(4)}` })}>Directions to here</button>
              </CheckPanel>
            )}
            {panel.kind === 'authorize' && (
              <AuthorizePanel key={`${panel.lat},${panel.lon},${panel.route?.id}`} lat={panel.lat} lon={panel.lon} route={panel.route} vehicle={panel.vehicle} units={units} />
            )}
            {panel.kind === 'launches' && <LaunchesPanel onPick={(lat, lon) => { setWorldView(false); map.current?.flyTo(lat, lon, 9); }} />}
            {panel.kind === 'sources' && <SourcesPanel snapshot={snapshot} mode={worldView ? undefined : region.region.dataSource} />}
          </>
        )}
      </aside>

      {panel.kind !== 'directions' && panel.kind !== 'nav' && (
        <div className="top-left">
          <SearchBox
            className="main-search card"
            autoFocusKey
            placeholder={t('search')}
            onPick={onSearchPick}
            leading={<span className="brand" title="Air Maps">✈</span>}
            trailing={<button className="icon-btn dir-btn" title={t('directions')} aria-label={t('directions')} onClick={() => openDirections()}>➦</button>}
          />
          <div className="chips" role="group" aria-label={t('showTypes')}>
            {groups.map((g) => {
              const on = g.types.every((x) => vehicles.has(x));
              return (
                <button key={g.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on}
                  onClick={() => {
                    const next = new Set(vehicles);
                    g.types.forEach((x) => (on ? next.delete(x) : next.add(x)));
                    setVehicles(next);
                  }}>
                  <i style={{ background: VEHICLE_COLORS[g.types[0]] }} />{t(`g_${g.id}` as I18nKey) ?? g.label}
                </button>
              );
            })}
            <button className={`chip ${layers.weather ? 'on' : ''}`} onClick={() => setLayers({ ...layers, weather: !layers.weather })}>⛈ {t('weather')}</button>
            <button className={`chip ${layers.radar ? 'on' : ''}`} onClick={() => setLayers({ ...layers, radar: !layers.radar })}>📡 {t('radar')}</button>
            <button className={`chip ${layers.terrain ? 'on' : ''}`} onClick={() => setLayers({ ...layers, terrain: !layers.terrain })}>⛰ {t('terrain')}</button>
            <button className="chip" onClick={() => setPanel({ kind: 'launches' })}>🚀 {t('launches')}</button>
            <button className="chip" onClick={() => setPanel({ kind: 'authorize' })}>📝 {t('myAuth')}</button>
            <button className={`chip ${layers.airspace ? 'on' : ''}`} onClick={() => setLayers({ ...layers, airspace: !layers.airspace })}>⛔ {t('restricted')}</button>
          </div>
        </div>
      )}

      <div className="top-right">
        <RegionPicker world={world} current={worldView ? null : region.region.id} onPick={pickRegion} />
        <button className={`status card ${freshness}`} title={`${t('sources')}: ${sourcesLabel}`} onClick={() => setPanel({ kind: 'sources' })}>
          <span className="dot" />
          <b>{freshness === 'live' ? t('live') : freshness === 'replay' ? t('replay').toUpperCase() : freshness === 'offline' ? (conn === 'connecting' ? 'CONNECTING' : 'RECONNECTING') : freshness.toUpperCase()}</b>
          <span>{aircraftCount} {t('aircraft')}</span>
          {!worldView && <span className="muted">{fmt.clock(snapshot?.t ?? Date.now())}</span>}
        </button>
        <button className={`card alerts-btn ${warningCount ? 'has-warn' : alerts.length ? 'has-adv' : ''}`} onClick={() => setPanel({ kind: 'alerts' })}
          aria-label={`${alerts.length + conformance.length} ${t('alerts')}`}>
          ⚠ {alerts.length + conformance.length}
        </button>
        <button className="card units-btn" onClick={() => { unitsChosen.current = true; setUnits(units === 'aviation' ? 'metric' : 'aviation'); }} title="Toggle units">
          {units === 'aviation' ? 'ft · kt' : 'm · km/h'}
        </button>
        {!worldView && (
          <button className={`card units-btn ${replaying ? 'on' : ''}`} onClick={() => setReplaying((r) => !r)} title={t('replay')}>⏪</button>
        )}
        {snapshot && !worldView && (
          <div className="card wind" title="Surface wind">
            <span style={{ display: 'inline-block', transform: `rotate(${snapshot.weather.wind.fromDeg + 180}deg)` }}>↑</span>
            {snapshot.weather.wind.speedKt} kt
          </div>
        )}
      </div>

      {replaying && !worldView && (
        <ReplayBar region={region.region.id} onSnapshot={setReplaySnap} onClose={() => { setReplaying(false); setReplaySnap(null); }} />
      )}

      <AltitudeFilter band={band} onChange={setBand} units={units} />

      <button className="card tilt-btn" onClick={() => setIs3d(map.current?.toggle3d() ?? false)} aria-label="Toggle 3D view">
        {is3d ? '2D' : '3D'}
      </button>

      <LayersControl layers={layers} onChange={setLayers} basemap={basemap} resolved={resolvedBasemap} onBasemap={setBasemap} />

      {toast && <div className="toast card" role="status">{toast}</div>}

      <div className={`disclaimer ${expiring ? 'expiring' : ''}`}>
        {t('notForNav')} · {worldView ? t('world') : `${region.region.name} · ${region.jurisdiction.authority}`} · {t('dataExpires')} {fmt.date(validUntil)} · {sourcesLabel}
        {' · '}<a href={`/api/export/${region.region.id}.geojson`}>GeoJSON</a>
      </div>
    </div>
  );
}
