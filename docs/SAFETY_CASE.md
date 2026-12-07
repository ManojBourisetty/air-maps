# Air Maps: safety case (draft) and certification path

> **Status:** a draft safety case for an *advisory, situational-awareness* product. It is **not** a
> certified system. Certification is granted by a regulator after an audited process; software alone
> cannot achieve it. This document is the starting point for that process, written so an assessor can
> trace every claim to code and tests.

## 1. System definition and intended use

| | |
|---|---|
| **Product** | Air Maps: a map, search, route planning and live traffic display for all airspace users |
| **Intended use** | Pre-flight planning and in-flight *situational awareness* for drone operators, air-taxi and helicopter operators, pilots and the public |
| **Not intended for** | Primary navigation, separation assurance, collision avoidance, ATC, or terrain avoidance in IMC |
| **Users** | Remote pilots (open/specific category), GA pilots, operators' dispatchers, members of the public |
| **Operating mode** | `DATA_MODE=hybrid` (real feeds + clearly labelled simulated future vehicles) or `live` (no simulation) |
| **Authority interface** | Advisory pre-check, then a strategic deconfliction request to an ASTM F3548 UTM network (when accredited), then a hand-off to the national portal. Air Maps never issues an approval itself |

**Top-level safety claim (G0):** used as intended, Air Maps does not make an operation less safe than
the same operation planned with the authority's own tools, and it makes hazards *more* visible.

## 2. Applicable standards and regulatory references

| Area | Reference | How it applies |
|---|---|---|
| Ground software assurance | **EUROCAE ED-109A / RTCA DO-278A** (CNS/ATM ground software) | Target **AL5 / AL4** for the advisory display. AL3 would be needed if the system ever provides separation services |
| Airborne software (if used in a cockpit/EFB) | RTCA DO-178C, FAA AC 120-76D (EFB) | Type B EFB application, own-ship position display = "moving map" → AC 120-76D criteria |
| UTM / U-space | **ASTM F3548-21** (strategic coordination), EU 2021/664 (U-space), FAA LAANC MOA | Strategic deconfliction via InterUSS DSS; USS qualification required |
| Remote ID | ASTM F3411-22a, FAA 14 CFR 89, EU 2019/945 | Planned network Remote ID display |
| Safety management | ICAO Annex 19, ISO 21384-3, SORA 2.5 (JARUS) | Hazard identification, risk assessment, mitigations below |
| Software lifecycle | ISO/IEC 12207, IEC 62304-style traceability | Requirements → code → tests table (section 5) |
| Data quality | ICAO Annex 15 / EU 2017/373 ADQ, EUROCAE ED-76A | Aeronautical data is from public, non-ADQ sources, so the product stays advisory |
| Information security | ISO/IEC 27001, EUROCAE ED-201/ED-202A | Rate limiting, input validation, secrets out of code, audit trail (section 6) |

## 3. Hazard log

Severity: **Cat**astrophic, **Haz**ardous, **Maj**or, **Min**or (ED-78A style). Likelihood after mitigation: Remote, Extremely Remote.

