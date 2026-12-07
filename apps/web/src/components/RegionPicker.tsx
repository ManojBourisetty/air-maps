import { useState } from 'react';
import type { WorldInfo } from '../api';
import { useI18n } from '../i18n';

/** Jump to any supported city (gap M2). The map also switches region automatically as you pan. */
export function RegionPicker(props: { world: WorldInfo; current: string | null; onPick(id: string | null): void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const cur = props.world.regions.find((r) => r.id === props.current);
  return (
    <div className="region-picker">
      <button className="card region-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        🌐 {cur ? cur.name : t('world')} ▾
      </button>
      {open && (
        <div className="card region-pop" role="listbox">
          <button className={!props.current ? 'on' : ''} onClick={() => (props.onPick(null), setOpen(false))}>🌍 {t('world')}</button>
          {props.world.regions.map((r) => (
            <button key={r.id} role="option" aria-selected={r.id === props.current} className={r.id === props.current ? 'on' : ''}
              onClick={() => (props.onPick(r.id), setOpen(false))}>
              <span>{r.name}</span><small>{r.country} · {r.jurisdiction.authority}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
