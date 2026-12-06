import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Route, SearchResult } from '@air-maps/core';
import { api, useLiveFeed, type RegionData } from './api';
import { AlertsPanel } from './components/AlertsPanel';
import { AltitudeFilter } from './components/AltitudeFilter';
import { DirectionsPanel, type DirectionsState } from './components/DirectionsPanel';
import { FlightPanel } from './components/FlightPanel';
import { LayersControl } from './components/LayersControl';
import { NavigationPanel } from './components/NavigationPanel';
import { PlacePanel } from './components/PlacePanel';
import { SearchBox } from './components/SearchBox';
import { MapView, type Basemap, type Layers, type MapHandle } from './map/MapView';
import { VEHICLE_COLORS, type Units } from './units';

type Panel =
  | { kind: 'none' }
  | { kind: 'place'; id: string }
  | { kind: 'flight'; id: string }
  | { kind: 'directions' }
  | { kind: 'nav'; flightId: string; route: Route }
  | { kind: 'alerts' };

const CHIPS = [
  { id: 'evtol', label: 'Air taxis' },
  { id: 'drone', label: 'Drones' },
  { id: 'helicopter', label: 'Helicopters' },
  { id: 'airliner', label: 'Airliners' },
];

function readUrlPlace() {
  return new URLSearchParams(location.search).get('place') ?? undefined;
}

