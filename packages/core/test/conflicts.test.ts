// @verifies H7
import { describe, expect, it } from 'vitest';
import { closestApproach, computeCongestion, detectConflicts, search, bayArea, type Track } from '../src/index.ts';

const track = (over: Partial<Track>): Track => ({
  id: 'A', callsign: 'A', vehicle: 'evtol', lat: 37.5, lon: -122, altFt: 1500, headingDeg: 90,
  groundSpeedKt: 120, verticalRateFpm: 0, source: 'sim', trust: 'simulated', updatedAt: 0, ...over,
});

describe('conflicts', () => {
  it('head-on aircraft at same altitude produce a warning', () => {
    const a = track({ id: 'A', lon: -122.05, headingDeg: 90 });
    const b = track({ id: 'B', lon: -121.95, headingDeg: 270 });
    const cpa = closestApproach(a, b, 120);
    expect(cpa.horizontalNm).toBeLessThan(0.01);
    expect(cpa.tSec).toBeGreaterThan(0);
    const alerts = detectConflicts([a, b], { lookaheadSec: 120 });
    expect(alerts).toHaveLength(1);
  });
  it('vertically separated aircraft are fine', () => {
    const a = track({ id: 'A', lon: -122.05 });
    const b = track({ id: 'B', lon: -121.95, headingDeg: 270, altFt: 2500 });
    expect(detectConflicts([a, b], { lookaheadSec: 120 })).toHaveLength(0);
  });
  it('diverging aircraft are fine', () => {
    const a = track({ id: 'A', lon: -122.01, headingDeg: 270 });
    const b = track({ id: 'B', lon: -121.99, headingDeg: 90 });
    expect(detectConflicts([a, b])).toHaveLength(0);
  });
});

describe('congestion', () => {
  it('is computed per corridor per layer', () => {
    const c = computeCongestion(
      [track({ id: '1', corridor: 'SFD-MBY', layerFt: 1000 }), track({ id: '2', corridor: 'SFD-MBY', layerFt: 1000 }), track({ id: '3', corridor: 'SFD-MBY', layerFt: 2000 })],
      bayArea.CORRIDORS,
    );
    expect(c['SFD-MBY@1000']).toBeCloseTo(2 / 3);
    expect(c['SFD-MBY@2000']).toBeCloseTo(1 / 3);
  });
});

describe('search', () => {
  it('finds airports by IATA code first', () => {
    expect(search('sfo', bayArea.PLACES)[0].id).toBe('KSFO');
  });
  it('finds vertiports by city word', () => {
    expect(search('oakland', bayArea.PLACES).map((r) => r.id)).toContain('OKD');
  });
  it('finds live flights by callsign', () => {
    const r = search('jbl1', bayArea.PLACES, [track({ id: 'x', callsign: 'JBL123' })]);
    expect(r[0].kind).toBe('flight');
  });
});
