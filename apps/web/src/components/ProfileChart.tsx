import type { ProfilePoint } from '@air-maps/core';
import { fmt, type Units } from '../units';

/** Vertical profile of a route (gap B11): altitude vs distance. */
export function ProfileChart({ profile, units, progress }: { profile: ProfilePoint[]; units: Units; progress?: number }) {
  const W = 360;
  const H = 110;
  const pad = { l: 44, r: 8, t: 10, b: 20 };
  const maxD = profile.at(-1)?.distanceNm || 1;
  const maxA = Math.max(500, ...profile.map((p) => p.altFt)) * 1.15;
  const x = (d: number) => pad.l + (d / maxD) * (W - pad.l - pad.r);
  const y = (a: number) => H - pad.b - (a / maxA) * (H - pad.t - pad.b);
  const line = profile.map((p) => `${x(p.distanceNm).toFixed(1)},${y(p.altFt).toFixed(1)}`).join(' ');
  const area = `${x(0)},${y(0)} ${line} ${x(maxD)},${y(0)}`;
  const ticks = [0, Math.round(maxA / 2 / 500) * 500, Math.floor(maxA / 1000) * 1000].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <svg className="profile" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Vertical profile">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
          <text x={pad.l - 4} y={y(t) + 3} textAnchor="end">{fmt.alt(t, units)}</text>
        </g>
      ))}
      <polygon points={area} className="area" />
      <polyline points={line} className="line" />
      {progress !== undefined && <line x1={x(progress * maxD)} x2={x(progress * maxD)} y1={pad.t} y2={H - pad.b} className="now" />}
      <text x={pad.l} y={H - 4}>0</text>
      <text x={W - pad.r} y={H - 4} textAnchor="end">{fmt.dist(maxD, units)}</text>
    </svg>
  );
}
