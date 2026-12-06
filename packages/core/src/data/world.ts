/**
 * Worldwide region registry (gap M2) — six continents, ten+ jurisdictions.
 *
 * Airports are real (approximate reference points). Vertiports are HYPOTHETICAL sites at
 * well-known city locations; corridors are auto-generated; restricted areas are simplified
 * demo volumes. NOT real aeronautical data.
 */
import { generateCorridors } from '../corridors.ts';
import { zonesAt } from '../airspace.ts';
import { circlePolygon } from '../geo.ts';
import type { Airspace, Hazard, HazardKind, Place, Region, RegionData } from '../types.ts';
import * as bayArea from './bay-area.ts';
import infrastructure from './generated/infrastructure.json' with { type: 'json' };
import { ADDED_SITES, ANNOUNCED_ROUTES, SITE_STATUS } from './announced.ts';

const VALID_UNTIL = Date.UTC(2027, 5, 30);
const SOURCE = 'Air Maps demo dataset v2 (hypothetical vertiports, generated corridors)';

type A = [code: string, icao: string, name: string, lat: number, lon: number, finalFromDeg: number, major?: boolean];
type V = [code: string, name: string, lat: number, lon: number, pads: number, noise: number];
type Z = [name: string, type: Airspace['type'], lat: number, lon: number, radiusNm: number, ceilingFt: number];
type H = [name: string, kind: HazardKind, lat: number, lon: number, radiusNm?: number];

interface RegionDef {
  id: string;
  prefix: string;
  name: string;
  city: string;
  country: string;
  jurisdiction: string;
  timezone: string;
  locale: string;
  center: [number, number];
  zoom: number;
  span: [number, number];
  airports: A[];
  vertiports: V[];
  zones?: Z[];
  hazards?: H[];
}

function defineRegion(d: RegionDef): RegionData {
  const [lat, lon] = d.center;
  const region: Region = {
    id: d.id,
    name: d.name,
    country: d.country,
    jurisdiction: d.jurisdiction,
    center: { lat, lon },
    zoom: d.zoom,
    bounds: [lon - d.span[0], lat - d.span[1], lon + d.span[0], lat + d.span[1]],
    timezone: d.timezone,
    locale: d.locale,
    dataSource: SOURCE,
    dataValidUntil: VALID_UNTIL,
  };
  const places: Place[] = [
    ...d.airports.map(([code, icao, name, la, lo, finalFromDeg]): Place => ({
      id: icao, name, kind: 'airport', code, city: d.city, country: d.country, region: d.id,
      lat: la, lon: lo, elevationFt: 50, pads: 4, noiseSensitivity: 0.2, finalFromDeg,
    })),
    ...d.vertiports.map(([code, name, la, lo, pads, noise]): Place => ({
      id: `${d.prefix}-${code}`, name, kind: 'vertiport', code, city: d.city, country: d.country, region: d.id,
      lat: la, lon: lo, elevationFt: 30, pads, noiseSensitivity: noise,
    })),
  ];
  const src = { source: SOURCE, validUntil: VALID_UNTIL };
  const airspaces: Airspace[] = [
    // Every airport gets a controlled-airspace core (clearance required) — major ones larger.
    ...d.airports.map(([code, icao, name, la, lo, , major]): Airspace => ({
      id: `${icao}-CTR`, name: `${code} controlled airspace (core)`, type: 'controlled', floorFt: 0,
      ceilingFt: major ? 5000 : 2500, polygon: circlePolygon({ lat: la, lon: lo }, major ? 4 : 2),
      authority: `${name} ATC`, notes: 'Clearance required. Demo volume.', ...src,
    })),
    ...(d.zones ?? []).map(([name, type, la, lo, r, ceil], i): Airspace => ({
      id: `${d.prefix}-Z${i + 1}`, name, type, floorFt: 0, ceilingFt: ceil,
      polygon: circlePolygon({ lat: la, lon: lo }, r), authority: d.jurisdiction, notes: 'Demo volume.', ...src,
    })),
  ];
  const hazards: Hazard[] = (d.hazards ?? []).map(([name, kind, la, lo, r], i) => ({
    id: `${d.prefix}-H${i + 1}`, name, kind, lat: la, lon: lo, radiusNm: r ?? (kind === 'stadium' ? 0.2 : 0.12),
  }));
  return { region, places, corridors: generateCorridors(places), airspaces, hazards };
}

