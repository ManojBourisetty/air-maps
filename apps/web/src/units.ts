import { FT_TO_M, KT_TO_KMH, NM_TO_KM } from '@air-maps/core';

export type Units = 'aviation' | 'metric';

/** Display timezone: the region's local time, so a London board reads London time wherever the viewer is. */
let displayTz: string | undefined;
export const setDisplayTimezone = (tz?: string) => void (displayTz = tz);

export const fmt = {
  alt: (ft: number, u: Units) => {
    if (ft >= 100_000) return `${Math.round(ft * FT_TO_M / 1000).toLocaleString()} km`; // rockets: space altitudes
    return u === 'metric' ? `${Math.round(ft * FT_TO_M).toLocaleString()} m` : `${Math.round(ft).toLocaleString()} ft`;
  },
  speed: (kt: number, u: Units) => (u === 'metric' ? `${Math.round(kt * KT_TO_KMH).toLocaleString()} km/h` : `${Math.round(kt).toLocaleString()} kt`),
  dist: (nm: number, u: Units) => (u === 'metric' ? `${(nm * NM_TO_KM).toFixed(nm > 100 ? 0 : 1)} km` : `${nm.toFixed(nm > 100 ? 0 : 1)} nm`),
  vs: (fpm: number, u: Units) =>
    u === 'metric' ? `${(fpm * FT_TO_M / 60).toFixed(1)} m/s` : `${fpm > 0 ? '+' : ''}${Math.round(fpm).toLocaleString()} fpm`,
  duration: (sec: number) => {
    const m = Math.round(sec / 60);
    return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  },
  clock: (t: number, tz = displayTz) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: tz }),
  date: (t: number) => new Date(t).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }),
  heading: (d: number) => `${String(Math.round(d) % 360).padStart(3, '0')}°`,
};

export const VEHICLE_COLORS: Record<string, string> = {
  airliner: '#1a73e8',
  bizjet: '#3949ab',
  light: '#0097a7',
  evtol: '#8e24aa',
  drone: '#00897b',
  helicopter: '#f57c00',
  'flying-car': '#c2185b',
  rocket: '#d50000',
  balloon: '#e65100',
  glider: '#558b2f',
  airship: '#6d4c41',
  ownship: '#0b57d0',
};

export const VEHICLE_LABEL: Record<string, string> = {
  airliner: 'Airliner',
  bizjet: 'Business jet',
  light: 'Light aircraft',
  evtol: 'Air taxi',
  drone: 'Drone',
  helicopter: 'Helicopter',
  'flying-car': 'Flying car',
  rocket: 'Rocket',
  balloon: 'Balloon',
  glider: 'Glider',
  airship: 'Airship',
};

export const VEHICLE_EMOJI: Record<string, string> = {
  evtol: '🛩️', drone: '🛸', helicopter: '🚁', 'flying-car': '🚗', light: '🛫', bizjet: '✈️', airliner: '✈️',
  rocket: '🚀', balloon: '🎈', glider: '🪂', airship: '🛸',
};

export function loadColor(load: number): string {
  if (load < 0.4) return '#1e8e3e';
  if (load < 0.7) return '#f9ab00';
  if (load < 1) return '#d93025';
  return '#7f0000';
}
