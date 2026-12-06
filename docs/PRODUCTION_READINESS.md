# Air Maps: production readiness

**Is it a prototype?** No longer just a prototype, but not yet a certified aviation system. Air Maps is a
**deployable beta**. It runs on real public data feeds, persists data, ships as a container with CI, and
is hardened for internet traffic. It stays an *advisory* product (not for navigation) until the
regulatory steps in [SAFETY_CASE.md](SAFETY_CASE.md) §8 are complete.

## What is real

| Layer | Source | Licence / terms | Mode |
|---|---|---|---|
| Airports and heliports (5,078 worldwide) | OurAirports | Public domain | all |
| Real heliports as vertiports, hospital helipads as hazards | OurAirports | Public domain | all |
| Aircraft positions (airliners, jets, GA, helicopters, balloons, gliders) | adsb.lol / any readsb v2 API (`ADSB_API_BASE`), optional OpenSky | ODbL; OpenSky non-commercial | hybrid, live |
| METAR observations | NOAA Aviation Weather Center | US public domain | hybrid, live |
| Convective weather grid | Open-Meteo | CC BY 4.0 | hybrid, live |
| Precipitation radar tiles | RainViewer | Free tier, attribution | all (web) |
| US temporary flight restrictions | FAA TFR API and geoserver | US public domain | hybrid, live |
| Rocket launch schedule and hazard areas | Launch Library 2 (The Space Devs) | Free tier, 15 req/h | hybrid, live |
| Terrain elevation, hillshade and 3D | AWS Terrain Tiles (SRTM, GMTED, NED) | Open data, attribution | hybrid, live (server), all (web) |
| Basemap | OpenFreeMap, with a bundled offline fallback | OSM ODbL | all |
| US airspace: Class B/C/D/E, special-use, prohibited, national-security UAS restrictions, UAS facility map (LAANC grid) | FAA AIS open data (ArcGIS) | US public domain | hybrid, live |
| Airspace outside the US | OpenAIP (`OPENAIP_API_KEY`) | CC BY-NC 4.0 / commercial licence | hybrid, live, when a key is set |
| Drones (network Remote ID) | ASTM F3411 via the InterUSS DSS | USS agreement | when `INTERUSS_*` is set |
| Drones (broadcast Remote ID), eVTOLs, flying cars | Ground receivers and operator telemetry via `/api/ingest/*` | Per data-sharing agreement | when `INGEST_KEYS` is set |
| Operator-announced vertiports (Dubai DXB/DXB-Marina, NYC, Paris, London, Tokyo heliports) | Public announcements, cited per site | Cited | all |
| Authority-published corridors, vertiports and zones | GeoJSON import (`OFFICIAL_DATA_DIR`) | Per authority | all |
| Jurisdiction rules and authorisation portals | Curated from 11 authorities | Links to sources | all |

## What is still simulated, and why

| Layer | Why | Labelled? |
|---|---|---|
| Air taxis (eVTOL), delivery drones, flying cars — **until real data arrives** | Commercial eVTOL service is only starting (Dubai) and operators do not publish public feeds. As soon as Remote ID, an operator's telemetry or ADS-B delivers a class in a region, simulation of that class stops there | Yes: Sources panel shows "real data for …" or "Simulated". `DATA_MODE=live` removes all simulation |
| Concept vertiports and corridors | No authority has published UAM corridors yet. Operator-announced sites are marked *existing* or *announced* with a source; the rest are *proposed* concepts. Published data replaces them via `OFFICIAL_DATA_DIR` | Yes: dashed corridors and markers, status and source on the place card |
| Airspace outside the US without an OpenAIP key | OpenAIP needs a (free) key | Verdicts marked "⚠ Unverified", never "clear"; authorisation always goes to the national authority |
| Traffic during an ADS-B outage (hybrid) | Keeps the demo usable | Labelled as backfill; `live` mode never does this |

## Flight authorisation filing

| Step | What happens | Status |
|---|---|---|
| 1. Pre-check | Airspace, TFRs, hazards, national limits, and the verdict | Done |
| 2. UTM (ASTM F3548) | Query the InterUSS DSS for conflicts, create an operational intent (Accepted), serve USS details at `/uss/v1/operational_intents/:id`, and cancel | Done. Live use needs **USS accreditation** and DSS credentials (`INTERUSS_*`) |
| 3. National portal | Hand-off to LAANC/FAADroneZone, DigitalSky, DIPS 2.0, UOM, SARPAS, CASA, CAA, EASA and the others, with a **prefilled application** including the UAS facility map ceiling and LAANC eligibility | Done (hand-off). Direct API submission requires per-country provider onboarding: [certification/APPROVALS.md](certification/APPROVALS.md) |

## Operations checklist

| Area | State |
|---|---|
| Container | `Dockerfile` (multi-stage, runs as non-root, HEALTHCHECK, `/data` volume), `docker-compose.yml` |
| CI | `.github/workflows/ci.yml` runs typecheck, tests (incl. safety traceability), build, the Docker build, and ASTM F3548/F3411 interoperability against the InterUSS reference DSS |
| Config | All configuration from env vars, validated at start (`config.ts`); see `.env.example` |
| Persistence | SQLite (`node:sqlite`) at `DATABASE_PATH`. Move to Postgres/PostGIS when scaling horizontally |
| Security | Rate limiting, 1 MB body limit, security headers, path-traversal guard, CORS origin setting, request and header timeouts |
| Reliability | Retry and back-off, Retry-After handling, per-source status, WebSocket heartbeat, slow-consumer protection, graceful SIGTERM |
| Observability | Structured JSON logs, `/api/health`, `/api/status` (per-feed status and reason) |
| Client | Installable PWA (manifest, icons, offline app shell; live data never cached), 9 languages, RTL |
| Tests | 100+ unit, API, live-parser (recorded real responses), authorisation (mock DSS) and hardening tests |

## Before a public launch

1. **ADS-B licence.** Anonymous adsb.lol is limited to about 500 requests per day per IP. Get an API key, a commercial feed, or run your own feeders (`ADSB_API_BASE`).
2. **Accounts.** Replace the anonymous device ID with OIDC sign-in and verified operator IDs.
3. **Scale-out.** Postgres/PostGIS, Redis pub/sub for multiple WebSocket nodes, and a CDN for the web app.
4. **Regulatory.** Follow the [safety case](SAFETY_CASE.md) open items and certification path; the DO-278A plan set and onboarding checklists are in [certification/](certification/).
6. **OpenAIP key** (or national datasets) for verified airspace outside the US.
5. **Legal.** Terms of use, privacy policy (GDPR/DPDP), and attribution for every data source in the UI (already in the map attribution and Sources panel).
