/**
 * Demo region: San Francisco Bay Area.
 *
 * Airports are real (approximate reference points). Vertiports, corridors and most airspace
 * volumes are HYPOTHETICAL and simplified for demonstration — NOT real aeronautical data.
 */
import { circlePolygon } from '../geo.ts';
import type { Airspace, Corridor, Place } from '../types.ts';

export const REGION = {
  id: 'bay-area',
  name: 'San Francisco Bay Area',
  center: { lat: 37.66, lon: -122.2 },
  zoom: 9.6,
  bounds: [-122.75, 37.25, -121.7, 38.05] as [number, number, number, number],
};

const airport = (id: string, name: string, code: string, city: string, lat: number, lon: number, elevationFt: number): Place => ({
  id,
  name,
  kind: 'airport',
  code,
  city,
  lat,
  lon,
  elevationFt,
  pads: 4,
  noiseSensitivity: 0.2,
});

const vertiport = (id: string, name: string, city: string, lat: number, lon: number, pads: number, noise: number): Place => ({
  id,
  name,
  kind: 'vertiport',
  code: id,
  city,
  lat,
  lon,
  elevationFt: 20,
  pads,
  noiseSensitivity: noise,
});

const waypoint = (id: string, name: string, lat: number, lon: number, noise = 0.05): Place => ({
  id,
  name,
  kind: 'waypoint',
  code: id,
  lat,
  lon,
  elevationFt: 0,
  noiseSensitivity: noise,
});

export const PLACES: Place[] = [
  airport('KSFO', 'San Francisco International Airport', 'SFO', 'San Francisco', 37.6213, -122.379, 13),
  airport('KOAK', 'Oakland International Airport', 'OAK', 'Oakland', 37.7126, -122.2197, 9),
  airport('KSJC', 'San José Mineta International Airport', 'SJC', 'San José', 37.3639, -121.9289, 62),
  airport('KPAO', 'Palo Alto Airport', 'PAO', 'Palo Alto', 37.4611, -122.115, 7),
  airport('KHWD', 'Hayward Executive Airport', 'HWD', 'Hayward', 37.6592, -122.1217, 52),

  vertiport('SFD', 'SF Downtown Skyport', 'San Francisco', 37.7897, -122.3972, 6, 0.9),
  vertiport('MBY', 'Mission Bay Vertiport', 'San Francisco', 37.7706, -122.388, 4, 0.8),
  vertiport('SAU', 'Sausalito Waterfront Vertiport', 'Sausalito', 37.859, -122.4852, 2, 0.7),
  vertiport('OKD', 'Oakland City Center Vertiport', 'Oakland', 37.8044, -122.2712, 4, 0.8),
  vertiport('ALA', 'Alameda Point Vertiport', 'Alameda', 37.786, -122.31, 3, 0.3),
  vertiport('BRK', 'Berkeley Marina Vertiport', 'Berkeley', 37.865, -122.305, 3, 0.6),
  vertiport('RCH', 'Richmond Harbor Vertiport', 'Richmond', 37.912, -122.36, 2, 0.4),
  vertiport('WCK', 'Walnut Creek Vertiport', 'Walnut Creek', 37.9101, -122.0652, 3, 0.7),
  vertiport('SMT', 'San Mateo Bayfront Vertiport', 'San Mateo', 37.575, -122.29, 3, 0.5),
  vertiport('RWC', 'Redwood City Port Vertiport', 'Redwood City', 37.507, -122.21, 3, 0.5),
  vertiport('PAL', 'Stanford Research Park Vertiport', 'Palo Alto', 37.4275, -122.1697, 3, 0.8),
  vertiport('MTV', 'Mountain View Vertiport', 'Mountain View', 37.3894, -122.0819, 3, 0.7),
  vertiport('SJD', 'San José Downtown Vertiport', 'San José', 37.3352, -121.8811, 4, 0.8),
  vertiport('FRE', 'Fremont Innovation Vertiport', 'Fremont', 37.5485, -121.9886, 3, 0.6),

  waypoint('WGG', 'Golden Gate', 37.817, -122.478),
  waypoint('WBB', 'Bay Bridge', 37.805, -122.36),
  waypoint('WCB', 'Central Bay', 37.7, -122.3),
  waypoint('WSB', 'San Mateo Bridge', 37.58, -122.2),
  waypoint('WDB', 'Dumbarton', 37.505, -122.1),
  waypoint('WAL', 'Alviso', 37.445, -121.99, 0.2),
  waypoint('WSP', 'San Pablo Bay', 37.98, -122.38),
  waypoint('WEB', 'East Bay Hills', 37.83, -122.15, 0.5),
  waypoint('WSBR', 'San Bruno Mountain', 37.69, -122.43, 0.3),
];

