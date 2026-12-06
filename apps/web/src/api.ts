import { useEffect, useRef, useState } from 'react';
import type {
  Airspace, Corridor, FlyCheck, Hazard, Jurisdiction, LiveSnapshot, Place, Region, Route, RoutePreference, SearchResult, SlotWindow, Track,
  VehicleProfile, VehicleType,
} from '@air-maps/core';

export interface RegionData {
  region: Region;
  jurisdiction: Jurisdiction;
  places: Place[];
  corridors: Corridor[];
  airspaces: Airspace[];
  hazards: Hazard[];
  vehicles: Record<VehicleType, VehicleProfile>;
}

export interface WorldInfo {
  regions: (Region & { jurisdiction: Jurisdiction })[];
  spaceports: Place[];
  vehicles: Record<VehicleType, VehicleProfile>;
  vehicleGroups: { id: string; label: string; types: VehicleType[] }[];
  jurisdictions: Record<string, Jurisdiction>;
}

export interface BoardEntry { id: string; callsign: string; vehicle: string; place: string; time: number; status: string }

export interface PlaceDetails {
  place: Place;
  region: string | null;
  timezone?: string;
  jurisdiction?: Jurisdiction;
  live: { padsInUse: number; pads: number; queue: number } | null;
  slots: SlotWindow[];
  wind: { fromDeg: number; speedKt: number } | null;
  airspace: (Pick<Airspace, 'id' | 'name' | 'type' | 'floorFt' | 'ceilingFt' | 'source' | 'validUntil'>)[];
  corridors: { key: string; name: string; to: string }[];
  board: { arrivals: BoardEntry[]; departures: BoardEntry[] };
  hazards?: Hazard[];
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? res.statusText, res.status, body.code);
  return body as T;
}

export interface RouteRequest { from: string; to: string; vehicle: VehicleType; preference: RoutePreference; departAt?: number; routeId?: string }

export const api = {
  world: () => call<WorldInfo>('/api/regions'),
  region: (id: string) => call<RegionData>(`/api/regions/${encodeURIComponent(id)}`),
  search: (q: string) => call<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(q)}`).then((r) => r.results),
  place: (id: string) => call<PlaceDetails>(`/api/places/${encodeURIComponent(id)}`),
  flight: (id: string) => call<{ track: Track; route: Route | null; region: string | null }>(`/api/flights/${encodeURIComponent(id)}`),
  routes: (req: RouteRequest) => call<{ routes: Route[] }>('/api/routes', { method: 'POST', body: JSON.stringify(req) }).then((r) => r.routes),
  startFlight: (req: RouteRequest) =>
    call<{ flightId: string; route: Route; slot?: SlotWindow; region: string }>('/api/flights', { method: 'POST', body: JSON.stringify(req) }),
  endFlight: (id: string) => call<{ ok: true }>(`/api/flights/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  bookSlot: (id: string, at: number) =>
    call<{ booked: SlotWindow }>(`/api/vertiports/${encodeURIComponent(id)}/slots`, { method: 'POST', body: JSON.stringify({ at }) }),
  check: (lat: number, lon: number, altFt: number, vehicle: VehicleType) =>
    call<FlyCheck>(`/api/check?lat=${lat}&lon=${lon}&alt=${altFt}&vehicle=${vehicle}`),
  replay: (region: string, t: number) =>
    call<{ range: [number, number] | null; snapshot: LiveSnapshot | null }>(`/api/replay?region=${encodeURIComponent(region)}&t=${t}`),
};

export type ConnectionState = 'connecting' | 'live' | 'reconnecting';

/** Live WebSocket feed for one region (null = world view), with reconnect + exponential backoff. */
export function useLiveFeed(region: string | null) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [state, setState] = useState<ConnectionState>('connecting');
  const receivedAt = useRef(0);
  const ws = useRef<WebSocket | undefined>(undefined);
  const regionRef = useRef(region);
  regionRef.current = region;

  useEffect(() => {
    let retry = 0;
    let timer: number | undefined;
    let closed = false;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const sock = new WebSocket(`${proto}://${location.host}/live?region=${regionRef.current ?? 'world'}`);
      ws.current = sock;
      sock.onopen = () => {
        retry = 0;
        setState('live');
      };
      sock.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as LiveSnapshot;
        if (msg.type === 'snapshot' && msg.region === regionRef.current) {
          receivedAt.current = performance.now();
          setSnapshot(msg);
        }
      };
      sock.onclose = () => {
        if (closed) return;
        setState('reconnecting');
        timer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws.current?.close();
    };
  }, []);

  // Switch regions over the open socket.
  useEffect(() => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ type: 'subscribe', region }));
  }, [region]);

  return { snapshot, state, receivedAt };
}
