// @verifies SR-3 H3
import { describe, expect, it } from 'vitest';
import { checkSegment, circlePolygon, pointInPolygon, type Airspace } from '../src/index.ts';

const zone = (over: Partial<Airspace> = {}): Airspace => ({
  id: 'Z', name: 'Zone', type: 'prohibited', floorFt: 0, ceilingFt: 2000,
  polygon: circlePolygon({ lat: 37.5, lon: -122 }, 1), ...over,
});

describe('airspace', () => {
  it('point in polygon', () => {
    expect(pointInPolygon({ lat: 37.5, lon: -122 }, zone().polygon)).toBe(true);
    expect(pointInPolygon({ lat: 37.6, lon: -122 }, zone().polygon)).toBe(false);
  });
  it('segment crossing a zone is blocked only inside its altitude band', () => {
    const a = { lat: 37.5, lon: -122.1 };
    const b = { lat: 37.5, lon: -121.9 };
    expect(checkSegment(a, b, 1500, [zone()], 0).blockedBy).toHaveLength(1);
    expect(checkSegment(a, b, 2500, [zone()], 0).blockedBy).toHaveLength(0);
  });
  it('controlled airspace requires clearance instead of blocking', () => {
    const a = { lat: 37.5, lon: -122.1 };
    const b = { lat: 37.5, lon: -121.9 };
    const r = checkSegment(a, b, 1000, [zone({ type: 'controlled' })], 0);
    expect(r.blockedBy).toHaveLength(0);
    expect(r.clearanceFrom).toHaveLength(1);
  });
  it('inactive TFR does not block', () => {
    const a = { lat: 37.5, lon: -122.1 };
    const b = { lat: 37.5, lon: -121.9 };
    const tfr = zone({ type: 'tfr', activeFrom: 1000, activeTo: 2000 });
    expect(checkSegment(a, b, 1000, [tfr], 500).blockedBy).toHaveLength(0);
    expect(checkSegment(a, b, 1000, [tfr], 1500).blockedBy).toHaveLength(1);
  });
});
