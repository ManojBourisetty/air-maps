import { useEffect, useState } from 'react';
import { congestionLabel, type Route, type RoutePreference, type VehicleType } from '@air-maps/core';
import { api, type RegionData } from '../api';
import { fmt, type Units } from '../units';
import { ProfileChart } from './ProfileChart';
import { SearchBox } from './SearchBox';

const VEHICLES: { id: VehicleType; icon: string; label: string }[] = [
  { id: 'evtol', icon: '🛩️', label: 'Air taxi' },
  { id: 'drone', icon: '🛸', label: 'Drone' },
  { id: 'helicopter', icon: '🚁', label: 'Helicopter' },
];
const PREFS: { id: RoutePreference; label: string }[] = [
  { id: 'fastest', label: 'Fastest' },
  { id: 'least-congested', label: 'Least congested' },
  { id: 'quietest', label: 'Quietest' },
  { id: 'efficient', label: 'Most efficient' },
];

export interface DirectionsState {
  from?: string;
  to?: string;
  vehicle: VehicleType;
  preference: RoutePreference;
  departIn: number; // minutes from now
}

export function DirectionsPanel(props: {
  region: RegionData;
  state: DirectionsState;
  onState(s: DirectionsState): void;
  routes: Route[];
  onRoutes(r: Route[]): void;
  selected: number;
  onSelect(i: number): void;
  units: Units;
  onStart(route: Route): void;
}) {
  const { state, routes } = props;
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const placeName = (id?: string) => props.region.places.find((p) => p.id === id)?.name ?? '';

  useEffect(() => {
    if (!state.from || !state.to) return props.onRoutes([]);
    let cancelled = false;
    setLoading(true);
    setErr('');
    api
      .routes({ from: state.from, to: state.to, vehicle: state.vehicle, preference: state.preference, departAt: state.departIn ? Date.now() + state.departIn * 60_000 : undefined })
      .then((r) => !cancelled && (props.onRoutes(r), props.onSelect(0)))
      .catch((e) => !cancelled && (setErr(e.message), props.onRoutes([])))
      .finally(() => !cancelled && setLoading(false));
    return () => void (cancelled = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.from, state.to, state.vehicle, state.preference, state.departIn]);

  const r = routes[props.selected];

  return (
    <div className="panel-body directions">
      <div className="vehicle-tabs" role="tablist">
        {VEHICLES.map((v) => (
          <button key={v.id} role="tab" aria-selected={state.vehicle === v.id} className={state.vehicle === v.id ? 'on' : ''}
            onClick={() => props.onState({ ...state, vehicle: v.id })}>
            <span>{v.icon}</span>{v.label}
          </button>
        ))}
      </div>

      <div className="od">
        <div className="od-dots"><i className="o" /><i className="line" /><i className="d" /></div>
        <div className="od-inputs">
          <SearchBox placesOnly placeholder="Choose starting vertiport" value={placeName(state.from)} onPick={(x) => props.onState({ ...state, from: x.id })} />
          <SearchBox placesOnly placeholder="Choose destination" value={placeName(state.to)} onPick={(x) => props.onState({ ...state, to: x.id })} />
        </div>
        <button className="icon-btn swap" aria-label="Swap origin and destination" onClick={() => props.onState({ ...state, from: state.to, to: state.from })}>⇅</button>
      </div>

      <div className="opts">
        <select value={state.departIn} onChange={(e) => props.onState({ ...state, departIn: Number(e.target.value) })} aria-label="Departure time">
          <option value={0}>Leave now</option>
          <option value={15}>Leave in 15 min</option>
          <option value={30}>Leave in 30 min</option>
          <option value={60}>Leave in 1 hour</option>
        </select>
        <select value={state.preference} onChange={(e) => props.onState({ ...state, preference: e.target.value as RoutePreference })} aria-label="Route preference">
          {PREFS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </div>

      {loading && <div className="loading-bar" />}
      {err && <p className="error">{err}</p>}
      {!state.from || !state.to ? <p className="muted small hint">Pick two vertiports or airports — or click one on the map.</p> : null}

      <ul className="route-options">
        {routes.map((rt, i) => (
          <li key={rt.id}>
            <button className={`route-opt ${i === props.selected ? 'on' : ''}`} onClick={() => props.onSelect(i)}>
              <div className="ro-main">
                <b className={rt.congestion > 0.7 ? 'late' : 'ok'}>{fmt.duration(rt.durationSec)}</b>
                <span>{fmt.dist(rt.distanceNm, props.units)}</span>
              </div>
              <div className="ro-sub">
                {rt.label} · via {rt.legs.slice(0, 3).map((l) => l.corridorName).join(', ')}{rt.legs.length > 3 ? '…' : ''}
              </div>
              <div className="ro-tags">
                <span className={`tag load-${congestionLabel(rt.congestion).toLowerCase()}`}>{congestionLabel(rt.congestion)} traffic</span>
                <span className="tag">⚡ {Math.round(rt.energyPct)}%</span>
                <span className="tag">↑ {fmt.alt(rt.maxAltFt, props.units)}</span>
                {rt.warnings.map((w) => <span key={w.code} className="tag warn" title={w.message}>⚠ {w.code.replace('-', ' ')}</span>)}
              </div>
              <div className="ro-time">Arrive {fmt.clock(rt.arriveAt)}</div>
            </button>
          </li>
        ))}
      </ul>

      {r && (
        <>
          <button className="pill primary start" onClick={() => props.onStart(r)}>▲ Start</button>
          <section>
            <h3>Vertical profile</h3>
            <ProfileChart profile={r.profile} units={props.units} />
          </section>
          {r.warnings.length > 0 && (
            <section>
              {r.warnings.map((w) => <div key={w.code} className="alert-banner advisory">⚠ {w.message}</div>)}
            </section>
          )}
          {r.arrivalSlot && (
            <section>
              <h3>Arrival slot</h3>
              <div className="row-between">
                <span>{fmt.clock(r.arrivalSlot.start)}–{fmt.clock(r.arrivalSlot.end)}</span>
                <span className={r.arrivalSlot.booked >= r.arrivalSlot.capacity ? 'error' : ''}>
                  {r.arrivalSlot.capacity - r.arrivalSlot.booked} of {r.arrivalSlot.capacity} free
                </span>
              </div>
              <small className="muted">Starting navigation reserves a slot automatically.</small>
            </section>
          )}
          <section>
            <h3>Steps</h3>
            <ol className="steps">
              {r.legs.map((l, i) => (
                <li key={i}>
                  <div>{l.instruction}</div>
                  <small className="muted">{fmt.dist(l.distanceNm, props.units)} · {fmt.duration(l.durationSec)} · {fmt.alt(l.layerFt, props.units)} · {congestionLabel(l.congestion)}</small>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
