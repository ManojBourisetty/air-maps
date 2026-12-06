import { useEffect, useState } from 'react';
import type { LiveSnapshot } from '@air-maps/core';
import { api, type PlaceDetails } from '../api';
import { fmt, loadColor, VEHICLE_EMOJI, type Units } from '../units';
import { useI18n } from '../i18n';

const KIND: Record<string, string> = { airport: 'Airport', vertiport: 'Vertiport', waypoint: 'Corridor waypoint', spaceport: 'Spaceport' };

export function PlacePanel(props: {
  id: string;
  snapshot: LiveSnapshot | null;
  units: Units;
  onDirections(to: string): void;
  onDirectionsFrom(from: string): void;
  onClose(): void;
  onPlace(id: string): void;
}) {
  const [d, setD] = useState<PlaceDetails | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [rev, setRev] = useState(0);
  const [tab, setTab] = useState<'arrivals' | 'departures'>('arrivals');
  const { t } = useI18n();

  useEffect(() => {
    setErr('');
    api.place(props.id).then(setD).catch((e) => setErr(e.message));
  }, [props.id, rev]);

  if (err) return <div className="panel-body"><p className="error">{err}</p></div>;
  if (!d) return <div className="panel-body"><div className="skeleton" /></div>;
  const p = d.place;
  const live = props.snapshot?.vertiports[p.id] ?? d.live;

  return (
    <div className="panel-body">
      <div className={`hero hero-${p.kind}`}>
        <div className="hero-icon">{p.kind === 'vertiport' ? 'H' : p.kind === 'airport' ? '✈' : p.kind === 'spaceport' ? '🚀' : '◇'}</div>
      </div>
      <h2>{p.name}</h2>
      <div className="muted">{[KIND[p.kind], p.code, p.city, p.country].filter(Boolean).join(' · ')}</div>
      {p.status && (
        <div className={`tag ${p.status}`} title={p.source ? `Source: ${p.source}` : undefined}>
          {p.status === 'proposed' ? `${t('proposed')} — concept site, not announced by any operator` : p.status === 'announced' ? 'Announced — under construction, not yet operational' : t('existing')}
          {p.statusNote && <div className="small">{p.statusNote}</div>}
          {p.source && <span className="muted"> · {p.source}</span>}
        </div>
      )}
      {d.timezone && <div className="muted small">Local time {fmt.clock(Date.now(), d.timezone)} · {d.jurisdiction?.authority}</div>}

      {p.kind !== 'waypoint' && p.kind !== 'spaceport' && (
        <div className="actions">
          <button className="pill primary" onClick={() => props.onDirections(p.id)}>➦ Directions</button>
          <button className="pill" onClick={() => props.onDirectionsFrom(p.id)}>Start here</button>
          <button className="pill" onClick={() => navigator.clipboard?.writeText(`${location.origin}/?place=${p.id}`).then(() => setMsg('Link copied'))}>Share</button>
        </div>
      )}
      {msg && <div className="toast-inline">{msg}</div>}

      {d.metar && (
        <section>
          <h3>{t('weather')} · METAR {d.metar.station}</h3>
          <div className="row-between">
            <span>
              {d.metar.flightCategory && <b className={`fltcat fltcat-${d.metar.flightCategory}`}>{d.metar.flightCategory}</b>}{' '}
              {d.metar.wind.variable ? 'VRB' : fmt.heading(d.metar.wind.fromDeg)} {d.metar.wind.speedKt} kt{d.metar.wind.gustKt ? ` G${d.metar.wind.gustKt}` : ''}
              {d.metar.tempC !== undefined && ` · ${d.metar.tempC}°C`}
              {d.metar.visibility && ` · vis ${d.metar.visibility}`}
              {d.metar.ceilingFt !== undefined && ` · ceiling ${fmt.alt(d.metar.ceilingFt, props.units)}`}
            </span>
            <span className="muted small">{fmt.clock(d.metar.observedAt)}</span>
          </div>
          <code className="metar-raw">{d.metar.raw}</code>
        </section>
      )}

      {live && (
        <section>
          <h3>Live status</h3>
          <div className="meter">
            <div className="meter-bar" style={{ width: `${(live.padsInUse / live.pads) * 100}%`, background: loadColor(live.padsInUse / live.pads) }} />
          </div>
          <div className="row-between">
            <span>{live.padsInUse} of {live.pads} pads in use</span>
            <span>{live.queue} inbound (2 min)</span>
          </div>
        </section>
      )}

      {d.slots.length > 0 && (
        <section>
          <h3>Landing slots</h3>
          <div className="slots">
            {d.slots.map((s) => {
              const full = s.booked >= s.capacity;
              const ratio = s.booked / s.capacity;
              return (
                <button key={s.start} className={`slot ${full ? 'full' : ratio > 0.6 ? 'busy' : 'free'}`} disabled={full}
                  title={full ? 'Full' : 'Book this slot'}
                  onClick={async () => {
                    try {
                      await api.bookSlot(p.id, s.start + 1);
                      setMsg(`Slot ${fmt.clock(s.start)} booked`);
                      setRev((r) => r + 1);
                    } catch (e) {
                      setMsg((e as Error).message);
                    }
                  }}>
                  <b>{fmt.clock(s.start)}</b>
                  <small>{full ? 'Full' : `${s.capacity - s.booked} free`}</small>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {(d.board.arrivals.length > 0 || d.board.departures.length > 0) && (
        <section>
          <div className="seg board-tabs">
            <button className={tab === 'arrivals' ? 'on' : ''} onClick={() => setTab('arrivals')}>{t('arrivals')}</button>
            <button className={tab === 'departures' ? 'on' : ''} onClick={() => setTab('departures')}>{t('departures')}</button>
          </div>
          <table className="board">
            <tbody>
              {d.board[tab].map((b) => (
                <tr key={b.id}>
                  <td>{fmt.clock(b.time, d.timezone)}</td>
                  <td>{VEHICLE_EMOJI[b.vehicle]} <b>{b.callsign}</b></td>
                  <td>{tab === 'arrivals' ? 'from' : 'to'} {b.place}</td>
                  <td className="muted">{b.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {p.kind === 'spaceport' && (
        <section>
          <h3>Launch site</h3>
          <dl className="facts">
            {p.launchAzimuthDeg !== undefined && <><dt>Typical launch azimuth</dt><dd>{fmt.heading(p.launchAzimuthDeg)}</dd></>}
            <dt>Hazard areas</dt><dd>Published before each launch and shown on the map in purple; routes avoid them automatically.</dd>
          </dl>
        </section>
      )}

      {d.wind && <section>
        <h3>Conditions</h3>
        <dl className="facts">
          <dt>Wind</dt><dd>{fmt.heading(d.wind.fromDeg)} at {fmt.speed(d.wind.speedKt, props.units)}</dd>
          <dt>Elevation</dt><dd>{fmt.alt(p.elevationFt, props.units)}</dd>
          <dt>Noise sensitivity</dt><dd>{p.noiseSensitivity >= 0.7 ? 'High' : p.noiseSensitivity >= 0.4 ? 'Medium' : 'Low'}</dd>
        </dl>
      </section>}

      {d.airspace.length > 0 && (
        <section>
          <h3>Airspace here</h3>
          {d.airspace.map((a) => (
            <div key={a.id} className={`badge badge-${a.type}`} title={[a.source && `Source: ${a.source}`, a.validUntil && `Valid until ${fmt.date(a.validUntil)}`].filter(Boolean).join(' · ')}>
              {a.name} · {fmt.alt(a.floorFt, props.units)}–{fmt.alt(a.ceilingFt, props.units)}
            </div>
          ))}
        </section>
      )}

      {d.hazards && d.hazards.length > 0 && (
        <section>
          <h3>{t('hazards')}</h3>
          <ul className="link-list">{d.hazards.map((h) => <li key={h.id}>{h.name}</li>)}</ul>
        </section>
      )}

      {d.corridors.length > 0 && <section>
        <h3>Connected corridors</h3>
        <ul className="link-list">
          {d.corridors.map((c) => (
            <li key={c.key}><button className="link" onClick={() => props.onPlace(c.to)}>{c.name}</button></li>
          ))}
        </ul>
      </section>}
    </div>
  );
}
