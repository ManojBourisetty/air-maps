import { useEffect, useState } from 'react';
import { api, type LaunchInfo } from '../api';
import { useI18n } from '../i18n';
import { fmt } from '../units';

/** Upcoming rocket launches worldwide (Launch Library 2 in hybrid/live mode, simulated in sim mode). */
export function LaunchesPanel(props: { onPick(lat: number, lon: number): void }) {
  const { t } = useI18n();
  const [data, setData] = useState<{ source: string; launches: LaunchInfo[] } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.launches().then(setData).catch((e) => setErr(e.message));
  }, []);
  const now = Date.now();
  return (
    <div className="panel-body launches-panel">
      <h2>🚀 {t('launches')}</h2>
      {data && <div className="muted small">{t('sources')}: {data.source}</div>}
      {err && <p className="error">{err}</p>}
      {data && data.launches.length === 0 && <p className="muted">No launches in the next 14 days.</p>}
      <ul className="launch-list">
        {data?.launches.map((l) => {
          const dt = l.liftoff - now;
          const when = dt < 0 ? 'In flight / window open' : dt < 3_600_000 ? `T-${Math.round(dt / 60_000)} min` : `${fmt.date(l.liftoff)} ${new Date(l.liftoff).toUTCString().slice(17, 22)} UTC`;
          return (
            <li key={l.id}>
              <button className="link-row" onClick={() => props.onPick(l.lat, l.lon)}>
                <b>{l.vehicle}</b> · {l.mission}
                <div className="muted small">{l.provider ? `${l.provider} · ` : ''}{l.pad}{l.location ? `, ${l.location}` : ''}</div>
                <div className="small">{when} · {l.status}{l.source === 'sim' && <span className="tag sim"> {t('simulated')}</span>}</div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
