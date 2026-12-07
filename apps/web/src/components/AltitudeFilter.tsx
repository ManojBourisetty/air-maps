import { fmt, type Units } from '../units';

const STOPS = [0, 400, 1000, 1500, 2000, 2500, 3000, 5000, 10000, 18000, 45000, Infinity];

/**
 * Altitude band selector — the sky's version of Google Maps' indoor floor picker (gap A1).
 * Two thumbs choose the band of traffic/airspace/corridors shown.
 */
export function AltitudeFilter({ band, onChange, units }: { band: [number, number]; onChange(b: [number, number]): void; units: Units }) {
  const lo = STOPS.indexOf(band[0]);
  const hi = STOPS.indexOf(band[1]);
  const label = (v: number) => (v === Infinity ? 'Space' : fmt.alt(v, units));
  return (
    <div className="alt-filter card" aria-label="Altitude filter">
      <div className="alt-title">Altitude</div>
      <div className="alt-value">{label(band[1])}</div>
      <div className="alt-sliders">
        <input type="range" min={0} max={STOPS.length - 1} value={hi} aria-label="Maximum altitude"
          onChange={(e) => onChange([band[0], STOPS[Math.max(Number(e.target.value), lo + 1)]])} />
        <input type="range" min={0} max={STOPS.length - 1} value={lo} aria-label="Minimum altitude"
          onChange={(e) => onChange([STOPS[Math.min(Number(e.target.value), hi - 1)], band[1]])} />
      </div>
      <div className="alt-value">{label(band[0])}</div>
      <div className="alt-presets">
        <button onClick={() => onChange([0, Infinity])}>All</button>
        <button onClick={() => onChange([0, 400])} title="Drone layer">Drones</button>
        <button onClick={() => onChange([1000, 2500])} title="Air taxi layers">UAM</button>
        <button onClick={() => onChange([10000, Infinity])} title="Jets, airliners and rockets">High</button>
      </div>
    </div>
  );
}
