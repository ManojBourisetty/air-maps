import type { LiveSnapshot } from '@air-maps/core';
import { useI18n } from '../i18n';

const DOT: Record<string, string> = { ok: '🟢', degraded: '🟠', offline: '🔴' };

/** Where every layer comes from, whether it is live, and why it is not (rate limit, outage, no key). */
export function SourcesPanel(props: { snapshot: LiveSnapshot | null; mode?: string }) {
  const { t } = useI18n();
  const sources = props.snapshot?.sources ?? [];
  return (
    <div className="panel-body sources-panel">
      <h2>{t('sources')}</h2>
      <ul className="source-list">
        {sources.map((s) => (
          <li key={s.id}>
            <div className="row-between">
              <span>{DOT[s.status] ?? '⚪'} <b>{s.label}</b></span>
              {s.tracks > 0 && <span className="muted small">{s.tracks} {t('aircraft')}</span>}
            </div>
            {s.detail && <div className="muted small">{s.detail}</div>}
          </li>
        ))}
      </ul>
      {props.mode && (
        <section>
          <h3>Static map data</h3>
          <p className="small">{props.mode}</p>
        </section>
      )}
      <section>
        <h3>What is real and what is simulated</h3>
        <ul className="small reasons">
          <li>Airports, heliports, hospital helipads, spaceports and launch schedules come from public datasets (OurAirports, Launch Library 2).</li>
          <li>Airliner, business-jet, light-aircraft and helicopter positions are live ADS-B when a feed is reachable; otherwise they are simulated and labelled.</li>
          <li>Air taxis, delivery drones and flying cars are simulated: there is no public live feed for them yet.</li>
          <li>Vertiports marked “{t('proposed')}” and their corridors are planning concepts, not published airspace.</li>
        </ul>
      </section>
    </div>
  );
}
