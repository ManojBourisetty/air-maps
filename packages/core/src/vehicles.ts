import type { VehicleProfile, VehicleType } from './types.ts';

/** Low-altitude layer system (ft above the field, treated as MSL near sea level in demo regions). */
export const LAYERS_FT = [400, 1000, 1500, 2000, 2500] as const;
const UAM_LAYERS = [1000, 1500, 2000, 2500];

/** Performance figures are representative of each class, not of a specific product. */
export const VEHICLES: Record<VehicleType, VehicleProfile> = {
  evtol: { type: 'evtol', label: 'Air taxi (eVTOL)', routing: 'corridor', cruiseKt: 130, climbFpm: 800, rangeNm: 85, reserveFraction: 0.2, allowedLayersFt: UAM_LAYERS, crewed: true },
  drone: { type: 'drone', label: 'Drone', routing: 'corridor', cruiseKt: 45, climbFpm: 600, rangeNm: 20, reserveFraction: 0.25, allowedLayersFt: [400], crewed: false },
  helicopter: { type: 'helicopter', label: 'Helicopter', routing: 'corridor', cruiseKt: 120, climbFpm: 1000, rangeNm: 300, reserveFraction: 0.1, allowedLayersFt: UAM_LAYERS, crewed: true },
  'flying-car': {
    type: 'flying-car', label: 'Flying car', routing: 'corridor', cruiseKt: 100, climbFpm: 700, rangeNm: 110, reserveFraction: 0.2,
    allowedLayersFt: UAM_LAYERS, roadable: true, driveKt: 22, crewed: true,
  },
  light: { type: 'light', label: 'Light aircraft', routing: 'airway', cruiseKt: 120, climbFpm: 700, rangeNm: 600, reserveFraction: 0.1, allowedLayersFt: [], cruiseAltFt: 6500, crewed: true },
  bizjet: { type: 'bizjet', label: 'Business jet', routing: 'airway', cruiseKt: 460, climbFpm: 3500, rangeNm: 6000, reserveFraction: 0.08, allowedLayersFt: [], cruiseAltFt: 43000, crewed: true },
  airliner: { type: 'airliner', label: 'Airliner', routing: 'airway', cruiseKt: 470, climbFpm: 2500, rangeNm: 7500, reserveFraction: 0.05, allowedLayersFt: [], cruiseAltFt: 37000, crewed: true },
  rocket: { type: 'rocket', label: 'Rocket', routing: 'none', cruiseKt: 15000, climbFpm: 300000, rangeNm: 0, reserveFraction: 0, allowedLayersFt: [], crewed: false },
  balloon: { type: 'balloon', label: 'Balloon', routing: 'none', cruiseKt: 0, climbFpm: 300, rangeNm: 0, reserveFraction: 0, allowedLayersFt: [], crewed: true },
  glider: { type: 'glider', label: 'Glider', routing: 'none', cruiseKt: 55, climbFpm: 400, rangeNm: 0, reserveFraction: 0, allowedLayersFt: [], crewed: true },
  airship: { type: 'airship', label: 'Airship', routing: 'none', cruiseKt: 35, climbFpm: 300, rangeNm: 0, reserveFraction: 0, allowedLayersFt: [], crewed: true },
};

export const VEHICLE_TYPES = Object.keys(VEHICLES) as VehicleType[];

/** UI filter groups (map chips). */
export const VEHICLE_GROUPS: { id: string; label: string; types: VehicleType[] }[] = [
  { id: 'taxi', label: 'Air taxis', types: ['evtol'] },
  { id: 'drone', label: 'Drones', types: ['drone'] },
  { id: 'heli', label: 'Helicopters', types: ['helicopter'] },
  { id: 'car', label: 'Flying cars', types: ['flying-car'] },
  { id: 'plane', label: 'Planes', types: ['light'] },
  { id: 'jet', label: 'Jets', types: ['bizjet', 'airliner'] },
  { id: 'rocket', label: 'Rockets', types: ['rocket'] },
  { id: 'other', label: 'Balloons & gliders', types: ['balloon', 'glider', 'airship'] },
];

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
export const LANE_OFFSET_NM: Record<VehicleType, number> = {
  evtol: 0.2, helicopter: 0.2, 'flying-car': 0.2, drone: 0.08,
  airliner: 0, bizjet: 0, light: 0, rocket: 0, balloon: 0, glider: 0, airship: 0,
};