export function App() {
  const [region, setRegion] = useState<RegionData | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const { snapshot, state: conn, receivedAt } = useLiveFeed();
  const [panel, setPanel] = useState<Panel>(() => {
    const p = readUrlPlace();
    return p ? { kind: 'place', id: p } : { kind: 'none' };
  });
  const [layers, setLayers] = useState<Layers>({ traffic: true, congestion: true, airspace: true, weather: true, places: true });
  const [band, setBand] = useState<[number, number]>([0, 45000]);
  const [vehicles, setVehicles] = useState(new Set(CHIPS.map((c) => c.id)));
  const [basemap, setBasemap] = useState<Basemap>('auto');
  const [resolvedBasemap, setResolvedBasemap] = useState<'online' | 'offline'>();
  const [units, setUnits] = useState<Units>('aviation');
  const [routes, setRoutes] = useState<Route[]>([]);
  const [selectedRoute, setSelectedRoute] = useState(0);
  const [dir, setDir] = useState<DirectionsState>({ vehicle: 'evtol', preference: 'fastest', departIn: 0 });
  const [follow, setFollow] = useState<string>();
  const [is3d, setIs3d] = useState(false);
  const [, setClock] = useState(0);
  const map = useRef<MapHandle>(null);

  useEffect(() => {
    api.region().then(setRegion).catch((e) => setLoadErr(e.message));
  }, []);

  // Deep link (?place=SFD): centre the map on the place once the map exists.
  useEffect(() => {
    const id = readUrlPlace();
    const p = region?.places.find((x) => x.id === id);
    if (p) setTimeout(() => map.current?.flyTo(p.lat, p.lon, 12), 300);
  }, [region]);

  // Re-render every second so "data age" stays honest even if the feed stalls (gap B3).
  useEffect(() => {
    const id = setInterval(() => setClock((c) => c + 1), 1000);
    return () => clearInterval(id);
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
    history.replaceState(null, '', url);
  }, [panel]);

  const closePanel = useCallback(() => {
    setPanel({ kind: 'none' });
    setRoutes([]);
    setFollow(undefined);
  }, []);

  const showPlace = useCallback(
    (id: string) => {
      const p = region?.places.find((x) => x.id === id);
      setPanel({ kind: 'place', id });
      setRoutes([]);
      setFollow(undefined);
      if (p) map.current?.flyTo(p.lat, p.lon, 12);
    },
    [region],
  );

  const showFlight = useCallback((id: string) => {
    setPanel({ kind: 'flight', id });
    setRoutes([]);
  }, []);

  const onSearchPick = (r: SearchResult) => {
    if (r.kind === 'flight') {
      showFlight(r.id);
      setFollow(r.id);
      map.current?.flyTo(r.lat, r.lon, 12);
    } else showPlace(r.id);
  };

  const openDirections = (patch: Partial<DirectionsState> = {}) => {
    setDir((d) => ({ ...d, ...patch }));
    setPanel({ kind: 'directions' });
    setFollow(undefined);
  };

  // Fit the map to a freshly selected route.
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
      alert((e as Error).message);
    }
  };

  const endNav = async () => {
    if (panel.kind === 'nav') await api.endFlight(panel.flightId).catch(() => undefined);
    closePanel();
  };

  const age = snapshot ? Math.max(0, (Date.now() - snapshot.t) / 1000) : Infinity;
  const freshness = conn !== 'live' ? 'offline' : age > 15 ? 'stale' : age > 5 ? 'delayed' : 'live';
  const alerts = snapshot?.alerts ?? [];
  const warningCount = alerts.filter((a) => a.severity === 'warning').length;
  const sourcesLabel = useMemo(() => snapshot?.sources.map((s) => s.label).join(', ') ?? '—', [snapshot?.sources]);
  const panelOpen = panel.kind !== 'none';

  if (loadErr) return <div className="fatal">Could not reach the Air Maps server: {loadErr}. Is it running on port 8787?</div>;
  if (!region) return <div className="fatal">Loading Air Maps…</div>;

  return (
    <div className={`app ${panelOpen ? 'panel-open' : ''}`}>
      <MapView
        ref={map}
        region={region}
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
        onSelectPlace={showPlace}
        onSelectFlight={showFlight}
        onSelectRoute={setSelectedRoute}
        onUserPan={() => panel.kind !== 'nav' && setFollow(undefined)}
      />

      {/* Side panel */}
      <aside className={`panel ${panelOpen ? 'open' : ''}`} aria-hidden={!panelOpen}>
        {panelOpen && (
          <>
            <div className="panel-top">
              {panel.kind === 'directions' && <b>Directions</b>}
              {panel.kind === 'nav' && <b>Navigation</b>}
              <span />
              {panel.kind !== 'nav' && <button className="icon-btn" aria-label="Close panel" onClick={closePanel}>✕</button>}
            </div>
            {panel.kind === 'place' && (
              <PlacePanel id={panel.id} snapshot={snapshot} units={units} onClose={closePanel} onPlace={showPlace}
                onDirections={(to) => openDirections({ to })} onDirectionsFrom={(from) => openDirections({ from })} />
            )}
            {panel.kind === 'flight' && (
              <FlightPanel id={panel.id} snapshot={snapshot} region={region} units={units} following={follow === panel.id}
                onFollow={(on) => setFollow(on ? panel.id : undefined)} onPlace={showPlace} />
            )}
            {panel.kind === 'directions' && (
              <DirectionsPanel region={region} state={dir} onState={setDir} routes={routes} onRoutes={setRoutes}
                selected={selectedRoute} onSelect={setSelectedRoute} units={units} onStart={startNav} />
            )}
            {panel.kind === 'nav' && <NavigationPanel flightId={panel.flightId} route={panel.route} snapshot={snapshot} units={units} onEnd={endNav} />}
            {panel.kind === 'alerts' && (
              <AlertsPanel snapshot={snapshot} units={units} onPick={(id, lat, lon) => { showFlight(id); map.current?.flyTo(lat, lon, 13); }} />
            )}
          </>
        )}
      </aside>

      {/* Top-left: search + chips */}
      {panel.kind !== 'directions' && panel.kind !== 'nav' && (
        <div className="top-left">
          <SearchBox
            className="main-search card"
            autoFocusKey
            placeholder="Search vertiports, airports, flights"
            onPick={onSearchPick}
            leading={<span className="brand" title="Air Maps">✈</span>}
            trailing={<button className="icon-btn dir-btn" title="Directions" aria-label="Directions" onClick={() => openDirections()}>➦</button>}
          />
          <div className="chips" role="group" aria-label="Show aircraft types">
            {CHIPS.map((c) => (
              <button key={c.id} className={`chip ${vehicles.has(c.id) ? 'on' : ''}`} aria-pressed={vehicles.has(c.id)}
                onClick={() => {
                  const next = new Set(vehicles);
                  if (next.has(c.id)) next.delete(c.id); else next.add(c.id);
                  setVehicles(next);
                }}>
                <i style={{ background: VEHICLE_COLORS[c.id] }} />{c.label}
              </button>
            ))}
            <button className={`chip ${layers.weather ? 'on' : ''}`} onClick={() => setLayers({ ...layers, weather: !layers.weather })}>⛈ Weather</button>
            <button className={`chip ${layers.airspace ? 'on' : ''}`} onClick={() => setLayers({ ...layers, airspace: !layers.airspace })}>⛔ Restricted</button>
          </div>
        </div>
      )}

      {/* Top-right: status */}
      <div className="top-right">
        <div className={`status card ${freshness}`} title={`Sources: ${sourcesLabel}`}>
          <span className="dot" />
          <b>{freshness === 'live' ? 'LIVE' : freshness === 'offline' ? (conn === 'connecting' ? 'CONNECTING' : 'RECONNECTING') : freshness.toUpperCase()}</b>
          <span>{snapshot?.tracks.length ?? 0} aircraft</span>
          <span className="muted">{Number.isFinite(age) ? `${age.toFixed(0)}s` : '—'}</span>
        </div>
        <button className={`card alerts-btn ${warningCount ? 'has-warn' : alerts.length ? 'has-adv' : ''}`} onClick={() => setPanel({ kind: 'alerts' })}
          aria-label={`${alerts.length} traffic alerts`}>
          ⚠ {alerts.length}
        </button>
        <button className="card units-btn" onClick={() => setUnits(units === 'aviation' ? 'metric' : 'aviation')} title="Toggle units">
          {units === 'aviation' ? 'ft · kt' : 'm · km/h'}
        </button>
        {snapshot && (
          <div className="card wind" title="Surface wind">
            <span style={{ display: 'inline-block', transform: `rotate(${snapshot.weather.wind.fromDeg + 180}deg)` }}>↑</span>
            {snapshot.weather.wind.speedKt} kt
          </div>
        )}
      </div>

      <AltitudeFilter band={band} onChange={setBand} units={units} />

      <button className="card tilt-btn" onClick={() => setIs3d(map.current?.toggle3d() ?? false)} aria-label="Toggle 3D view">
        {is3d ? '2D' : '3D'}
      </button>

      <LayersControl layers={layers} onChange={setLayers} basemap={basemap} resolved={resolvedBasemap} onBasemap={setBasemap} />

      <div className="disclaimer">
        Situational awareness only — <b>not for navigation</b> · Sources: {sourcesLabel} · Demo airspace for {region.region.name}
      </div>
    </div>
  );
}
