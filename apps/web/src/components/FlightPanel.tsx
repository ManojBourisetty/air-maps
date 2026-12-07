import type { LiveSnapshot } from '@air-maps/core';
import type { RegionData } from '../api';
import { fmt, VEHICLE_COLORS, VEHICLE_LABEL, type Units } from '../units';

const TRUST: Record<string, string> = {
  authenticated: 'Authenticated (UTM)',
  cooperative: 'Cooperative (ADS-B)',
  unverified: 'Unverified',
  simulated: 'Simulated',
};

export function FlightPanel(props: {
  id: string;
  snapshot: LiveSnapshot | null;
  region: RegionData;
  units: Units;
  following: boolean;
  watching: boolean;
  onWatch(on: boolean): void;
  onFollow(on: boolean): void;
  onPlace(id: string): void;
}) {
  const t = props.snapshot?.tracks.find((x) => x.id === props.id) ?? props.snapshot?.global.rockets.find((x) => x.id === props.id);
  if (!t) {
    return (
      <div className="panel-body">
        <h2>Flight ended</h2>
        <p className="muted">This aircraft has landed or left the coverage area.</p>
      </div>
    );
  }
  const name = (id?: string) => props.region.places.find((p) => p.id === id || p.code === id);
  const o = name(t.origin);
  const d = name(t.destination);
  const age = Math.max(0, (Date.now() - t.updatedAt) / 1000);
  const alerts = props.snapshot?.alerts.filter((a) => a.a === t.id || a.b === t.id) ?? [];

  return (
    <div className="panel-body">
      <div className="flight-head">
        <span className="vehicle-dot" style={{ background: VEHICLE_COLORS[t.vehicle] }} />
        <div>
          <h2>{t.callsign}</h2>
          <div className="muted">{VEHICLE_LABEL[t.vehicle]}{t.layerFt ? ` · on ${fmt.alt(t.layerFt, props.units)} layer` : ''}</div>
        </div>
      </div>

      <div className="route-line">
        <button className="link" disabled={!o} onClick={() => o && props.onPlace(o.id)}>{o?.code ?? t.origin ?? '—'}</button>
        <div className="progress"><div style={{ width: `${(t.progress ?? 0) * 100}%` }} /></div>
        <button className="link" disabled={!d} onClick={() => d && props.onPlace(d.id)}>{d?.code ?? t.destination ?? '—'}</button>
      </div>
      <div className="row-between muted small"><span>{o?.name ?? ''}</span><span>{d?.name ?? ''}</span></div>

      {alerts.map((a) => (
        <div key={a.id} className={`alert-banner ${a.severity}`}>
          ⚠ Traffic {a.severity}: {props.snapshot?.tracks.find((x) => x.id === (a.a === t.id ? a.b : a.a))?.callsign} — {fmt.dist(a.horizontalNm, props.units)}, {fmt.alt(a.verticalFt, props.units)} vertical in {a.timeToCpaSec}s
        </div>
      ))}

      <div className="stat-grid">
        <div><small>Altitude</small><b>{fmt.alt(t.altFt, props.units)}</b></div>
        <div><small>Ground speed</small><b>{fmt.speed(t.groundSpeedKt, props.units)}</b></div>
        <div><small>Vertical</small><b>{fmt.vs(t.verticalRateFpm, props.units)}</b></div>
        <div><small>Track</small><b>{fmt.heading(t.headingDeg)}</b></div>
      </div>

      <div className="actions">
        <button className={`pill ${props.following ? 'primary' : ''}`} onClick={() => props.onFollow(!props.following)}>
          {props.following ? '◉ Following' : '◎ Follow'}
        </button>
        {t.vehicle !== 'rocket' && (
          <button className={`pill ${props.watching ? 'primary' : ''}`} onClick={() => props.onWatch(!props.watching)}
            title="Browser notification when this flight lands">
            {props.watching ? '🔔 Watching' : '🔕 Notify on arrival'}
          </button>
        )}
      </div>

      <section>
        <h3>Data</h3>
        <dl className="facts">
          <dt>Source</dt><dd>{t.source.toUpperCase()}</dd>
          <dt>Trust</dt><dd>{TRUST[t.trust]}</dd>
          <dt>Data age</dt><dd className={age > 15 ? 'error' : ''}>{age.toFixed(1)} s</dd>
          {t.onRoad && <><dt>Mode</dt><dd>Driving on roads</dd></>}
          {t.region && <><dt>Region</dt><dd>{t.region}</dd></>}
          {t.corridor && <><dt>Corridor</dt><dd>{props.region.corridors.find((c) => c.key === t.corridor)?.name}</dd></>}
        </dl>
      </section>
    </div>
  );
}
