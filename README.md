# Air Maps ✈️🗺️

**Google Maps for the sky.** Air Maps is a live map with search, directions, traffic and navigation
for low-altitude airspace. It covers air taxis (eVTOL), drones, helicopters and airliners, and is
built for the day air traffic gets as dense as road traffic.

![Directions with alternatives, congestion-coloured sky corridors and vertical profile](docs/screenshot-directions.png)

## What it does

| Google Maps | Air Maps |
|---|---|
| Map | Live 2-D/3-D map of aircraft, **sky corridors**, airspace, TFRs, weather cells, vertiports |
| Search | Airports (ICAO/IATA), vertiports, waypoints and **live flights by callsign** |
| Directions | **3-D route planning** over altitude layers. Choose fastest, least congested, quietest or most efficient, with alternatives, ETA, energy %, vertical profile and an arrival-slot check |
| Live traffic | Corridor congestion **per altitude layer** (green → dark red) and vertiport pad occupancy |
| Navigation | Climb/turn guidance, live traffic alerts, weather-ahead advisories |
| Reservations | Vertiport **landing-slot booking** |
| — (new) | **Altitude filter** (the sky's floor picker), conflict detection (CPA), data freshness & source trust, offline basemap |

## Docs (plan → review → build)

1. [Architecture](docs/ARCHITECTURE.md): how Google Maps' service stack maps onto the air domain
2. [UI design](docs/UI_DESIGN.md): layout, panels, visual language, mobile
3. [Gap analysis](docs/GAP_ANALYSIS.md): where Google Maps' model breaks in the sky, a review of our own plan, and gaps found while building
4. [Roadmap](docs/ROADMAP.md): MVP → real data → prediction & reservation → platform → certification

## Run it

Requires Node 20+.

```bash
npm install
npm run dev          # server on :8787 + web app on http://localhost:5173
```

Production-style (one process serving the built app):

```bash
npm run build && npm start   # http://localhost:8787
```

Other commands: `npm test` (unit + API tests), `npm run typecheck`.

| Env var | Effect |
|---|---|
| `PORT` | Server port (default 8787) |
| `OPENSKY_ENABLED=1` | Add real ADS-B traffic from the OpenSky Network (non-commercial use only) |
| `VITE_BASEMAP_STYLE` | MapLibre style URL for the online basemap (default: OpenFreeMap Positron) |

If the online basemap can't be reached, the app switches to a bundled offline basemap on its own.

## Repository layout

```
packages/core   Shared TypeScript domain library (runs in server and browser):
                geodesy, airspace geometry, 3-D corridor graph + A* router,
                congestion, conflict detection, search, demo region data
apps/server     REST API + WebSocket live feed, traffic simulator, weather,
                vertiport slots, pluggable data sources (OpenSky adapter)
apps/web        React + MapLibre GL client in Google Maps' UI style
docs/           Architecture, UI design, gap analysis, roadmap
```

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/region` | Places, corridors, airspace, vehicle profiles |
| GET | `/api/search?q=` | Places + live flights |
| GET | `/api/places/:id` | Place card: live pads, slots, wind, airspace |
| POST | `/api/routes` | `{from, to, vehicle, preference, departAt}` → route options |
| POST | `/api/flights` | Start navigation (flies the route as "ownship") |
| GET/DELETE | `/api/flights/:id` | Flight details / end navigation |
| GET/POST | `/api/vertiports/:id/slots` | Slot availability / booking |
| GET | `/api/airspace?lat&lon&alt` | Airspace at a 3-D point |
| WS | `/live` | 1 Hz snapshots: tracks, congestion, alerts, weather, sources |

## ⚠️ Disclaimer

This is a prototype for **situational awareness only and is not for navigation.** The demo region
is the San Francisco Bay Area. Airports are real, but the vertiports, corridors and most airspace
volumes are hypothetical, and the traffic is simulated unless OpenSky is enabled.
