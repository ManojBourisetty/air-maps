import { useEffect, useState } from 'react';
import type { LiveSnapshot } from '@air-maps/core';
import { api } from '../api';
import { useI18n } from '../i18n';
import { fmt } from '../units';

/** Time-slider replay of the last 30 minutes (gap M10, trackers' "playback"). */
export function ReplayBar(props: { region: string; onSnapshot(s: LiveSnapshot | null): void; onClose(): void }) {
  const { t } = useI18n();
  const [range, setRange] = useState<[number, number] | null>(null);
  const [at, setAt] = useState<number>(Date.now());
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    api.replay(props.region, Date.now()).then((r) => {
      setRange(r.range);
      if (r.range) setAt(r.range[0]);
    });
  }, [props.region]);

  useEffect(() => {
    if (!range) return;
    let cancelled = false;
    api.replay(props.region, at).then((r) => !cancelled && props.onSnapshot(r.snapshot));
    return () => void (cancelled = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, range, props.region]);

  useEffect(() => {
    if (!playing || !range) return;
    const id = setInterval(() => setAt((a) => (a + 10_000 > range[1] ? range[0] : a + 10_000)), 500);
    return () => clearInterval(id);
  }, [playing, range]);

  return (
    <div className="replay-bar card" role="region" aria-label={t('replay')}>
      <button className="icon-btn" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
      {range ? (
        <input type="range" min={range[0]} max={range[1]} step={5000} value={at} onChange={(e) => setAt(Number(e.target.value))} aria-label="Replay time" />
      ) : (
        <span className="muted small">Recording… history builds up while the server runs</span>
      )}
      <b className="replay-time">{fmt.clock(at)}</b>
      <button className="pill" onClick={props.onClose}>{t('live_now')}</button>
    </div>
  );
}
