import { FT_TO_M, KT_TO_KMH, NM_TO_KM } from '@air-maps/core';

export type Units = 'aviation' | 'metric';

export const fmt = {
  alt: (ft: number, u: Units) => (u === 'metric' ? `${Math.round(ft * FT_TO_M).toLocaleString()} m` : `${Math.round(ft).toLocaleString()} ft`),
  speed: (kt: number, u: Units) => (u === 'metric' ? `${Math.round(kt * KT_TO_KMH)} km/h` : `${Math.round(kt)} kt`),
  dist: (nm: number, u: Units) => (u === 'metric' ? `${(nm * NM_TO_KM).toFixed(1)} km` : `${nm.toFixed(1)} nm`),
  vs: (fpm: number, u: Units) =>
    u === 'metric' ? `${(fpm * FT_TO_M / 60).toFixed(1)} m/s` : `${fpm > 0 ? '+' : ''}${Math.round(fpm)} fpm`,
  duration: (sec: number) => {
    const m = Math.round(sec / 60);
    return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  },
  clock: (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  heading: (d: number) => `${String(Math.round(d) % 360).padStart(3, '0')}°`,
};

export const VEHICLE_COLORS: Record<string, string> = {
  airliner: '#1a73e8',
  evtol: '#8e24aa',
  drone: '#00897b',
  helicopter: '#f57c00',
  ownship: '#0b57d0',
};

export const VEHICLE_LABEL: Record<string, string> = {
  airliner: 'Airliner',
  evtol: 'Air taxi',
  drone: 'Drone',
  helicopter: 'Helicopter',
};

export function loadColor(load: number): string {
  if (load < 0.4) return '#1e8e3e';
  if (load < 0.7) return '#f9ab00';
  if (load < 1) return '#d93025';
  return '#7f0000';
}