/** Proposed sites: hand-placed planning locations (no published eVTOL vertiports exist in most cities yet). */
function markProposed(d: RegionData): RegionData {
  // Sites announced/built in the real world that the curated dataset did not have yet.
  const added: Place[] = Object.entries(ADDED_SITES)
    .filter(([id]) => id.startsWith(`${d.places.find((p) => p.kind === 'vertiport')?.id.split('-')[0]}-`))
    .map(([id, a]) => ({
      id, code: a.code, kind: 'vertiport', name: SITE_STATUS[id]?.name ?? a.code, city: d.region.name, country: d.region.country, region: d.region.id,
      lat: SITE_STATUS[id]!.lat!, lon: SITE_STATUS[id]!.lon!, elevationFt: a.elevationFt, pads: a.pads, noiseSensitivity: a.noise,
    }));
  return {
    ...d,
    places: [...d.places, ...added].map((p) => {
      if (p.kind === 'airport') return { ...p, status: 'existing', source: p.source ?? 'Airport reference point (public AIP)' };
      if (p.kind !== 'vertiport') return p;
      const real = SITE_STATUS[p.id];
      if (real) return { ...p, ...real };
      return { ...p, status: p.status ?? 'proposed', source: p.source ?? 'Air Maps planning dataset (concept site — not announced by any operator)' };
    }),
    corridors: [
      ...d.corridors.map((c) => ({ ...c, status: c.status ?? 'concept', source: c.source ?? 'Air Maps generated corridor (no city has published UAM corridors here)' })),
      ...ANNOUNCED_ROUTES.filter((r) => [...d.places, ...added].some((p) => p.id === r.from) && d.places.some((p) => p.id === r.to)).map((r) => ({
        key: `${r.from}|${r.to}`, from: r.from, to: r.to, name: r.name, layersFt: d.corridors[0]?.layersFt ?? [1000, 1500], capacityPerLayer: 4,
        status: 'concept' as const, source: r.source,
      })),
    ],
  };
}

/**
 * Overlay real-world infrastructure from open data (scripts/build-data.ts): existing heliports become
 * landing sites, hospital helipads and OSM features become ground hazards. Corridors are re-generated
 * so real heliports join the network.
 */
export function withInfrastructure(d: RegionData): RegionData {
  const infra = (infrastructure as { regions: Record<string, { heliports: { id: string; name: string; lat: number; lon: number; elevationFt: number; municipality: string }[]; hazards: { id: string; name: string; kind: string; lat: number; lon: number; source: string }[] }> }).regions[d.region.id];
  const base = markProposed(d);
  if (!infra) return base;
  const blocked = base.airspaces.filter((z) => z.type === 'prohibited' || z.type === 'restricted');
  const heliports: Place[] = infra.heliports.filter((h) => zonesAt(h, 0, blocked, 0).length === 0).map((h) => ({
    id: h.id, name: h.name, kind: 'vertiport', code: h.id.slice(3, 9), city: h.municipality || base.region.name, country: base.region.country,
    region: base.region.id, lat: h.lat, lon: h.lon, elevationFt: h.elevationFt, pads: 2, noiseSensitivity: 0.5,
    status: 'existing', source: 'OurAirports (public domain) — existing heliport; air-taxi use subject to operator approval',
  }));
  const hazards: Hazard[] = infra.hazards.map((h) => ({
    id: h.id, name: h.name, kind: h.kind as HazardKind, lat: h.lat, lon: h.lon, radiusNm: h.kind === 'stadium' ? 0.2 : 0.12, source: h.source,
  }));
  const places = [...base.places, ...heliports];
  const existingPairs = new Set(base.corridors.flatMap((c) => [`${c.from}|${c.to}`, `${c.to}|${c.from}`]));
  const extra = generateCorridors(places).filter(
    (c) => (c.from.startsWith('HP-') || c.to.startsWith('HP-') || c.from in ADDED_SITES || c.to in ADDED_SITES) && !existingPairs.has(`${c.from}|${c.to}`),
  ).map((c) => ({ ...c, status: 'concept' as const, source: 'Air Maps generated corridor' }));
  return {
    ...base,
    region: { ...base.region, dataSource: `${base.region.dataSource} + ${(infrastructure as { sources: string[] }).sources.join(', ')}` },
    places,
    corridors: [...base.corridors, ...extra],
    hazards: [...base.hazards, ...hazards],
  };
}

