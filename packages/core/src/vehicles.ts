import type { VehicleProfile, VehicleType } from './types.ts';

/** Low-altitude layer system (ft above the field, treated as MSL near sea level in the demo region). */
export const LAYERS_FT = [400, 1000, 1500, 2000, 2500] as const;

export const VEHICLES: Record<VehicleType, VehicleProfile> = {
  evtol: {
    type: 'evtol',
    label: 'Air taxi (eVTOL)',
    cruiseKt: 130,
    climbFpm: 800,
    rangeNm: 85,
    reserveFraction: 0.2,
    allowedLayersFt: [1000, 1500, 2000, 2500],
  },
  drone: {
    type: 'drone',
    label: 'Drone',
    cruiseKt: 45,
    climbFpm: 600,
    rangeNm: 20,
    reserveFraction: 0.25,
    allowedLayersFt: [400],
  },
  helicopter: {
    type: 'helicopter',
    label: 'Helicopter',
    cruiseKt: 120,
    climbFpm: 1000,
    rangeNm: 300,
    reserveFraction: 0.1,
    allowedLayersFt: [1000, 1500, 2000, 2500],
  },
  airliner: {
    type: 'airliner',
    label: 'Airliner',
    cruiseKt: 250,
    climbFpm: 2000,
    rangeNm: 5000,
    reserveFraction: 0.05,
    allowedLayersFt: [],
  },
};

/** Semicircular-style rule: eastbound uses odd layers, westbound even (per index), to separate opposing traffic. */
export function preferredLayers(vehicle: VehicleType, trackDeg: number): number[] {
  const allowed = VEHICLES[vehicle].allowedLayersFt;
  if (allowed.length <= 1) return allowed;
  const eastbound = trackDeg < 180;
  return allowed.filter((_, i) => (i % 2 === 0) === eastbound);
}

/**
 * Keep-right lane offset (nm) on two-way corridors — like lanes on a road. Opposing traffic
 * on the same layer is then separated laterally by twice this value.
 */
export const LANE_OFFSET_NM: Record<VehicleType, number> = { evtol: 0.2, helicopter: 0.2, drone: 0.08, airliner: 0 };
