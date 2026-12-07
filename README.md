# Air Maps ✈️🗺️

**Google Maps for the sky — worldwide, for everything that flies.** Air Maps is a live map with
search, directions, traffic and navigation for drones, air taxis (eVTOL), helicopters, **flying cars**,
light aircraft, business jets, airliners, balloons, gliders, airships and **rockets**, in cities on
six continents. It is built for the day air traffic gets as dense as road traffic.

![World view: 12 city regions with live counts, spaceports worldwide](docs/screenshot-world.png)

![Directions with alternatives, congestion-coloured sky corridors and vertical profile](docs/screenshot-directions.png)

![“Can I fly here?” with local rules (UK CAA) for any point on Earth](docs/screenshot-check.png)

![Request authorization: pre-check, UTM network, national portal hand-off, over terrain hillshade and radar](docs/screenshot-authorize.png)

![Data sources: every layer shows whether it is live, and why not](docs/screenshot-sources.png)

**Status: deployable beta.** Air Maps runs on real data (ADS-B, METAR, FAA TFRs, Launch Library 2,
radar, terrain, 5,078 airports and heliports). It ships as a Docker image with CI and files flight
authorisations through ASTM F3548 UTM and national portals. It is an *advisory* product, not certified
for navigation. See [Production readiness](docs/PRODUCTION_READINESS.md) and the
[Safety case](docs/SAFETY_CASE.md).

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
| Real data | Live ADS-B, NOAA METARs, Open-Meteo storms, **RainViewer radar**, **FAA TFRs**, **real launch schedule**, **terrain (hillshade, 3-D, minimum safe altitude)**, real heliports and hospital helipads. Every source shows its status and the reason when it is down |
| Authorisation | **"Request authorization"** from a point or a route: pre-check, then **ASTM F3548 / InterUSS** operational intent, then hand-off to LAANC, DigitalSky, DIPS 2.0, UOM, SARPAS, CASA and others with a **prefilled application**; "My authorizations" with cancel |
| — (new) | Altitude filter (ground → space), **launch hazard areas** that close airspace for routing, 4-D intent deconfliction, conformance (off-route) alerts, ground-risk layer, data provenance and expiry dates, open **GeoJSON export**, offline basemap |

## Docs (plan → review → build)

1. [Architecture](docs/ARCHITECTURE.md): how Google Maps' service stack maps onto the air domain
2. [UI design](docs/UI_DESIGN.md): layout, panels, visual language, mobile
3. [Gap analysis](docs/GAP_ANALYSIS.md): where Google Maps' model breaks in the sky, a review of our own plan, and gaps found while building
4. [Market analysis](docs/MARKET_ANALYSIS.md): existing products (Flightradar24, FlightAware, ADS-B Exchange, ForeFlight, SkyVector, Aloft, B4UFLY, DJI FlySafe, UTM providers, FAA SDI…) and the 18 gaps Air Maps closes
5. [Roadmap](docs/ROADMAP.md): MVP → real data → prediction & reservation → platform → certification
6. [Production readiness](docs/PRODUCTION_READINESS.md): what is real, what is simulated and why, operations checklist
7. [Safety case](docs/SAFETY_CASE.md): hazard log traced to code and tests, standards, certification path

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

Docker (production):

```bash
docker compose up --build    # http://localhost:8787, data persisted in a volume
```

Other commands: `npm test`, `npm run typecheck`, `npm run check` (all three plus the build), `npm run data`
(refreshes airports and heliports from OurAirports).

| Env var | Effect |
|---|---|
| `DATA_MODE` | `hybrid` (default): real feeds, plus simulated air taxis, drones and flying cars, which have no public feed. `live`: real data only. `sim`: fully simulated (demo, offline) |
| `PORT` | Server port (default 8787) |
| `REGIONS=london,tokyo` | Run only some regions (default: all 12) |
| `ADSB_API_BASE`, `ADSB_API_KEY` | readsb-compatible ADS-B API (default: anonymous adsb.lol, about 500 req/day per IP; use a key or your own feeder in production) |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET`, `OPENSKY_REGIONS` | Optional OpenSky Network traffic (non-commercial terms) |
| `INTERUSS_DSS_URL`, `INTERUSS_AUTH_URL`, `INTERUSS_CLIENT_ID`, `INTERUSS_CLIENT_SECRET`, `USS_BASE_URL` | ASTM F3548 strategic coordination via an InterUSS DSS (`INTERUSS_AUTH_MODE=dummy` for the local test stack) |
| `OPENAIP_API_KEY` | Official airspace outside the US (free key: openaip.net → account → API clients). In the US the FAA AIS open data is used with no key. Without official data, verdicts are "unverified" and never "clear" |
| `INGEST_KEYS=name:key,…` | Enables `/api/ingest/remoteid` (Remote ID receivers) and `/api/ingest/telemetry` (eVTOL/drone operators). Real tracks replace simulation for that vehicle class |
| `REMOTE_ID=0` | Disable ASTM F3411 network Remote ID (display + service provider), on by default with `INTERUSS_*` |
| `OFFICIAL_DATA_DIR` | Folder of `<region-id>.geojson` files with authority-published vertiports, corridors and zones; they replace Air Maps' concepts ([example](docs/official-data.example.geojson)) |
| `DATABASE_PATH` | SQLite file for authorisations (default `.data/airmaps.db`) |
| `CORS_ORIGIN`, `RATE_LIMIT_PER_MIN`, `TRUST_PROXY` | Hardening settings |
| `VITE_BASEMAP_STYLE`, `VITE_TERRAIN_TILES` | Map style and terrain tiles for the web app |

The full list is in [`.env.example`](.env.example).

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
docs/           Architecture, UI design, gap analysis, roadmap, safety case,
                certification/ (DO-278A plan set, traceability, approvals readiness)
scripts/        interuss/ (local InterUSS DSS for interoperability tests), trace.ts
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
| GET | `/api/status` | Data-feed status and reasons (ADS-B, weather, TFRs, launches) |
| GET | `/api/launches`, `/api/radar`, `/api/weather?region`, `/api/terrain?lat&lon` | Launch schedule, radar tiles, METARs and storms, ground elevation |
| POST/GET/DELETE | `/api/authorizations[/:id]` | File, list and cancel flight authorisations (header `x-airmaps-owner`) |
| GET | `/uss/v1/operational_intents/:id` | ASTM F3548 USS endpoint for other USSs (bearer token) |
| GET | `/uss/flights?view=` | ASTM F3411 Remote ID service-provider endpoint (bearer token) |
| GET | `/api/remoteid/view?bounds=` | Ask network Remote ID for drones in a ≤7 km view |
| POST | `/api/ingest/remoteid` | `{receiver, messages[]}` broadcast Remote ID from ground receivers (`x-api-key`) |
| POST | `/api/ingest/telemetry` | `{tracks[]}` authenticated operator telemetry for eVTOLs, drones, flying cars (`x-api-key`) |
| WS | `/live?region=` | 1 Hz snapshots. Send `{"type":"subscribe","region":"tokyo"}` to switch, or `null` for the world view |

## ⚠️ Disclaimer

Air Maps is for **situational awareness only and is not for navigation.** Airports, heliports,
spaceports, launches, METARs, US TFRs and (when the feed is reachable) aircraft positions are real.
Air taxis, drones and flying cars are simulated, because no public feed exists for them. Vertiports
marked *proposed* and their corridors are planning concepts. Air Maps never approves a flight: only
the authority or an accredited USS can. Always check with the local aviation authority.