/** [from, to, capacityPerLayer] — corridors are bidirectional. */
const CORRIDOR_DEFS: [string, string, number?][] = [
  ['SFD', 'MBY', 3],
  ['SFD', 'WBB', 6],
  ['MBY', 'WBB', 5],
  ['WBB', 'OKD', 6],
  ['WBB', 'ALA', 5],
  ['ALA', 'OKD', 4],
  ['OKD', 'BRK', 4],
  ['BRK', 'RCH', 3],
  ['RCH', 'WSP', 3],
  ['SFD', 'WGG', 4],
  ['WGG', 'SAU', 3],
  ['SAU', 'WBB', 4],
  ['SAU', 'WSP', 3],
  ['BRK', 'WBB', 5],
  ['OKD', 'WEB', 4],
  ['WEB', 'WCK', 4],
  ['BRK', 'WCK', 3],
  ['MBY', 'WCB', 6],
  ['ALA', 'WCB', 5],
  ['WCB', 'KOAK', 4],
  ['WCB', 'KSFO', 4],
  ['WCB', 'WSB', 6],
  ['MBY', 'WSBR', 4],
  ['WSBR', 'SMT', 4],
  ['KSFO', 'SMT', 3],
  ['SMT', 'WSB', 4],
  ['WSB', 'RWC', 4],
  ['WSB', 'KHWD', 4],
  ['KHWD', 'KOAK', 3],
  ['KHWD', 'FRE', 4],
  ['WSB', 'FRE', 4],
  ['RWC', 'WDB', 4],
  ['WDB', 'PAL', 3],
  ['PAL', 'KPAO', 3],
  ['KPAO', 'MTV', 3],
  ['WDB', 'FRE', 4],
  ['WDB', 'MTV', 4],
  ['MTV', 'WAL', 4],
  ['WAL', 'SJD', 4],
  ['WAL', 'FRE', 4],
  ['SJD', 'KSJC', 3],
  ['KSJC', 'WAL', 4],
  ['FRE', 'SJD', 4],
  ['WCK', 'KHWD', 3],
  ['MTV', 'KSJC', 3],
];

const placeById = new Map(PLACES.map((p) => [p.id, p]));
const short = (id: string) => placeById.get(id)?.code ?? id;

export const CORRIDORS: Corridor[] = CORRIDOR_DEFS.map(([from, to, cap]) => ({
  key: `${from}-${to}`,
  from,
  to,
  name: `${short(from)}–${short(to)}`,
  layersFt: [400, 1000, 1500, 2000, 2500],
  capacityPerLayer: cap ?? 4,
}));

const DEMO = 'Demo data — simplified, not real airspace.';

export const AIRSPACES: Airspace[] = [
  {
    id: 'SFO-B',
    name: 'SFO Class B (core)',
    type: 'controlled',
    floorFt: 0,
    ceilingFt: 10000,
    polygon: circlePolygon({ lat: 37.6213, lon: -122.379 }, 4),
    authority: 'NorCal TRACON',
    notes: `Clearance required. ${DEMO}`,
  },
  {
    id: 'OAK-C',
    name: 'OAK Class C (core)',
    type: 'controlled',
    floorFt: 0,
    ceilingFt: 4000,
    polygon: circlePolygon({ lat: 37.7126, lon: -122.2197 }, 3),
    authority: 'Oakland Tower',
    notes: `Two-way radio contact required. ${DEMO}`,
  },
  {
    id: 'SJC-C',
    name: 'SJC Class C (core)',
    type: 'controlled',
    floorFt: 0,
    ceilingFt: 4000,
    polygon: circlePolygon({ lat: 37.3639, lon: -121.9289 }, 3),
    authority: 'San José Tower',
    notes: `Two-way radio contact required. ${DEMO}`,
  },
  {
    id: 'NUQ-R',
    name: 'Moffett Field Restricted Area',
    type: 'restricted',
    floorFt: 0,
    ceilingFt: 3000,
    polygon: circlePolygon({ lat: 37.4161, lon: -122.049 }, 1.5),
    authority: 'NASA Ames',
    notes: DEMO,
  },
  {
    id: 'ALC-P',
    name: 'Alcatraz Wildlife Protection Area',
    type: 'prohibited',
    floorFt: 0,
    ceilingFt: 2000,
    polygon: circlePolygon({ lat: 37.8267, lon: -122.423 }, 0.6),
    authority: 'Demo',
    notes: DEMO,
  },
];

/** A stadium TFR the server activates relative to its start time. */
export function stadiumTfr(activeFrom: number, activeTo: number): Airspace {
  return {
    id: 'TFR-LEVI',
    name: 'TFR — Stadium event (Santa Clara)',
    type: 'tfr',
    floorFt: 0,
    ceilingFt: 3000,
    polygon: circlePolygon({ lat: 37.4033, lon: -121.9694 }, 1.5),
    activeFrom,
    activeTo,
    authority: 'FAA (NOTAM)',
    notes: `Temporary flight restriction during event. ${DEMO}`,
  };
}

/** Far-away entry points used by the simulator for airliner arrivals/departures. */
export const AIRLINER_GATES = [
  { lat: 38.3, lon: -122.9 },
  { lat: 38.2, lon: -121.5 },
  { lat: 37.1, lon: -121.4 },
  { lat: 37.0, lon: -122.6 },
  { lat: 37.75, lon: -123.2 },
];
