# Air Maps — System Architecture

> "Google Maps for the sky": a live map, search, directions, traffic and navigation
> for low-altitude airspace — air taxis (eVTOL), drones, helicopters, general aviation
> and airliners — designed for the day air traffic becomes as dense as road traffic.

## 1. Learning from Google Maps

Google Maps is not one app; it is a stack of services that each answer one question.
We keep the same shape, then re-think each layer for a 3‑D, regulated, weather‑driven world.

| Google Maps layer | What it answers | Air Maps equivalent | What changes in the air |
|---|---|---|---|
| Base map tiles (roads, land, labels) | *Where am I?* | Base map + **aeronautical overlay** (airspace, corridors, vertiports, obstacles) | Map must show **altitude**: airspace has floors and ceilings |
| Places / Geocoding | *Where is X?* | Airports (ICAO/IATA), vertiports, helipads, waypoints, flights by callsign | Places have **capacity** (pads, slots) |
| Directions / Routing | *How do I get there?* | **4‑D route planning** (lat, lon, altitude, time) over sky corridors | Constraints: airspace, TFRs, weather, battery, noise, others' intents |
| Live traffic layer | *Is it busy?* | Corridor & altitude‑band **congestion** | Density is per 3‑D cell, not per road segment |
| Turn‑by‑turn navigation | *What do I do next?* | Climb/descend/turn guidance, conformance monitoring, rerouting | Deviations are **safety events**, not just "rerouting…" |
| Crowd reports (Waze) | *What's happening?* | ADS‑B, Remote ID, UTM intents, PIREPs, NOTAMs | Data is **cooperative/regulated**, not crowdsourced |
| Street View / 3‑D | *What does it look like?* | 3‑D airspace volumes, vertical profiles, obstacle view | The vertical dimension is primary |
| Timeline / history | *Where have I been?* | Flight replay & analytics | Retention & privacy rules for tracks |
| Maps Platform APIs | *Let others build on it* | Public API/SDK for operators, vertiports, insurers, cities | Must interoperate with UTM/U‑space standards |

## 2. High‑level view

```
                ┌───────────────────────────── CLIENTS ─────────────────────────────┐
                │ Web app │ iOS/Android │ Cockpit / EFB │ Operator console │ SDK/API │
                └────┬──────────────┬────────────────────────────────┬─────────────┘
                     │ HTTPS/REST   │ WebSocket (live)               │ Vector tiles (CDN)
              ┌──────▼──────────────▼────────────┐            ┌──────▼──────┐
              │ API Gateway · AuthN/Z · Quotas   │            │  Tile CDN   │
              └──┬────────┬────────┬────────┬────┘            └──────▲──────┘
                 │        │        │        │                        │
   ┌─────────────▼┐ ┌─────▼─────┐ ┌▼───────┐ ┌▼─────────────┐ ┌──────┴───────┐
   │ Search /     │ │ Routing   │ │ Live   │ │ Vertiport    │ │ Tile service │
   │ Places       │ │ (4‑D A*)  │ │ Traffic│ │ capacity &   │ │ base + aero  │
   │              │ │ + deconf. │ │ & alerts││ slots        │ │ overlays     │
   └──────┬───────┘ └─────┬─────┘ └───▲────┘ └──────┬───────┘ └──────▲───────┘
          │               │           │             │                │
          │        ┌──────▼───────────┴─────────────▼────┐           │
          │        │  Live state store (3‑D spatial idx)  │           │
          │        └──────▲──────────────────────────────┘           │
          │               │                                          │
          │        ┌──────┴──────────────────────────────┐           │
          │        │ Stream processing: track fusion,     │           │
          │        │ congestion, conflict detection (CPA) │           │
          │        └──────▲──────────────────────────────┘           │
          │               │  event bus (Kafka)                       │
   ┌──────┴───────────────┴──────────────────────────────────────────┴──────┐
   │ INGESTION ADAPTERS: ADS‑B (OpenSky / ADSBx / own receivers) · Remote ID │
   │ (ASTM F3411) · UTM/USS intents (ASTM F3548 / InterUSS DSS) · FAA SWIM   │
   │ (NOTAM/TFR) · airspace (FAA / OpenAIP) · weather (METAR/TAF, winds      │
   │ aloft, radar) · vertiport operators · terrain & obstacle databases     │
   └─────────────────────────────────────────────────────────────────────────┘
```

## 3. Services

### 3.1 Ingestion adapters
Each data source implements one interface (`TrafficSource` in `apps/server/src/sources`):
`start() / stop() / onTracks(cb)`. Adapters normalise to a single `Track` model with
**source, trust level and timestamp** — essential because a spoofed ADS‑B message and an
authenticated UTM intent are not equally trustworthy.

