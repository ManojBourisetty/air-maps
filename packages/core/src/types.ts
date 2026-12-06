/** Geographic position. Longitude/latitude in degrees (WGS84). */
export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * Every class of thing that flies (gap M1). Grouped for UI filtering by VEHICLE_GROUPS.
 * - airliner / bizjet / light: fixed-wing (airway / direct routing)
 * - helicopter / evtol / drone / flying-car: low-altitude corridor routing
 * - rocket: space launch (hazard areas, no routing)
 * - balloon / glider / airship: other airspace users (shown + separated, not routed)
 */
export type VehicleType =
  | 'airliner'
  | 'bizjet'
  | 'light'
  | 'helicopter'
  | 'evtol'
  | 'drone'
  | 'flying-car'
  | 'rocket'
  | 'balloon'
  | 'glider'
  | 'airship';

export type RoutingMode = 'corridor' | 'airway' | 'none';

/** How much we trust a data source. Authenticated UTM intents > ADS-B > simulated. */
export type TrustLevel = 'authenticated' | 'cooperative' | 'unverified' | 'simulated';

export type TrackSource = 'sim' | 'adsb' | 'remote-id' | 'utm' | 'launch';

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
  region?: string;
  origin?: string;
  destination?: string;
  /** 0..1 progress along planned route, if known. */
  progress?: number;
  /** Corridor edge key + layer the aircraft is currently flying, if known. */
  corridor?: string;
  layerFt?: number;
  /** True for the user's own navigation flight. */
  isOwnship?: boolean;
  /** Flying car currently driving on the road (not airborne). */
  onRoad?: boolean;
}

export type PlaceKind = 'airport' | 'vertiport' | 'waypoint' | 'spaceport';

export interface Place extends LatLon {
  id: string;
  name: string;
  kind: PlaceKind;
  /** ICAO / IATA style code for airports, short code for vertiports. */
  code?: string;
  city?: string;
  country?: string;
  region?: string;
  /** Field elevation, ft MSL. */
  elevationFt: number;
  /** Number of landing pads (vertiports) — capacity for slot booking. */
  pads?: number;
  /** 0..1 — how sensitive the ground below is to noise (0 = water/industrial). */
  noiseSensitivity: number;
  /** Airports: direction (deg true) final approach comes FROM. */
  finalFromDeg?: number;
  /** Spaceports: launch azimuth (deg true). */
  launchAzimuthDeg?: number;
}

export type AirspaceType = 'prohibited' | 'restricted' | 'tfr' | 'controlled' | 'weather' | 'launch';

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
  /** Provenance (gap M13): where this came from and until when it may be relied on. */
  source?: string;
  validUntil?: number;
}

export type HazardKind = 'school' | 'hospital' | 'stadium' | 'power' | 'prison' | 'wildlife';

/** Ground-risk feature (gap M8): people or infrastructure below the flight path. */
export interface Hazard extends LatLon {
  id: string;
  name: string;
  kind: HazardKind;
  radiusNm: number;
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

/** National/regional rules (gap M2). Summaries for orientation — always verify with the authority. */
export interface Jurisdiction {
  id: string;
  name: string;
  authority: string;
  url: string;
  /** Unit used for altitudes in this jurisdiction's aviation system. */
  altitudeUnit: 'ft' | 'm';
  /** Typical maximum height for open-category drone flight, ft AGL. */
  droneMaxFt: number;
  droneMaxLabel: string;
  remoteId: string;
  authorization: string;
  uam: string;
}

export interface Region {
  id: string;
  name: string;
  country: string;
  jurisdiction: string;
  center: LatLon;
  zoom: number;
  bounds: [number, number, number, number];
  timezone: string;
  locale: string;
  /** Provenance of the region dataset. */
  dataSource: string;
  dataValidUntil: number;
}

export interface RegionData {
  region: Region;
  places: Place[];
  corridors: Corridor[];
  airspaces: Airspace[];
  hazards: Hazard[];
}

export interface VehicleProfile {
  type: VehicleType;
  label: string;
  routing: RoutingMode;
  cruiseKt: number;
  climbFpm: number;
  rangeNm: number;
  /** Required landing reserve as fraction of range. */
  reserveFraction: number;
  allowedLayersFt: number[];
  /** Airway vehicles: cruise altitude, ft. */
  cruiseAltFt?: number;
  /** Can drive on roads (flying cars). */
  roadable?: boolean;
  driveKt?: number;
  crewed: boolean;
}

export type RoutePreference = 'fastest' | 'least-congested' | 'quietest' | 'efficient';

export interface RouteRequest {
  /** Place id, or "@lat,lon" for an arbitrary point (door-to-door). */
  from: string;
  to: string;
  vehicle: VehicleType;
  preference?: RoutePreference;
  departAt?: number;
  alternatives?: boolean;
}

/** air = flying; ground = passenger travels by road/foot to the pad; drive = flying car drives itself. */
export type LegMode = 'air' | 'ground' | 'drive';

export interface RouteLeg {
  from: string;
  to: string;
  mode: LegMode;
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
  | 'weather-nearby'
  | 'intent-conflict'
  | 'airspace-conflict'
  | 'hazard-overflight';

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
  region?: string;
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

/** Aircraft that has left its planned 4-D route (gap M6). */
export interface ConformanceAlert {
  id: string;
  callsign: string;
  lateralNm: number;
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
  kind: PlaceKind | 'flight' | 'region';
  title: string;
  subtitle: string;
  lat: number;
  lon: number;
  score: number;
  region?: string;
}

export interface RegionSummary {
  id: string;
  name: string;
  country: string;
  center: LatLon;
  aircraft: number;
  alerts: number;
}

/** World-level layer sent with every snapshot: rockets, launch hazard areas, region summaries. */
export interface GlobalLayer {
  rockets: Track[];
  launchAreas: Airspace[];
  regions: RegionSummary[];
}

/** Live snapshot pushed to clients over WebSocket. */
export interface LiveSnapshot {
  type: 'snapshot';
  t: number;
  region: string | null;
  tracks: Track[];
  /** `${corridorKey}@${layerFt}` → load factor (0..1+). */
  congestion: Record<string, number>;
  vertiports: Record<string, { padsInUse: number; pads: number; queue: number }>;
  alerts: ConflictAlert[];
  conformance: ConformanceAlert[];
  weather: { wind: Wind; cells: Airspace[] };
  sources: { id: string; label: string; status: 'ok' | 'degraded' | 'offline'; tracks: number }[];
  global: GlobalLayer;
  replay?: boolean;
}

/** Result of "Can I fly here?" (gap M7). */
export interface FlyCheck {
  verdict: 'ok' | 'caution' | 'authorization' | 'prohibited';
  reasons: string[];
  zones: Pick<Airspace, 'id' | 'name' | 'type' | 'floorFt' | 'ceilingFt' | 'source'>[];
  hazards: (Hazard & { distanceNm: number })[];
  jurisdiction?: Jurisdiction;
  region?: string;
}
