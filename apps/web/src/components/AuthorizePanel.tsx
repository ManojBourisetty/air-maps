import { useEffect, useState } from 'react';
import type { AuthorizationRecord, AuthorizationStatus, Route, VehicleType } from '@air-maps/core';
import { api } from '../api';
import { useI18n } from '../i18n';
import { fmt, VEHICLE_EMOJI, VEHICLE_LABEL, type Units } from '../units';

const STATUS: Record<AuthorizationStatus, { icon: string; label: string; cls: string }> = {
  'not-required': { icon: '✅', label: 'No authorization needed — flight recorded', cls: 'ok' },
  accepted: { icon: '✅', label: 'Accepted by the UTM network', cls: 'ok' },
  handoff: { icon: '📝', label: 'Submit to the national authority', cls: 'auth' },
  conflict: { icon: '⚠️', label: 'Conflicts with another operation', cls: 'caution' },
  prohibited: { icon: '⛔', label: 'Prohibited — cannot be authorized', cls: 'prohibited' },
  cancelled: { icon: '✖', label: 'Cancelled', cls: 'muted' },
  error: { icon: '⚠️', label: 'Could not complete', cls: 'caution' },
};
const VEHICLES: VehicleType[] = ['drone', 'evtol', 'helicopter', 'flying-car', 'light', 'balloon', 'glider'];
const OP_KEY = 'air-maps.operator';

/**
 * Flight authorization (gap M17): pre-check → ASTM F3548 UTM network (if configured) → hand-off to the national portal
 * with a prefilled application. Works for a point/area (from "Can I fly here?") or a planned route.
 */
