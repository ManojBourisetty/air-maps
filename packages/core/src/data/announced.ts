import type { Place } from '../types.ts';

/**
 * Real-world status of curated landing sites, with sources (checked December 2026). Anything not listed here stays a
 * "proposed" Air Maps planning concept. Coordinates of new sites are approximate (operator site plans are not public).
 */
export const SITE_STATUS: Record<string, Partial<Place> & { status: NonNullable<Place['status']>; source: string }> = {
  // ---- Dubai: RTA × Joby × Skyports network (first commercial vertiports)
  'DXB-VDX': {
    name: 'Dubai International Vertiport (VDX)', lat: 25.2486, lon: 55.3537, status: 'existing',
    statusNote: 'Certified by GCAA for commercial eVTOL operations, July 2026',
    source: 'Skyports — Dubai vertiport network (skyports.net/skyports/uea/dubai); RTA / Dubai Media Office',
  },
  'DXB-MAR': {
    name: 'Dubai Marina Vertiport (VMR)', status: 'existing',
    statusNote: 'Completed and certified Nov 2026 — first permanent vertiport-to-vertiport route (VMR ↔ VDX)',
    source: 'The National, 18 Nov 2026; Gulf Today, 18 Nov 2026; Skyports',
  },
  'DXB-DTN': { status: 'announced', statusNote: 'Under development (RTA initial four-station network)', source: 'Skyports — Dubai vertiport network; RTA' },
  'DXB-PLM': { status: 'announced', statusNote: 'Under development (RTA initial four-station network)', source: 'Skyports — Dubai vertiport network; RTA' },
  // ---- New York: existing heliports in the Archer/United and Joby/Delta announced networks
  'NYC-DMH': {
    name: 'Downtown Skyport (Downtown Manhattan Heliport)', status: 'existing',
    statusNote: 'Operating heliport; Joby eVTOL flight Nov 2024; in Archer/United and Joby/Delta networks',
    source: 'Archer & United NYC network, Apr 2025 (AIN); Joby NYC (jobyaviation.com/locations/nyc)',
  },
  'NYC-E34': { status: 'existing', statusNote: 'Operating heliport; in Archer/United announced network', source: 'Archer & United NYC network, Apr 2025 (AIN)' },
  'NYC-W30': { status: 'existing', statusNote: 'Operating heliport; in Archer/United announced network', source: 'Archer & United NYC network, Apr 2025 (AIN)' },
  // ---- Paris: Groupe ADP sites
  'PAR-ISY': { status: 'existing', statusNote: 'Paris Heliport (Issy-les-Moulineaux), Groupe ADP', source: 'Groupe ADP / Volocopter Paris routes' },
  'PAR-PCX': { status: 'existing', statusNote: 'Integrated vertiport at Pontoise–Cormeilles airfield, inaugurated Nov 2022', source: 'Choose Paris Region; Volocopter newsroom (Paris AAM testbed)' },
  // ---- Existing heliports
  'LON-BAT': { status: 'existing', statusNote: 'London Heliport (Battersea)', source: 'UK AIP (EGLW)' },
  'TYO-TKH': { status: 'existing', statusNote: 'Tokyo Heliport (Shin-Kiba)', source: 'Japan AIP (RJTI)' },
};

/** Sites to add that the curated dataset did not have. */
export const ADDED_SITES: Record<string, { code: string; pads: number; noise: number; elevationFt: number }> = {
  'DXB-VDX': { code: 'VDX', pads: 4, noise: 0.3, elevationFt: 30 },
};

/** Operator routes that have been announced (the airspace path itself is not published, so geometry is a concept). */
export const ANNOUNCED_ROUTES: { from: string; to: string; name: string; source: string }[] = [
  { from: 'DXB-VDX', to: 'DXB-MAR', name: 'VDX ⇄ Dubai Marina (Joby / RTA route)', source: 'Announced operator route (Skyports, Nov 2026); exact airspace path not published' },
];
