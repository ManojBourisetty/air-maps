import { segmentIntersectsPolygon, type LiveSnapshot, type Route } from '@air-maps/core';
import { fmt, type Units } from '../units';
import { ProfileChart } from './ProfileChart';

/** Turn-by-turn (climb-by-climb) guidance for the user's own flight. */
export function NavigationPanel(props: { flightId: string; route: Route; snapshot: LiveSnapshot | null; units: Units; onEnd(): void }) {
  const { route } = props;
  const t = props.snapshot?.tracks.find((x) => x.id === props.flightId);
  const progress = t?.progress ?? (t ? 0 : 1);
  const done = !t || progress >= 0.999;
  const flown = progress * route.distanceNm;

  let acc = 0;
  let legIdx = route.legs.length - 1;
  for (let i = 0; i < route.legs.length; i++) {
    acc += route.legs[i].distanceNm;
    if (flown < acc) { legIdx = i; break; }
  }
  const leg = route.legs[legIdx];
  const next = route.legs[legIdx + 1];
  const toNext = Math.max(0, acc - flown);
  const remainingSec = route.durationSec * (1 - progress);

  // Weather ahead? Check remaining path against live storm cells (shared core geometry).
  const cells = props.snapshot?.weather.cells ?? [];
  const ahead = route.path.slice(Math.max(0, Math.floor(progress * (route.path.length - 1))));
  const weatherAhead = cells.some((c) => ahead.some((p, i) => i > 0 && segmentIntersectsPolygon({ lon: ahead[i - 1][0], lat: ahead[i - 1][1] }, { lon: p[0], lat: p[1] }, c.polygon)));
  const alerts = t ? props.snapshot?.alerts.filter((a) => a.a === t.id || a.b === t.id) ?? [] : [];
  const cs = (id: string) => props.snapshot?.tracks.find((x) => x.id === id)?.callsign ?? id;

  return (
    <div className="panel-body nav">
      <div className="nav-banner">
        {done ? (
          <><div className="nav-arrow">✓</div><div><b>You have arrived</b><small>Landing complete</small></div></>
        ) : (
          <>
            <div className="nav-arrow">{t && t.verticalRateFpm > 100 ? '↗' : t && t.verticalRateFpm < -100 ? '↘' : '↑'}</div>
            <div>
              <b>{next ? `In ${fmt.dist(toNext, props.units)}: ${next.instruction.replace(/^At [^:]+: /, '')}` : leg.instruction.replace(/^.*then /, 'Then ')}</b>
              <small>Now: {leg.corridorName} at {fmt.alt(leg.layerFt, props.units)}</small>
            </div>
          </>
        )}
      </div>

      {alerts.map((a) => (
        <div key={a.id} className={`alert-banner ${a.severity}`}>
          ⚠ TRAFFIC: {cs(a.a === t!.id ? a.b : a.a)} · {fmt.dist(a.horizontalNm, props.units)} · {fmt.alt(a.verticalFt, props.units)} vertical in {a.timeToCpaSec}s — maintain separation
        </div>
      ))}
      {weatherAhead && !done && <div className="alert-banner advisory">⛈ Weather cell ahead on your route — expect a reroute from operations</div>}

      <div className="stat-grid">
        <div><small>Arrive</small><b>{fmt.clock(Date.now() + remainingSec * 1000)}</b></div>
        <div><small>Remaining</small><b>{fmt.duration(remainingSec)}</b></div>
        <div><small>Distance</small><b>{fmt.dist(route.distanceNm - flown, props.units)}</b></div>
        <div><small>Altitude</small><b>{t ? fmt.alt(t.altFt, props.units) : '—'}</b><small>target {fmt.alt(leg.layerFt, props.units)}</small></div>
      </div>
      <ProfileChart profile={route.profile} units={props.units} progress={progress} />
      <button className="pill danger start" onClick={props.onEnd}>{done ? 'Close' : 'End navigation'}</button>
      <p className="muted small">Simulated flight. Guidance is advisory — follow ATC and your operator's procedures.</p>
    </div>
  );
}