export function AuthorizePanel(props: { lat?: number; lon?: number; route?: Route; vehicle?: VehicleType; units: Units; onShow?(lat: number, lon: number): void }) {
  const { t } = useI18n();
  const saved = JSON.parse(localStorage.getItem(OP_KEY) ?? '{}');
  const [vehicle, setVehicle] = useState<VehicleType>(props.vehicle ?? 'drone');
  const [name, setName] = useState<string>(saved.name ?? '');
  const [registration, setRegistration] = useState<string>(saved.registration ?? '');
  const [pilotId, setPilotId] = useState<string>(saved.pilotId ?? '');
  const [radiusNm, setRadiusNm] = useState(0.25);
  const [ceilingFt, setCeilingFt] = useState(200);
  const [startIn, setStartIn] = useState(30);
  const [duration, setDuration] = useState(30);
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<AuthorizationRecord | null>(null);
  const [mine, setMine] = useState<AuthorizationRecord[]>([]);
  const [utm, setUtm] = useState('');

  const refresh = () => api.authorizations().then((r) => { setMine(r.authorizations); setUtm(r.utm); }).catch(() => undefined);
  useEffect(() => void refresh(), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    localStorage.setItem(OP_KEY, JSON.stringify({ name, registration, pilotId }));
    const start = Date.now() + startIn * 60_000;
    try {
      const rec = await api.fileAuthorization({
        vehicle,
        operator: { name, registration, pilotId: pilotId || undefined },
        purpose: purpose || undefined,
        ...(props.route ? { route: props.route } : { area: { lat: props.lat!, lon: props.lon!, radiusNm, ceilingFt, start, end: start + duration * 60_000 } }),
      });
      setResult(rec);
      refresh();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      const rec = await api.cancelAuthorization(id);
      if (result?.id === id) setResult(rec);
      refresh();
    } catch (x) {
      setErr((x as Error).message);
    }
  };

  return (
    <div className="panel-body authorize-panel">
      <h2>{t('authorize')}</h2>
      <div className="muted small">
        {props.route ? `${props.route.label} · ${VEHICLE_LABEL[props.route.vehicle]} · ${fmt.dist(props.route.distanceNm, props.units)}` : `${props.lat?.toFixed(4)}, ${props.lon?.toFixed(4)}`}
        {utm && <> · UTM: {utm}</>}
      </div>
      <form onSubmit={submit} className="auth-form">
        {!props.route && (
          <div className="vehicle-tabs wrap" role="tablist">
            {VEHICLES.map((id) => (
              <button type="button" key={id} role="tab" aria-selected={vehicle === id} className={vehicle === id ? 'on' : ''} onClick={() => setVehicle(id)}>
                <span>{VEHICLE_EMOJI[id]}</span>{VEHICLE_LABEL[id]}
              </button>
            ))}
          </div>
        )}
        <label>Operator / pilot name<input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
        <label>Aircraft registration / operator ID<input required value={registration} onChange={(e) => setRegistration(e.target.value)} placeholder="e.g. FA3XXXXXXX, GBR-OP-…" /></label>
        <label>Remote pilot ID (optional)<input value={pilotId} onChange={(e) => setPilotId(e.target.value)} /></label>
        {!props.route && (
          <div className="grid2">
            <label>Radius<select value={radiusNm} onChange={(e) => setRadiusNm(Number(e.target.value))}>
              {[0.1, 0.25, 0.5, 1, 2].map((r) => <option key={r} value={r}>{fmt.dist(r, props.units)}</option>)}
            </select></label>
            <label>Max altitude<select value={ceilingFt} onChange={(e) => setCeilingFt(Number(e.target.value))}>
              {[100, 200, 300, 400, 1000, 2500].map((a) => <option key={a} value={a}>{fmt.alt(a, props.units)} AGL</option>)}
            </select></label>
            <label>Start in<select value={startIn} onChange={(e) => setStartIn(Number(e.target.value))}>
              {[5, 15, 30, 60, 120, 1440].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : m === 1440 ? '24 h' : `${m / 60} h`}</option>)}
            </select></label>
            <label>Duration<select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[15, 30, 60, 120, 240].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}
            </select></label>
          </div>
        )}
        <label>Purpose (optional)<input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Survey, photography, delivery…" /></label>
        <button className="primary" disabled={busy}>{busy ? 'Filing…' : t('authorize')}</button>
      </form>
      {err && <p className="error">{err}</p>}
      {result && <AuthResult rec={result} onCancel={cancel} />}
      <section>
        <h3>{t('myAuth')}</h3>
        {mine.length === 0 && <p className="muted small">None yet.</p>}
        <ul className="auth-list">
          {mine.map((a) => {
            const s = STATUS[a.status];
            const v = a.request.volumes[0];
            return (
              <li key={a.id}>
                <button className="link" onClick={() => setResult(a)}>
                  {s.icon} {VEHICLE_LABEL[a.request.vehicle]} · {fmt.date(v.start)} {fmt.clock(v.start)} · {s.label}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      <p className="muted small">
        Air Maps checks the rules, coordinates through an ASTM F3548 UTM network when one is configured, and otherwise prepares your
        application for the official portal. Approval is only valid when issued by the authority or an accredited USS.
      </p>
    </div>
  );
}

function AuthResult({ rec, onCancel }: { rec: AuthorizationRecord; onCancel(id: string): void }) {
  const s = STATUS[rec.status];
  const [copied, setCopied] = useState(false);
  const active = rec.status === 'accepted' || rec.status === 'not-required' || rec.status === 'handoff';
  return (
    <section className="auth-result">
      <div className={`verdict verdict-${s.cls}`}><span>{s.icon}</span><b>{s.label}</b></div>
      {rec.reasons.length > 0 && <ul className="reasons">{rec.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>}
      <ol className="steps">
        {rec.steps.map((st, i) => (
          <li key={i}><b>{st.provider}</b> — {st.detail}{st.reference && <> · <code>{st.reference}</code></>}</li>
        ))}
      </ol>
      {rec.portal && rec.status === 'handoff' && (
        <a className="primary link-btn" href={rec.portal.url} target="_blank" rel="noreferrer">Open {rec.portal.name} ↗</a>
      )}
      {rec.application && (
        <details>
          <summary>Prefilled application</summary>
          <pre className="application">{rec.application}</pre>
          <button className="pill" onClick={() => navigator.clipboard?.writeText(rec.application!).then(() => setCopied(true))}>{copied ? 'Copied ✓' : 'Copy'}</button>
        </details>
      )}
      <div className="muted small">Reference {rec.id}</div>
      {active && <button className="pill danger" onClick={() => onCancel(rec.id)}>Cancel authorization</button>}
    </section>
  );
}
