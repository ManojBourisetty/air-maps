import { describe, expect, it } from 'vitest';
import { applyWind, bearingDeg, destination, distanceNm, groundSpeedOnTrack, offsetPathRight } from '../src/index.ts';

describe('geo', () => {
  const sfo = { lat: 37.6213, lon: -122.379 };
  const oak = { lat: 37.7126, lon: -122.2197 };
  it('distance SFO→OAK ≈ 9.3 nm', () => {
    expect(distanceNm(sfo, oak)).toBeGreaterThan(9);
    expect(distanceNm(sfo, oak)).toBeLessThan(9.8);
  });
  it('bearing north is 0 and east is ~90', () => {
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(0);
    expect(bearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(90);
  });
  it('destination round-trips with distance and bearing', () => {
    const p = destination(sfo, 45, 10);
    expect(distanceNm(sfo, p)).toBeCloseTo(10, 3);
    expect(bearingDeg(sfo, p)).toBeCloseTo(45, 0);
  });
  it('headwind slows, tailwind speeds up', () => {
    const wind = { fromDeg: 0, speedKt: 20 };
    expect(groundSpeedOnTrack(0, 100, wind)).toBeCloseTo(80);
    expect(groundSpeedOnTrack(180, 100, wind)).toBeCloseTo(120);
    expect(applyWind(180, 100, wind).groundSpeedKt).toBeCloseTo(120);
  });
  it('keep-right lanes separate opposing traffic laterally', () => {
    const a: [number, number, number] = [-122.0, 37.5, 0];
    const m: [number, number, number] = [-121.9, 37.5, 1000];
    const b: [number, number, number] = [-121.8, 37.5, 0];
    const east = offsetPathRight([a, m, b], 0.2)[1];
    const west = offsetPathRight([b, m, a], 0.2)[1];
    expect(east[1]).toBeLessThan(37.5); // eastbound keeps right = south
    expect(west[1]).toBeGreaterThan(37.5);
    expect(distanceNm({ lon: east[0], lat: east[1] }, { lon: west[0], lat: west[1] })).toBeCloseTo(0.4, 2);
    expect(east[2]).toBe(1000);
  });
});
