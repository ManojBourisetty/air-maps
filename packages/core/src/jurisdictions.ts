import type { Jurisdiction } from './types.ts';

/**
 * Jurisdiction rule profiles (gap M2). These are orientation summaries so the UI can speak
 * each country's language of regulation — they are NOT legal advice and change often.
 * Always link users to the authority.
 */
export const JURISDICTIONS: Record<string, Jurisdiction> = {
  FAA: {
    id: 'FAA', name: 'United States', authority: 'Federal Aviation Administration', url: 'https://www.faa.gov/uas',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: '400 ft AGL (Part 107)',
    remoteId: 'Required (14 CFR Part 89, ASTM F3411 broadcast)',
    authorization: 'LAANC / FAA DroneZone for controlled airspace',
    uam: 'Powered-lift SFAR; vertiport design guidance',
  },
  UKCAA: {
    id: 'UKCAA', name: 'United Kingdom', authority: 'UK Civil Aviation Authority', url: 'https://www.caa.co.uk/drones',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: '120 m (400 ft)',
    remoteId: 'UK Remote ID requirements (phased from 2026)',
    authorization: 'Flight Restriction Zone permission from the aerodrome / ATC',
    uam: 'CAA Future of Flight programme',
  },
  EASA: {
    id: 'EASA', name: 'European Union', authority: 'EASA + national authorities', url: 'https://www.easa.europa.eu/en/domains/drones-air-mobility',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: '120 m (open category)',
    remoteId: 'Direct Remote ID (class C1+, EN 4709-002)',
    authorization: 'U-space service providers (Reg. 2021/664) / national portals',
    uam: 'EASA SC-VTOL, U-space framework',
  },
  GCAA: {
    id: 'GCAA', name: 'United Arab Emirates', authority: 'GCAA / Dubai Civil Aviation Authority', url: 'https://www.gcaa.gov.ae',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: 'Per DCAA/GCAA permit',
    remoteId: 'Registration and tracking per GCAA rules',
    authorization: 'DCAA / GCAA drone permits',
    uam: 'GCAA air-taxi regulatory framework',
  },
  CAAS: {
    id: 'CAAS', name: 'Singapore', authority: 'Civil Aviation Authority of Singapore', url: 'https://www.caas.gov.sg',
    altitudeUnit: 'ft', droneMaxFt: 200, droneMaxLabel: '200 ft AMSL without permit',
    remoteId: 'Check CAAS requirements',
    authorization: 'CAAS operator / activity permits',
    uam: 'CAAS AAM sandbox',
  },
  JCAB: {
    id: 'JCAB', name: 'Japan', authority: 'Japan Civil Aviation Bureau (MLIT)', url: 'https://www.mlit.go.jp/en/koku/',
    altitudeUnit: 'ft', droneMaxFt: 492, droneMaxLabel: '150 m AGL',
    remoteId: 'Mandatory for registered drones (since 2022)',
    authorization: 'DIPS 2.0 portal',
    uam: 'Advanced Air Mobility roadmap',
  },
  DGCA: {
    id: 'DGCA', name: 'India', authority: 'Directorate General of Civil Aviation', url: 'https://digitalsky.dgca.gov.in',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: '400 ft in green zones',
    remoteId: 'Per Drone Rules 2021 (NPNT)',
    authorization: 'DigitalSky airspace map (green / yellow / red zones)',
    uam: 'eVTOL certification framework in development',
  },
  CAAC: {
    id: 'CAAC', name: 'China', authority: 'Civil Aviation Administration of China', url: 'https://www.caac.gov.cn',
    altitudeUnit: 'm', droneMaxFt: 394, droneMaxLabel: '120 m (suitable airspace)',
    remoteId: 'Real-name registration + broadcast identification',
    authorization: 'UOM UAV operations platform',
    uam: 'eVTOL type certification (low-altitude economy)',
  },
  ANAC: {
    id: 'ANAC', name: 'Brazil', authority: 'ANAC / DECEA', url: 'https://www.gov.br/anac',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: '400 ft AGL',
    remoteId: 'Registration in SISANT',
    authorization: 'DECEA SARPAS',
    uam: 'ANAC eVTOL certification',
  },
  CASA: {
    id: 'CASA', name: 'Australia', authority: 'Civil Aviation Safety Authority', url: 'https://www.casa.gov.au/drones',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: '120 m AGL',
    remoteId: 'Check CASA requirements',
    authorization: 'CASA-verified drone safety apps',
    uam: 'AAM Strategic Roadmap',
  },
  KCAA: {
    id: 'KCAA', name: 'Kenya', authority: 'Kenya Civil Aviation Authority', url: 'https://www.kcaa.or.ke',
    altitudeUnit: 'ft', droneMaxFt: 400, droneMaxLabel: '400 ft AGL',
    remoteId: 'Registration per KCAA RPAS regulations',
    authorization: 'KCAA RPAS permits',
    uam: '—',
  },
};