| ID | Hazard | Effect | Sev | Mitigations (code) | Verification (tests) | Residual |
|---|---|---|---|---|---|---|
| H1 | Stale traffic shown as current | User assumes a gap in traffic that is not there | Haz | Snapshot timestamp; UI freshness states LIVE/DELAYED/STALE/OFFLINE (`App.tsx`); readsb positions older than 60 s are dropped (`live/adsb.ts`); per-source status and reason (`PolledFeed.status`); the service worker never caches `/api` or `/live` (`public/sw.js`) | `live.test.ts` › parses airborne aircraft…; hardening tests | Remote |
| H2 | Simulated traffic mistaken for real | False picture of the sky | Haz | `DATA_MODE` with `live` = zero simulation; simulated sources are labelled in the status panel and Sources panel; hybrid mode simulates only vehicle classes that have no public feed, unless ADS-B has been down for more than 2 minutes (then labelled backfill) | `live.test.ts` › shows real ADS-B plus simulated air taxis only; live mode simulates nothing | Remote |
| H3 | Route through restricted or prohibited airspace | Airspace infringement | Haz | Router blocks active restricted/prohibited/TFR/launch volumes in 3-D (`core/airspace.ts`, `router.ts`, `airway.ts`); FAA TFRs ingested live (`live/tfr.ts`) with a conservative 18,000 ft ceiling; in the US the region airspace is the official FAA AIS data (Class B/C/D/E, special-use, prohibited, national-security UAS restrictions), and elsewhere OpenAIP when `OPENAIP_API_KEY` is set (`live/airspace.ts`) | `router.test.ts` › never crosses an active TFR; `airspace.test.ts`; `world.test.ts` › detours around blocking airspace; `live.test.ts` › keeps only current TFRs | Remote. Non-US NOTAMs are not yet ingested (open item O1) |
| H4 | Route below terrain/obstacles | CFIT | Cat | Terrain sampled along airway routes (`live/terrain.ts`) and warns when cruise is below MSA (+1,000 / +2,000 ft); ground elevation in "Can I fly here?"; **not a TAWS**: disclaimer | `live.test.ts` › decodes real elevations (Mt Tamalpais, ocean, MSA) | Extremely Remote *given the advisory scope*. An obstacle database is open item O2 |
| H5 | Wrong "Can I fly here?" verdict (false "clear") | Unauthorised flight near an airport or sensitive site | Haz | Verdicts use official airspace data (FAA AIS incl. the UAS facility map grid; OpenAIP elsewhere); MSL limits converted with terrain elevation; **no "clear" verdict and no "no authorization needed" status without verified official data** (coverage `unverified` → caution); authorization pre-check probes the centre and every vertex; "verify with the authority" link on every verdict | `airspace.test.ts` › Oakland regression (Class C, 200 ft grid → authorization), P-56, unverified never clear, failing feed → unverified; `world.test.ts`; `api.test.ts` | Remote. Outside the US, verified only with an OpenAIP key (O1) |
| H6 | User believes Air Maps approved a flight | Flight without a valid authorisation | Haz | Statuses distinguish *accepted by the UTM network* from *submit to the national authority*; the hand-off shows the official portal; "approval only valid when issued by the authority or an accredited USS" | `authorization.test.ts` (all six) | Remote |
| H7 | Strategic conflict not detected | Two operations planned in the same airspace | Maj | DSS query before PUT; intersecting operational intents give `conflict` and are not created; local 4-D intent reservations for routes | `authorization.test.ts` › overlap → conflict; `world.test.ts` › reserved corridor-layer avoided | Remote |
| H8 | Rocket launch hazard area missing | Aircraft inside a debris area | Cat | Real Launch Library 2 schedule; hazard area from pad azimuth, active window minus 8 / plus 12 minutes; routing blocked while active | `world.test.ts` › hazard area closes airspace; `live.test.ts` › real schedule | Extremely Remote. Official NOTAM/NAVAREA warnings take precedence (O3) |
| H9 | Weather hazard not shown | Flight into a storm | Maj | METAR, Open-Meteo convective grid, RainViewer radar; falls back to the model with a label when feeds fail | `live.test.ts` › METARs, thunderstorm grid | Remote |
| H10 | Privacy breach (blocked aircraft identified) | Regulatory or legal harm | Min | FAA LADD flag hides callsign and registration | `live.test.ts` › honours LADD | Extremely Remote |
| H11 | Service overload or denial of service | Display unavailable at a critical time | Maj | Rate limit per IP, body limit, timeouts, slow-consumer skip, heartbeat, graceful shutdown, health check | `hardening.test.ts` | Remote. Multi-region failover is O4 |
| H12 | Upstream feed outage or rate limit | Silent loss of layers | Maj | Retry and back-off, Retry-After handling, per-source status with reason shown to the user | `live.test.ts` | Remote |
| H13 | Unit or altitude-reference confusion (ft/m, AGL/MSL) | Altitude bust | Haz | Unit toggle; local default (metres for China); AGL/MSL labels on every value | Manual UI review (O5: automated a11y and UI tests) | Manual |
| H14 | Proposed vertiports or corridors mistaken for real infrastructure | Landing at a non-existent site | Maj | Places carry `status: existing / announced / proposed` with the source (operator/regulator announcements in `core/data/announced.ts`); concept corridors drawn dashed and labelled; authority-published sites, corridors and zones imported from GeoJSON (`official-data.ts`) replace concepts; real heliports from OurAirports | `official-data.test.ts`; `world.test.ts` › pads outside prohibited zones | Remote |

## 4. Safety requirements (derived)

- **SR-1** Every displayed datum carries its source and age. (H1, H2, H12)
- **SR-2** No simulated object is shown in `live` mode. (H2)
- **SR-3** Active restricted, prohibited, TFR and launch volumes are never crossed by planned routes. (H3, H8)
- **SR-4** "Clear" verdicts are given only outside every controlled, restricted and prohibited volume and below the national limit. (H5)
- **SR-5** Air Maps never displays an authorisation as approved unless an accredited USS or authority returned it. (H6)
- **SR-6** The product shows "not for navigation" at all times. (all)
- **SR-7** Where official airspace data is unavailable, verdicts are never "clear" and authorization is never "not required"; the coverage state is shown. (H5)
- **SR-8** Every vertiport and corridor carries its status (existing / announced / proposed; published / concept) and source; concepts are visibly distinct. (H14)

