import { useEffect, useRef, useState } from 'react';
import type { Airspace, Corridor, LiveSnapshot, Place, Route, RoutePreference, SearchResult, SlotWindow, Track, VehicleProfile, VehicleType } from '@air-maps/core';

export interface RegionData {
  region: { id: string; name: string; center: { lat: number; lon: number }; zoom: number; bounds: [number, number, number, number] };
  places: Place[];
  corridors: Corridor[];
  airspaces: Airspace[];
  vehicles: Record<VehicleType, VehicleProfile>;
}

export interface PlaceDetails {
  place: Place;
  live: { padsInUse: number; pads: number; queue: number } | null;
  slots: SlotWindow[];
  wind: { fromDeg: number; speedKt: number };
  airspace: Pick<Airspace, 'id' | 'name' | 'type' | 'floorFt' | 'ceilingFt'>[];
  corridors: { key: string; name: string; to: string }[];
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

export const api = {
  region: () => call<RegionData>('/api/region'),
  search: (q: string) => call<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(q)}`).then((r) => r.results),
  place: (id: string) => call<PlaceDetails>(`/api/places/${encodeURIComponent(id)}`),
  flight: (id: string) => call<{ track: Track; route: Route | null }>(`/api/flights/${encodeURIComponent(id)}`),
  routes: (req: { from: string; to: string; vehicle: VehicleType; preference: RoutePreference; departAt?: number }) =>
    call<{ routes: Route[] }>('/api/routes', { method: 'POST', body: JSON.stringify(req) }).then((r) => r.routes),
  startFlight: (req: { from: string; to: string; vehicle: VehicleType; preference: RoutePreference; routeId?: string }) =>
    call<{ flightId: string; route: Route; slot?: SlotWindow }>('/api/flights', { method: 'POST', body: JSON.stringify(req) }),
  endFlight: (id: string) => call<{ ok: true }>(`/api/flights/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  bookSlot: (id: string, at: number) =>
    call<{ booked: SlotWindow }>(`/api/vertiports/${encodeURIComponent(id)}/slots`, { method: 'POST', body: JSON.stringify({ at }) }),
};

export type ConnectionState = 'connecting' | 'live' | 'reconnecting';

/** Live WebSocket feed with automatic reconnect + exponential backoff. */
export function useLiveFeed() {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [state, setState] = useState<ConnectionState>('connecting');
  const receivedAt = useRef(0);

  useEffect(() => {
    let ws: WebSocket | undefined;
    let retry = 0;
    let timer: number | undefined;
    let closed = false;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/live`);
      ws.onopen = () => {
        retry = 0;
        setState('live');
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as LiveSnapshot;
        if (msg.type === 'snapshot') {
          receivedAt.current = performance.now();
          setSnapshot(msg);
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setState('reconnecting');
        timer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, []);

  return { snapshot, state, receivedAt };
}
