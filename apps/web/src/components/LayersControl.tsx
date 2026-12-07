import { useState } from 'react';
import type { Basemap, Layers } from '../map/MapView';
import { LANGS, setLang, useI18n, type Lang } from '../i18n';

const LABELS: Record<keyof Layers, string> = {
  traffic: 'Live traffic',
  congestion: 'Sky corridors & congestion',
  airspace: 'Airspace & restrictions',
  weather: 'Weather',
  places: 'Vertiports, airports & spaceports',
  hazards: 'Ground hazards (hospitals, stadiums…)',
  radar: 'Precipitation radar',
  terrain: 'Terrain (hillshade + 3D)',
};

export function LayersControl(props: {
  layers: Layers;
  onChange(l: Layers): void;
  basemap: Basemap;
  resolved?: 'online' | 'offline';
  onBasemap(b: Basemap): void;
}) {
  const [open, setOpen] = useState(false);
  const { lang, t } = useI18n();
  return (
    <div className="layers-ctl">
      {open && (
        <div className="card layers-pop" role="dialog" aria-label="Map layers">
          <h4>Map details</h4>
          {(Object.keys(LABELS) as (keyof Layers)[]).map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={props.layers[k]} onChange={(e) => props.onChange({ ...props.layers, [k]: e.target.checked })} />
              {LABELS[k]}
            </label>
          ))}
          <h4>Base map</h4>
          <div className="seg">
            {(['auto', 'online', 'offline'] as Basemap[]).map((b) => (
              <button key={b} className={props.basemap === b ? 'on' : ''} onClick={() => props.onBasemap(b)}>
                {b[0].toUpperCase() + b.slice(1)}
              </button>
            ))}
          </div>
          <small className="muted">Showing: {props.resolved ?? '…'} map</small>
          <h4>Language</h4>
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label="Language">
            {(Object.keys(LANGS) as Lang[]).map((l) => <option key={l} value={l}>{LANGS[l]}</option>)}
          </select>
          <h4>Congestion</h4>
          <div className="legend">
            <span><i style={{ background: '#1e8e3e' }} />Light</span>
            <span><i style={{ background: '#f9ab00' }} />Moderate</span>
            <span><i style={{ background: '#d93025' }} />Heavy</span>
            <span><i style={{ background: '#7f0000' }} />Saturated</span>
          </div>
        </div>
      )}
      <button className="layers-btn card" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="layers-thumb">◧</span>
        {t('layers')}
      </button>
    </div>
  );
}
