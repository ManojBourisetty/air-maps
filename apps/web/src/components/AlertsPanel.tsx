import type { LiveSnapshot } from '@air-maps/core';
import { fmt, type Units } from '../units';

export function AlertsPanel({ snapshot, units, onPick }: { snapshot: LiveSnapshot | null; units: Units; onPick(trackId: string, lat: number, lon: number): void }) {
  const alerts = snapshot?.alerts ?? [];
  const cs = (id: string) => snapshot?.tracks.find((t) => t.id === id)?.callsign ?? id;
  return (
    <div className="panel-body">
      <h2>Traffic alerts</h2>
      <p className="muted small">Predicted losses of separation in the next 60 s (closest point of approach).</p>
      {!alerts.length && <p className="empty">✓ No conflicts predicted</p>}
      <ul className="alert-list">
        {alerts.map((a) => (
          <li key={a.id}>
            <button className={`alert-item ${a.severity}`} onClick={() => onPick(a.a, a.lat, a.lon)}>
              <span className="sev">{a.severity === 'warning' ? '⚠ Warning' : 'ⓘ Advisory'}</span>
              <b>{cs(a.a)} ↔ {cs(a.b)}</b>
              <small>
                in {a.timeToCpaSec}s · {fmt.dist(a.horizontalNm, units)} horizontal · {fmt.alt(a.verticalFt, units)} vertical
              </small>
            </button>
          </li>
        ))}
      </ul>
      <h2>Off-route aircraft</h2>
      <p className="muted small">Conformance monitoring: aircraft that have drifted outside their filed 4-D route (UTM-style).</p>
      {!(snapshot?.conformance.length) && <p className="empty">✓ All flights conforming</p>}
      <ul className="alert-list">
        {(snapshot?.conformance ?? []).map((c) => (
          <li key={c.id}>
            <button className="alert-item conformance" onClick={() => onPick(c.id, c.lat, c.lon)}>
              <span className="sev">⟿ Non-conforming</span>
              <b>{c.callsign}</b>
              <small>{fmt.dist(c.lateralNm, units)} off route · {fmt.alt(c.verticalFt, units)} off altitude</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
