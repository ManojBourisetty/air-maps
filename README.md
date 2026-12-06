# Air Maps ✈️🗺️

**Google Maps for the sky — worldwide, for everything that flies.** Air Maps is a live map with
search, directions, traffic and navigation for drones, air taxis (eVTOL), helicopters, **flying cars**,
light aircraft, business jets, airliners, balloons, gliders, airships and **rockets**, in cities on
six continents. It is built for the day air traffic gets as dense as road traffic.

![World view: 12 city regions with live counts, spaceports worldwide](docs/screenshot-world.png)

![Directions with alternatives, congestion-coloured sky corridors and vertical profile](docs/screenshot-directions.png)

![“Can I fly here?” with local rules (UK CAA) for any point on Earth](docs/screenshot-check.png)

## What it does

| Google Maps | Air Maps |
|---|---|
| Map | Live 2-D/3-D map of aircraft, **sky corridors**, airspace, TFRs, weather cells, vertiports |
| Search | Airports (ICAO/IATA), vertiports, waypoints and **live flights by callsign** |
| Directions | **3-D route planning** over altitude layers. Choose fastest, least congested, quietest or most efficient, with alternatives, ETA, energy %, vertical profile and an arrival-slot check |
| Live traffic | Corridor congestion **per altitude layer** (green → dark red) and vertiport pad occupancy |
| Navigation | Climb/turn guidance, live traffic alerts, weather-ahead advisories |
| Reservations | Vertiport **landing-slot booking** |
| Worldwide | **12 city regions** (San Francisco, New York, London, Paris, Dubai, Singapore, Tokyo, Mumbai, Shenzhen, São Paulo, Sydney, Nairobi), **jurisdiction rule profiles** (FAA, UK CAA, EASA, GCAA, CAAS, JCAB, DGCA, CAAC, ANAC, CASA, KCAA), local time zones, metric altitudes where required, **9 UI languages incl. RTL Arabic** |
| Every vehicle | 11 classes. City vehicles fly sky corridors; **planes and jets get worldwide great-circle routes** (e.g. SFO → LHR) that detour around restricted airspace; **flying cars drive and fly door-to-door**; rockets, balloons, gliders and airships are tracked |
| Street View-style checks | **"Can I fly here?"**: right-click or long-press anywhere on Earth → verdict, airspace, ground hazards, local drone limit, Remote ID and authorisation rules |
| Timeline | **30-minute replay** slider, arrivals/departures boards, notification when a watched flight lands |
| — (new) | Altitude filter (ground → space), **launch hazard areas** that close airspace for routing, 4-D intent deconfliction, conformance (off-route) alerts, ground-risk layer, data provenance and expiry dates, open **GeoJSON export**, offline basemap |

## Docs (plan → review → build)

1. [Architecture](docs/ARCHITECTURE.md): how Google Maps' service stack maps onto the air domain
2. [UI design](docs/UI_DESIGN.md): layout, panels, visual language, mobile
3. [Gap analysis](docs/GAP_ANALYSIS.md): where Google Maps' model breaks in the sky, a review of our own plan, and gaps found while building
4. [Market analysis](docs/MARKET_ANALYSIS.md): existing products (Flightradar24, FlightAware, ADS-B Exchange, ForeFlight, SkyVector, Aloft, B4UFLY, DJI FlySafe, UTM providers, FAA SDI…) and the 18 gaps Air Maps closes
5. [Roadmap](docs/ROADMAP.md): MVP → real data → prediction & reservation → platform → certification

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
| `REGIONS=london,tokyo` | Run only some regions (default: all 12) |
| `OPENSKY_REGIONS=bay-area,london` | Add real ADS-B traffic from the OpenSky Network for those regions (non-commercial use only; `OPENSKY_ENABLED=1` = Bay Area) |
| `VITE_BASEMAP_STYLE` | MapLibre style URL for the online basemap (default: OpenFreeMap Positron) |

If the online basemap can't be reached, the app switches to a bundled offline basemap on its own.

## Repository layout

```
packages/core   Shared TypeScript domain library (runs in server and browser):
                geodesy, airspace geometry, 3-D corridor graph + A* router,
                worldwide airway planner, intents, conformance, can-I-fly checks,
                launch hazard areas, congestion, conflicts, search,
                world regions + jurisdiction profiles
apps/server     Per-region runtimes (simulator, weather, slots, intents, history),
                launch scheduler, REST API + WebSocket live feed, OpenSky adapter
apps/web        React + MapLibre GL client in Google Maps' UI style
docs/           Architecture, UI design, gap analysis, roadmap
```

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/regions` | World catalogue: regions, jurisdictions, spaceports, vehicle profiles & groups |
| GET | `/api/regions/:id` | One region: places, corridors, airspace, hazards, jurisdiction (`/api/region` = Bay Area) |
| GET | `/api/snapshot?region=` | Current live snapshot |
| GET | `/api/search?q=` | Places, spaceports, cities and live flights worldwide |
| GET | `/api/places/:id` | Place card: live pads, slots, wind, airspace (with source), boards, local time |
| POST | `/api/routes` | `{from, to, vehicle, preference, departAt}` → route options. `from`/`to` may be `@lat,lon` |
| POST | `/api/flights` | Start navigation (reserves the 4-D intent, flies the route as "ownship") |
| GET/DELETE | `/api/flights/:id` | Flight details / end navigation |
| GET/POST | `/api/vertiports/:id/slots` | Slot availability / booking |
| GET | `/api/check?lat&lon&alt&vehicle` | "Can I fly here?" |
| GET | `/api/airspace?lat&lon&alt` | Airspace at a 3-D point |
| GET | `/api/replay?region&t` | Historical snapshot (last 30 min) |
| GET | `/api/export/:region.geojson` | Open data export: airspace, corridors, places, hazards |
| WS | `/live?region=` | 1 Hz snapshots. Send `{"type":"subscribe","region":"tokyo"}` to switch, or `null` for the world view |

## ⚠️ Disclaimer

This is a prototype for **situational awareness only and is not for navigation.** Airports and
spaceports are real, but vertiports, corridors, ground hazards and most airspace volumes are
hypothetical. Traffic and launches are simulated unless OpenSky is enabled. Jurisdiction summaries
are for orientation only; always check with the local aviation authority.