export const REGIONS: RegionData[] = [
  bayArea.REGION_DATA,
  defineRegion({
    id: 'new-york', prefix: 'NYC', name: 'New York', city: 'New York', country: 'US', jurisdiction: 'FAA',
    timezone: 'America/New_York', locale: 'en-US', center: [40.73, -73.95], zoom: 10, span: [0.45, 0.3],
    airports: [
      ['JFK', 'KJFK', 'John F. Kennedy International', 40.6413, -73.7781, 130, true],
      ['LGA', 'KLGA', 'LaGuardia', 40.7769, -73.874, 40, true],
      ['EWR', 'KEWR', 'Newark Liberty International', 40.6895, -74.1745, 220, true],
      ['TEB', 'KTEB', 'Teterboro', 40.8501, -74.0608, 190],
    ],
    vertiports: [
      ['DMH', 'Downtown Manhattan Heliport', 40.7012, -74.0091, 4, 0.8],
      ['E34', 'East 34th Street Heliport', 40.7425, -73.9718, 3, 0.9],
      ['W30', 'West 30th Street Heliport', 40.7547, -74.0076, 3, 0.9],
      ['BNY', 'Brooklyn Navy Yard Vertiport', 40.702, -73.97, 3, 0.6],
      ['JCY', 'Jersey City Liberty Vertiport', 40.704, -74.056, 3, 0.5],
      ['LIC', 'Long Island City Vertiport', 40.7447, -73.9485, 3, 0.7],
    ],
    hazards: [
      ['Yankee Stadium', 'stadium', 40.8296, -73.9262],
      ['NewYork-Presbyterian Hospital', 'hospital', 40.8404, -73.9419],
      ['Bellevue Hospital', 'hospital', 40.7392, -73.9754],
    ],
  }),
  defineRegion({
    id: 'london', prefix: 'LON', name: 'London', city: 'London', country: 'GB', jurisdiction: 'UKCAA',
    timezone: 'Europe/London', locale: 'en-GB', center: [51.45, -0.15], zoom: 9.4, span: [0.55, 0.4],
    airports: [
      ['LHR', 'EGLL', 'London Heathrow', 51.47, -0.4543, 90, true],
      ['LCY', 'EGLC', 'London City', 51.5053, 0.0553, 90],
      ['LGW', 'EGKK', 'London Gatwick', 51.1537, -0.1821, 80, true],
    ],
    vertiports: [
      ['BAT', 'Battersea Heliport', 51.47, -0.179, 3, 0.7],
      ['CWF', 'Canary Wharf Vertiport', 51.5054, -0.0235, 4, 0.7],
      ['KGX', "King's Cross Vertiport", 51.5308, -0.1238, 3, 0.9],
      ['STR', 'Stratford Vertiport', 51.543, -0.009, 3, 0.7],
      ['WEM', 'Wembley Park Vertiport', 51.5605, -0.2835, 2, 0.7],
      ['CRO', 'Croydon Vertiport', 51.3762, -0.0982, 2, 0.6],
    ],
    zones: [['Central London restricted area', 'restricted', 51.501, -0.1416, 0.7, 2500]],
    hazards: [
      ['Wembley Stadium', 'stadium', 51.556, -0.2796],
      ["St Thomas' Hospital", 'hospital', 51.4987, -0.1186],
      ['Royal London Hospital', 'hospital', 51.5188, -0.0597],
    ],
  }),
  defineRegion({
    id: 'paris', prefix: 'PAR', name: 'Paris', city: 'Paris', country: 'FR', jurisdiction: 'EASA',
    timezone: 'Europe/Paris', locale: 'fr-FR', center: [48.86, 2.33], zoom: 9.6, span: [0.5, 0.3],
    airports: [
      ['CDG', 'LFPG', 'Paris Charles de Gaulle', 49.0097, 2.5479, 90, true],
      ['ORY', 'LFPO', 'Paris Orly', 48.7262, 2.3652, 60, true],
      ['LBG', 'LFPB', 'Paris Le Bourget', 48.9694, 2.4414, 70],
    ],
    vertiports: [
      ['ISY', 'Paris Issy-les-Moulineaux Heliport', 48.833, 2.273, 3, 0.7],
      ['DEF', 'La Défense Vertiport', 48.8924, 2.236, 3, 0.8],
      ['GDL', 'Gare de Lyon Vertiport', 48.8443, 2.3744, 3, 0.9],
      ['STD', 'Saint-Denis Vertiport', 48.93, 2.345, 2, 0.7],
      ['PCX', 'Pontoise–Cormeilles Vertiport', 49.0966, 2.0408, 3, 0.3],
      ['VER', 'Versailles Vertiport', 48.8049, 2.1204, 2, 0.6],
    ],
    zones: [['Central Paris prohibited area', 'prohibited', 48.8566, 2.3122, 1.6, 6500]],
    hazards: [
      ['Stade de France', 'stadium', 48.9245, 2.3602],
      ['Pitié-Salpêtrière Hospital', 'hospital', 48.838, 2.365],
      ['Parc des Princes', 'stadium', 48.8414, 2.253],
    ],
  }),
  defineRegion({
    id: 'dubai', prefix: 'DXB', name: 'Dubai', city: 'Dubai', country: 'AE', jurisdiction: 'GCAA',
    timezone: 'Asia/Dubai', locale: 'ar-AE', center: [25.12, 55.25], zoom: 9.8, span: [0.4, 0.3],
    airports: [
      ['DXB', 'OMDB', 'Dubai International', 25.2532, 55.3657, 300, true],
      ['DWC', 'OMDW', 'Al Maktoum International', 24.8962, 55.1614, 300, true],
    ],
    vertiports: [
      ['DTN', 'Downtown Dubai Vertiport', 25.1866, 55.2725, 4, 0.8],
      ['PLM', 'Palm Jumeirah Vertiport', 25.1304, 55.1171, 3, 0.6],
      ['MAR', 'Dubai Marina Vertiport', 25.0805, 55.1403, 3, 0.7],
      ['CRK', 'Dubai Creek Harbour Vertiport', 25.2, 55.35, 3, 0.5],
      ['EXP', 'Expo City Vertiport', 24.9621, 55.1465, 3, 0.3],
    ],
    hazards: [['Rashid Hospital', 'hospital', 25.2366, 55.3168], ['Dubai Sports City', 'stadium', 25.0393, 55.2232]],
  }),
  defineRegion({
    id: 'singapore', prefix: 'SGP', name: 'Singapore', city: 'Singapore', country: 'SG', jurisdiction: 'CAAS',
    timezone: 'Asia/Singapore', locale: 'en-SG', center: [1.35, 103.83], zoom: 10.4, span: [0.3, 0.17],
    airports: [
      ['SIN', 'WSSS', 'Singapore Changi', 1.3644, 103.9915, 200, true],
      ['XSP', 'WSSL', 'Seletar', 1.417, 103.8678, 210],
    ],
    vertiports: [
      ['MBS', 'Marina Bay Vertiport', 1.2834, 103.8607, 4, 0.8],
      ['JUR', 'Jurong East Vertiport', 1.3329, 103.7436, 3, 0.7],
      ['WDL', 'Woodlands Vertiport', 1.436, 103.7865, 3, 0.6],
      ['SEN', 'Sentosa Vertiport', 1.2494, 103.8303, 2, 0.5],
      ['PGL', 'Punggol Vertiport', 1.4043, 103.902, 3, 0.6],
    ],
    zones: [
      ['Paya Lebar Air Base (military)', 'restricted', 1.3604, 103.9097, 2, 5000],
      ['Tengah Air Base (military)', 'restricted', 1.3871, 103.7088, 2, 5000],
    ],
    hazards: [['Singapore General Hospital', 'hospital', 1.2794, 103.8343], ['National Stadium', 'stadium', 1.3043, 103.8747]],
  }),
  defineRegion({
    id: 'tokyo', prefix: 'TYO', name: 'Tokyo', city: 'Tokyo', country: 'JP', jurisdiction: 'JCAB',
    timezone: 'Asia/Tokyo', locale: 'ja-JP', center: [35.62, 139.78], zoom: 9.8, span: [0.45, 0.28],
    airports: [['HND', 'RJTT', 'Tokyo Haneda', 35.5494, 139.7798, 160, true]],
    vertiports: [
      ['TKH', 'Tokyo Heliport (Shin-Kiba)', 35.637, 139.837, 4, 0.5],
      ['SJK', 'Shinjuku Vertiport', 35.6896, 139.7006, 3, 0.9],
      ['ODB', 'Odaiba Vertiport', 35.6268, 139.7766, 3, 0.6],
      ['YKH', 'Yokohama Minato Mirai Vertiport', 35.456, 139.6322, 3, 0.7],
      ['MKH', 'Makuhari Vertiport', 35.648, 140.042, 3, 0.5],
      ['IKB', 'Ikebukuro Vertiport', 35.7295, 139.7109, 2, 0.9],
    ],
    zones: [['Imperial Palace prohibited area', 'prohibited', 35.6852, 139.7528, 0.6, 3000]],
    hazards: [['Tokyo Dome', 'stadium', 35.7056, 139.7519], ['St. Luke’s International Hospital', 'hospital', 35.6672, 139.7772]],
  }),
  defineRegion({
    id: 'mumbai', prefix: 'BOM', name: 'Mumbai', city: 'Mumbai', country: 'IN', jurisdiction: 'DGCA',
    timezone: 'Asia/Kolkata', locale: 'hi-IN', center: [19.07, 72.9], zoom: 10, span: [0.3, 0.25],
    airports: [
      ['BOM', 'VABB', 'Chhatrapati Shivaji Maharaj International', 19.0896, 72.8656, 270, true],
      ['NMI', 'VANM', 'Navi Mumbai International', 18.994, 73.065, 260, true],
      ['JUH', 'VAJJ', 'Juhu Aerodrome', 19.0981, 72.8342, 260],
    ],
    vertiports: [
      ['BKC', 'Bandra Kurla Complex Vertiport', 19.066, 72.868, 3, 0.8],
      ['NRP', 'Nariman Point Vertiport', 18.9256, 72.8242, 3, 0.8],
      ['POW', 'Powai Vertiport', 19.1176, 72.906, 3, 0.7],
      ['THN', 'Thane Vertiport', 19.2183, 72.9781, 3, 0.7],
    ],
    zones: [['Trombay sensitive area', 'prohibited', 19.017, 72.92, 1.5, 5000]],
    hazards: [['Wankhede Stadium', 'stadium', 18.9389, 72.8258], ['KEM Hospital', 'hospital', 19.0029, 72.842]],
  }),
  defineRegion({
    id: 'shenzhen', prefix: 'SZX', name: 'Shenzhen', city: 'Shenzhen', country: 'CN', jurisdiction: 'CAAC',
    timezone: 'Asia/Shanghai', locale: 'zh-CN', center: [22.6, 114.02], zoom: 10, span: [0.35, 0.2],
    airports: [['SZX', 'ZGSZ', "Shenzhen Bao'an International", 22.6393, 113.8108, 150, true]],
    vertiports: [
      ['FTN', 'Futian CBD Vertiport', 22.5431, 114.0579, 4, 0.9],
      ['NSN', 'Nanshan Science Park Vertiport', 22.54, 113.95, 3, 0.8],
      ['SKU', 'Shekou Port Vertiport', 22.485, 113.91, 3, 0.5],
      ['LHU', 'Luohu Vertiport', 22.548, 114.132, 3, 0.9],
      ['LGG', 'Longgang Vertiport', 22.72, 114.247, 3, 0.7],
      ['GML', 'Guangming Vertiport', 22.749, 113.935, 2, 0.5],
    ],
    hazards: [['Shenzhen Universiade Center', 'stadium', 22.6975, 114.2133], ['Peking University Shenzhen Hospital', 'hospital', 22.556, 114.0306]],
  }),
  defineRegion({
    id: 'sao-paulo', prefix: 'SAO', name: 'São Paulo', city: 'São Paulo', country: 'BR', jurisdiction: 'ANAC',
    timezone: 'America/Sao_Paulo', locale: 'pt-BR', center: [-23.56, -46.65], zoom: 9.8, span: [0.35, 0.22],
    airports: [
      ['GRU', 'SBGR', 'São Paulo/Guarulhos International', -23.4356, -46.4731, 270, true],
      ['CGH', 'SBSP', 'Congonhas', -23.6261, -46.6564, 350, true],
      ['MTE', 'SBMT', 'Campo de Marte', -23.5091, -46.6378, 300],
    ],
    vertiports: [
      ['PAU', 'Avenida Paulista Vertiport', -23.5614, -46.6559, 4, 0.9],
      ['FLM', 'Faria Lima Vertiport', -23.5868, -46.6825, 4, 0.9],
      ['ALP', 'Alphaville Vertiport', -23.499, -46.849, 3, 0.6],
      ['ABC', 'Santo André Vertiport', -23.6639, -46.5383, 3, 0.7],
      ['MRB', 'Morumbi Vertiport', -23.6, -46.72, 3, 0.8],
    ],
    hazards: [['Estádio do Morumbi', 'stadium', -23.6, -46.7222], ['Hospital das Clínicas', 'hospital', -23.5572, -46.6688]],
  }),
  defineRegion({
    id: 'sydney', prefix: 'SYD', name: 'Sydney', city: 'Sydney', country: 'AU', jurisdiction: 'CASA',
    timezone: 'Australia/Sydney', locale: 'en-AU', center: [-33.87, 151.05], zoom: 9.8, span: [0.45, 0.25],
    airports: [
      ['SYD', 'YSSY', 'Sydney Kingsford Smith', -33.9399, 151.1753, 160, true],
      ['BWU', 'YSBK', 'Bankstown', -33.9244, 150.9883, 290],
      ['WSI', 'YSWS', 'Western Sydney International', -33.881, 150.719, 230, true],
    ],
    vertiports: [
      ['BRG', 'Barangaroo Vertiport', -33.861, 151.201, 4, 0.9],
      ['PRM', 'Parramatta Vertiport', -33.815, 151.0011, 3, 0.8],
      ['MNL', 'Manly Vertiport', -33.7969, 151.285, 2, 0.7],
      ['MQP', 'Macquarie Park Vertiport', -33.776, 151.12, 3, 0.6],
      ['CRN', 'Cronulla Vertiport', -34.055, 151.153, 2, 0.6],
    ],
    zones: [['Holsworthy military area', 'restricted', -34.03, 150.95, 3, 5000]],
    hazards: [['Accor Stadium', 'stadium', -33.8473, 151.0634], ['Royal Prince Alfred Hospital', 'hospital', -33.8892, 151.1832]],
  }),
  defineRegion({
    id: 'nairobi', prefix: 'NBO', name: 'Nairobi', city: 'Nairobi', country: 'KE', jurisdiction: 'KCAA',
    timezone: 'Africa/Nairobi', locale: 'en-KE', center: [-1.2, 36.88], zoom: 9.8, span: [0.4, 0.32],
    airports: [
      ['NBO', 'HKJK', 'Jomo Kenyatta International', -1.3192, 36.9278, 240, true],
      ['WIL', 'HKNW', 'Wilson Airport', -1.3217, 36.8148, 70],
    ],
    vertiports: [
      ['CBD', 'Nairobi CBD Vertiport', -1.2864, 36.8172, 3, 0.9],
      ['WST', 'Westlands Vertiport', -1.2576, 36.8008, 3, 0.8],
      ['KRN', 'Karen Vertiport', -1.3197, 36.7076, 2, 0.5],
      ['THK', 'Thika Vertiport', -1.0333, 37.0693, 2, 0.4],
      ['RUA', 'Ruaka Vertiport', -1.2054, 36.7745, 2, 0.6],
    ],
    zones: [['Nairobi National Park (wildlife)', 'restricted', -1.37, 36.85, 2.5, 2000]],
    hazards: [['Kenyatta National Hospital', 'hospital', -1.3011, 36.8073], ['Moi International Sports Centre', 'stadium', -1.2297, 36.8915]],
  }),
].map(withInfrastructure);