### 3.2 Track fusion
Multiple sources can report the same aircraft (ADS‑B + Remote ID + UTM). Fusion merges by
ICAO address / Remote‑ID serial, smooths with a Kalman filter and stamps `dataAgeSec`.
Stale tracks are coasted (dead‑reckoned) for a short period and then dropped.

### 3.3 Live state store & spatial index
In production: Redis + **H3 cells × altitude bands** (a 3‑D grid). In the MVP: in‑memory
store with a uniform grid. Queries: *aircraft in viewport*, *aircraft near point at
altitude*, *aircraft on corridor*.

### 3.4 Congestion engine (the "traffic layer")
Counts aircraft per **corridor × altitude layer** and per vertiport, divides by capacity →
`0..1+` load factor → green / amber / red / dark‑red, exactly like road traffic colours.
Phase 3 adds forecasting (historical patterns + scheduled UTM intents).

### 3.5 Routing ("Directions")
* **Graph**: nodes = vertiports, airports, waypoints; edges = sky corridors, each available
  on several altitude layers. State = `(node, layer)`.
* **Algorithm**: A* with a great‑circle heuristic over the 3‑D state space.
* **Hard constraints**: prohibited areas, active TFRs, weather cells (by altitude band),
  vehicle range/battery, vehicle‑allowed layers.
* **Soft costs** (weights depend on chosen preference): time (with winds aloft), live
  congestion, noise sensitivity of the ground below, layer changes, controlled airspace
  (requires clearance).
* **Output**: legs with altitudes, distance, ETA, energy %, warnings (clearance required,
  battery reserve low), vertical profile, and arrival‑slot availability.
* Phase 3: **strategic deconfliction** — reserve 4‑D volumes and avoid other filed intents.

### 3.6 Conflict detection & alerts
Pairwise closest‑point‑of‑approach (CPA) on a spatial grid. If predicted horizontal
separation < threshold **and** vertical separation < threshold within the look‑ahead
window → alert (`advisory` / `warning`). Production thresholds come from the regulator.

### 3.7 Vertiport capacity & slots (the "parking + reservations" of the sky)
Each vertiport has N pads and a slot length. API: availability per time window and slot
reservation. Routing checks arrival slot availability.

### 3.8 Search / Places
Prefix + fuzzy search over airports (ICAO/IATA/name), vertiports, waypoints and live
flights (callsign). Production: Elasticsearch/OpenSearch with geo‑boosting.

### 3.9 Tiles
* Base map: OSM vector tiles (Planetiler/Protomaps on a CDN). MVP uses a free public style
  and **falls back to a bundled offline basemap** if tiles are unreachable.
* Aeronautical overlay: airspace, corridors, vertiports — static parts as vector tiles,
  dynamic parts (congestion, TFRs, weather) streamed as GeoJSON / WebSocket.

### 3.10 Navigation
Client follows a planned route; server monitors **conformance** (lateral & vertical
deviation) and pushes reroutes when a corridor closes or a conflict is predicted.

## 4. Data stores (production)

| Store | Data |
|---|---|
| PostgreSQL + PostGIS | Airspace, corridors, vertiports, users, saved places |
| TimescaleDB / ClickHouse | Historical tracks, congestion history (forecasting, replay) |
| Redis | Live state, sessions, slot locks |
| Kafka | Raw & fused track streams, alerts |
| Object storage + CDN | Vector tiles, archives |

## 5. Non‑functional requirements

* **Latency**: live positions end‑to‑end < 2 s; alerts < 1 s after detection.
* **Scale target**: 1 M concurrent tracked aircraft globally (eventually), 10 k per metro.
* **Availability**: 99.95 % for live map; degraded mode shows data age instead of failing.
* **Safety posture**: advisory "situational awareness" product until certified; every
  screen states data age and source.
* **Security**: signed/authenticated sources preferred; ADS‑B plausibility checks.
* **Privacy**: honour aircraft privacy programmes (e.g. FAA LADD/PIA), retention limits.

## 6. MVP (implemented in this repo)

| Module | Path | Contents |
|---|---|---|
| Core domain library | `packages/core` | Types, geodesy, airspace geometry, 3‑D corridor graph, A* router, congestion, CPA conflict detection, search, demo region (SF Bay Area) |
| Server | `apps/server` | REST API, WebSocket live feed, traffic simulator, weather simulation, vertiport slots, OpenSky adapter (opt‑in) |
| Web app | `apps/web` | React + MapLibre GL Google‑Maps‑style UI |

The MVP is a monorepo (npm workspaces, TypeScript everywhere) so the **same routing and
geometry code runs in the server and the browser**.
