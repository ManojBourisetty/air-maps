/** Geographic position. Longitude/latitude in degrees (WGS84). */
export interface LatLon {
  lat: number;
  lon: number;
}

export type VehicleType = 'airliner' | 'evtol' | 'drone' | 'helicopter';

/** How much we trust a data source. Authenticated UTM intents > ADS-B > simulated. */
export type TrustLevel = 'authenticated' | 'cooperative' | 'unverified' | 'simulated';

export type TrackSource = 'sim' | 'adsb' | 'remote-id' | 'utm';

/** A live aircraft as shown on the map. Altitudes are feet MSL, speeds knots. */
export interface Track {
  id: string;
  callsign: string;
  vehicle: VehicleType;
  lat: number;
  lon: number;
  altFt: number;
  headingDeg: number;
  groundSpeedKt: number;
  verticalRateFpm: number;
  source: TrackSource;
  trust: TrustLevel;
  /** Unix ms of the last real update from the source. */
  updatedAt: number;
  origin?: string;
  destination?: string;
  /** 0..1 progress along planned route, if known. */
  progress?: number;
  /** Corridor edge key + layer the aircraft is currently flying, if known. */
  corridor?: string;
  layerFt?: number;
  /** True for the user's own navigation flight. */
  isOwnship?: boolean;
}

export type PlaceKind = 'airport' | 'vertiport' | 'waypoint';

export interface Place extends LatLon {
  id: string;
  name: string;
  kind: PlaceKind;
  /** ICAO / IATA style code for airports, short code for vertiports. */
  code?: string;
  city?: string;
  /** Field elevation, ft MSL. */
  elevationFt: number;
  /** Number of landing pads (vertiports) — capacity for slot booking. */
  pads?: number;
  /** 0..1 — how sensitive the ground below is to noise (0 = water/industrial). */
  noiseSensitivity: number;
}

export type AirspaceType = 'prohibited' | 'restricted' | 'tfr' | 'controlled' | 'weather';

export interface Airspace {
  id: string;
  name: string;
  type: AirspaceType;
  floorFt: number;
  ceilingFt: number;
  /** Closed ring [lon, lat][] (GeoJSON order). */
  polygon: [number, number][];
  activeFrom?: number;
  activeTo?: number;
  authority?: string;
  notes?: string;
}

/** A sky corridor between two places, flyable on any of its altitude layers. */
export interface Corridor {
  key: string;
  from: string;
  to: string;
  name: string;
  layersFt: number[];
  /** Max aircraft simultaneously on one layer of this corridor. */
  capacityPerLayer: number;
}

export interface VehicleProfile {
  type: VehicleType;
  label: string;
  cruiseKt: number;
  climbFpm: number;
  rangeNm: number;
  /** Required landing reserve as fraction of range. */
  reserveFraction: number;
  allowedLayersFt: number[];
}

export type RoutePreference = 'fastest' | 'least-congested' | 'quietest' | 'efficient';

export interface RouteRequest {
  from: string;
  to: string;
  vehicle: VehicleType;
  preference?: RoutePreference;
  departAt?: number;
  alternatives?: boolean;
}

export interface RouteLeg {
  from: string;
  to: string;
  corridor: string;
  corridorName: string;
  layerFt: number;
  distanceNm: number;
  durationSec: number;
  headingDeg: number;
  congestion: number;
  instruction: string;
}

export type WarningCode =
  | 'clearance-required'
  | 'low-reserve'
  | 'congested'
  | 'slot-unavailable'
  | 'weather-nearby';

export interface RouteWarning {
  code: WarningCode;
  message: string;
}

export interface ProfilePoint {
  distanceNm: number;
  altFt: number;
}

export interface Route {
  id: string;
  preference: RoutePreference;
  label: string;
  vehicle: VehicleType;
  legs: RouteLeg[];
  /** Full path [lon, lat, altFt][] including vertical transitions. */
  path: [number, number, number][];
  profile: ProfilePoint[];
  distanceNm: number;
  durationSec: number;
  energyPct: number;
  maxAltFt: number;
  congestion: number;
  noiseScore: number;
  warnings: RouteWarning[];
  departAt: number;
  arriveAt: number;
  arrivalSlot?: SlotWindow;
}

export interface SlotWindow {
  start: number;
  end: number;
  capacity: number;
  booked: number;
}

export type AlertSeverity = 'advisory' | 'warning';

export interface ConflictAlert {
  id: string;
  a: string;
  b: string;
  severity: AlertSeverity;
  timeToCpaSec: number;
  horizontalNm: number;
  verticalFt: number;
  lat: number;
  lon: number;
}

export interface Wind {
  /** Direction the wind blows FROM, degrees true. */
  fromDeg: number;
  speedKt: number;
}

export interface SearchResult {
  id: string;
  kind: PlaceKind | 'flight';
  title: string;
  subtitle: string;
  lat: number;
  lon: number;
  score: number;
}

/** Live snapshot pushed to clients over WebSocket. */
export interface LiveSnapshot {
  type: 'snapshot';
  t: number;
  tracks: Track[];
  /** `${corridorKey}@${layerFt}` → load factor (0..1+). */
  congestion: Record<string, number>;
  vertiports: Record<string, { padsInUse: number; pads: number; queue: number }>;
  alerts: ConflictAlert[];
  weather: { wind: Wind; cells: Airspace[] };
  sources: { id: string; label: string; status: 'ok' | 'degraded' | 'offline'; tracks: number }[];
}