export const REGION_BY_ID = new Map(REGIONS.map((r) => [r.region.id, r]));

/** Region whose bounds contain the point (or undefined in the open world). */
export function regionAt(p: { lat: number; lon: number }): RegionData | undefined {
  return REGIONS.find(({ region: { bounds: [w, s, e, n] } }) => p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n);
}

/** Spaceports worldwide (gap M9) with nominal launch azimuths. */
export const SPACEPORTS: Place[] = (
  [
    ['CCSFS', 'Cape Canaveral', 'US', 28.5619, -80.5773, 90],
    ['VSFB', 'Vandenberg Space Force Base', 'US', 34.6321, -120.6106, 180],
    ['STARBASE', 'Starbase (Boca Chica)', 'US', 25.9972, -97.156, 95],
    ['WALLOPS', 'Wallops Flight Facility', 'US', 37.8433, -75.4781, 120],
    ['KOUROU', 'Guiana Space Centre (Kourou)', 'GF', 5.239, -52.768, 90],
    ['BAIKONUR', 'Baikonur Cosmodrome', 'KZ', 45.92, 63.342, 60],
    ['SHAR', 'Satish Dhawan Space Centre', 'IN', 13.7199, 80.2304, 135],
    ['WENCHANG', 'Wenchang Space Launch Site', 'CN', 19.6145, 110.951, 110],
    ['JIUQUAN', 'Jiuquan Satellite Launch Center', 'CN', 40.958, 100.291, 150],
    ['TNSC', 'Tanegashima Space Center', 'JP', 30.4, 130.97, 110],
    ['MAHIA', 'Rocket Lab Launch Complex 1 (Mahia)', 'NZ', -39.2615, 177.8649, 90],
    ['SAXAVORD', 'SaxaVord Spaceport', 'GB', 60.815, -0.765, 0],
    ['ANDOYA', 'Andøya Spaceport', 'NO', 69.294, 16.02, 0],
  ] as [string, string, string, number, number, number][]
).map(([id, name, country, lat, lon, az]) => ({
  id, name, kind: 'spaceport', code: id, country, lat, lon, elevationFt: 10, noiseSensitivity: 0, launchAzimuthDeg: az,
}));

export const ALL_PLACES: Place[] = [...REGIONS.flatMap((r) => r.places), ...SPACEPORTS];
export const PLACE_BY_ID = new Map(ALL_PLACES.map((p) => [p.id, p]));