## 5. Traceability

| Requirement | Code | Tests |
|---|---|---|
| SR-1 | `apps/server/src/live/http.ts` (`PolledFeed.status`, `detail`), `engine.ts` (snapshot `sources`), `web/src/components/SourcesPanel.tsx` | `live.test.ts`, `api.test.ts` › live snapshot |
| SR-2 | `engine.ts` (`DataMode`, `REAL_CLASSES`, backfill) | `live.test.ts` › live mode simulates nothing |
| SR-3 | `packages/core/src/airspace.ts`, `router.ts`, `airway.ts`, `launch.ts` | `router.test.ts`, `airspace.test.ts`, `world.test.ts` |
| SR-4 | `packages/core/src/check.ts`, `jurisdictions.ts` | `world.test.ts` › can-I-fly, `api.test.ts` |
| SR-5 | `apps/server/src/authorization/service.ts`, `interuss.ts` | `authorization.test.ts` |
| SR-6 | `web/src/App.tsx` (disclaimer bar), README | Manual |
| SR-7 | `apps/server/src/live/airspace.ts`, `packages/core/src/check.ts`, `authorization/service.ts` (`precheckStatus`), `CheckPanel.tsx` | `airspace.test.ts` |
| SR-8 | `packages/core/src/data/announced.ts`, `world.ts`, `apps/server/src/official-data.ts`, `MapView.tsx` (dashed concepts), `PlacePanel.tsx` | `official-data.test.ts` |

The test-level matrix is generated and checked in CI: [certification/TRACEABILITY.md](certification/TRACEABILITY.md).

## 6. Security and integrity controls

- Input validation on every endpoint; 1 MB body limit; JSON-only API; strict owner-ID format.
- Per-IP token-bucket rate limiting; `nosniff`, `SAMEORIGIN` frame policy, referrer and permissions policy.
- Static file serving is confined to the build directory (path-traversal test).
- Secrets come only from the environment (`.env.example`), never from code. The container runs as a non-root user.
- Authorisation records are kept in SQLite (append/update with timestamps), giving a per-record audit trail of every step.
- Structured JSON logs for SIEM ingestion.

## 7. Open items (must close before any operational approval)

| ID | Item |
|---|---|
| O1 | Ingest NOTAMs outside the US (EAD, AAI, national AIS). *Progress:* official FAA airspace done; OpenAIP adapter done — needs an `OPENAIP_API_KEY` in production |
| O2 | Obstacle database (FAA DOF, eTOD) alongside terrain |
| O3 | Official launch/re-entry NOTAMs and NAVAREA warnings |
| O4 | Multi-region active-active deployment, SLOs, incident response runbook |
| O5 | Automated UI and accessibility tests; human-factors evaluation with pilots |
| O6 | Accounts (OIDC) and verified operator identity in place of anonymous device IDs |
| O7 | Independent verification and validation, configuration management and a problem-reporting process for DO-278A. *Progress:* plan set drafted in [certification/](certification/); automated traceability in CI |
| O8 | Licensed ADS-B feed (commercial terms). *Progress:* ASTM F3411 network Remote ID (display + service provider) verified against the InterUSS DSS; broadcast-receiver and operator-telemetry ingestion done |

## 8. Certification and approval path

1. **Now: advisory product.** Ship with the "not for navigation" posture, this hazard log, and the open items tracked.
2. **USS qualification (US):** apply to the FAA LAANC USS onboarding (MOA, technical tests against the FAA LAANC API), and join InterUSS interoperability testing (`monitoring` test suite) for ASTM F3548.
3. **U-space (EU):** become a certified U-space Service Provider under EU 2021/664 with an EASA/NAA certificate. That needs a management system, a safety assessment (this document extended) and security certification.
4. **Other states:** DigitalSky (India) API onboarding as an approved provider; DIPS 2.0 (Japan) partner access; CAAC UOM (China) integration through a licensed local partner; SARPAS (Brazil) and CASA (Australia) approved drone-safety-app schemes (for example CASA "verified" apps).
5. **Software assurance:** run a DO-278A AL4 lifecycle (plans, requirements, design, verification, configuration management, quality assurance, and independence where required) for the components behind SR-3 to SR-5.
6. **EFB use:** an AC 120-76D Type B EFB evaluation if operators want the app in the cockpit.

Each step needs an organisation, contracts and an assessor. They are business and regulatory
milestones; code cannot complete them.
