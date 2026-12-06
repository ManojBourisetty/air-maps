import { useEffect, useState } from 'react';
import type { FlyCheck, VehicleType } from '@air-maps/core';
import { api } from '../api';
import { useI18n } from '../i18n';
import { fmt, VEHICLE_EMOJI, VEHICLE_LABEL, type Units } from '../units';

const VERDICT: Record<FlyCheck['verdict'], { icon: string; label: string; cls: string }> = {
  ok: { icon: '✅', label: 'Clear to fly (within the rules)', cls: 'ok' },
  caution: { icon: '⚠️', label: 'Fly with caution', cls: 'caution' },
  authorization: { icon: '📝', label: 'Authorization required', cls: 'auth' },
  prohibited: { icon: '⛔', label: 'Flight prohibited', cls: 'prohibited' },
};
const VEHICLES: VehicleType[] = ['drone', 'evtol', 'helicopter', 'flying-car', 'light', 'balloon', 'glider'];
const ALTS = [100, 200, 400, 1000, 2500, 5000];

/** "Can I fly here?" (gap M7) — B4UFLY/Drone Assist-style check for any point on Earth and any vehicle. */
export function CheckPanel(props: { lat: number; lon: number; units: Units; children?: React.ReactNode; onAuthorize?(vehicle: VehicleType): void }) {
  const { t } = useI18n();
  const [vehicle, setVehicle] = useState<VehicleType>('drone');
  const [alt, setAlt] = useState(200);
  const [res, setRes] = useState<FlyCheck | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setErr('');
    api.check(props.lat, props.lon, alt, vehicle).then(setRes).catch((e) => setErr(e.message));
  }, [props.lat, props.lon, alt, vehicle]);

  const v = res && VERDICT[res.verdict];
  return (
    <div className="panel-body check-panel">
      <h2>{t('canIFly')}</h2>
      <div className="muted small">
        {props.lat.toFixed(4)}, {props.lon.toFixed(4)}
        {res?.groundElevationFt !== undefined && <> · {t('groundElev')} {fmt.alt(res.groundElevationFt, props.units)} MSL</>}
      </div>
      <div className="actions">{props.children}</div>
      <div className="vehicle-tabs wrap" role="tablist">
        {VEHICLES.map((id) => (
          <button key={id} role="tab" aria-selected={vehicle === id} className={vehicle === id ? 'on' : ''} onClick={() => setVehicle(id)}>
            <span>{VEHICLE_EMOJI[id]}</span>{VEHICLE_LABEL[id]}
          </button>
        ))}
      </div>
      <label className="row-between">
        <span>{t('altitude')}</span>
        <select value={alt} onChange={(e) => setAlt(Number(e.target.value))}>
          {ALTS.map((a) => <option key={a} value={a}>{fmt.alt(a, props.units)} AGL</option>)}
        </select>
      </label>
      {err && <p className="error">{err}</p>}
      {res && v && (
        <>
          <div className={`verdict verdict-${v.cls}`}><span>{v.icon}</span><b>{v.label}</b></div>
          <div className={`tag ${res.coverage === 'verified' ? 'existing' : 'sim'}`}>
            {res.coverage === 'verified' ? `✓ Official airspace data: ${(res.airspaceSources ?? []).join(', ')}` : '⚠ Unverified — no official airspace data for this location'}
          </div>
          {res.uasCeilingFt !== undefined && (
            <div className="small">UAS facility map (LAANC) ceiling here: <b>{fmt.alt(res.uasCeilingFt, props.units)} AGL</b></div>
          )}
          <ul className="reasons">{res.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          {props.onAuthorize && res.verdict !== 'prohibited' && (
            <button className="pill primary" onClick={() => props.onAuthorize!(vehicle)}>📝 {t('authorize')}</button>
          )}
          {res.zones.length > 0 && (
            <section>
              <h3>Airspace</h3>
              {res.zones.map((z) => (
                <div key={z.id} className={`badge badge-${z.type}`} title={z.source ? `Source: ${z.source}` : undefined}>
                  {z.name} · {fmt.alt(z.floorFt, props.units)}–{z.ceilingFt > 1e6 ? 'space' : fmt.alt(z.ceilingFt, props.units)}
                </div>
              ))}
            </section>
          )}
          {res.hazards.length > 0 && (
            <section>
              <h3>{t('hazards')}</h3>
              <ul className="link-list">{res.hazards.map((h) => <li key={h.id}>{h.name} · {fmt.dist(h.distanceNm, props.units)}</li>)}</ul>
            </section>
          )}
          {res.jurisdiction && (
            <section>
              <h3>Local rules · {res.jurisdiction.authority}</h3>
              <dl className="facts">
                <dt>Drone height limit</dt><dd>{res.jurisdiction.droneMaxLabel}</dd>
                <dt>Remote ID</dt><dd>{res.jurisdiction.remoteId}</dd>
                <dt>Authorization</dt><dd>{res.jurisdiction.authorization}</dd>
                <dt>Air taxis</dt><dd>{res.jurisdiction.uam}</dd>
              </dl>
              <a className="link" href={res.jurisdiction.url} target="_blank" rel="noreferrer">Verify with {res.jurisdiction.authority} ↗</a>
            </section>
          )}
          <p className="muted small">Guidance only. Always confirm with the local aviation authority before flying.</p>
        </>
      )}
    </div>
  );
}
