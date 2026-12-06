# Air Maps — Gap Analysis

Two reviews:
**A.** Where copying Google Maps falls short for air traffic (domain gaps).
**B.** A review of our own first‑draft plan (`ARCHITECTURE.md` v0 / `UI_DESIGN.md` v0) and
what was changed because of it.

Status: ✅ addressed in MVP · 🟡 partially / simulated · 🗺️ on roadmap

## A. Domain gaps: Google Maps → Air Maps

| # | Gap | Why Google Maps' approach doesn't carry over | Our answer | Status |
|---|---|---|---|---|
| A1 | **The third dimension** | Roads are 2‑D; aircraft are separated vertically | Altitude layers in the routing graph; altitude selector in UI; vertical profile per route; airspace with floor/ceiling | ✅ |
| A2 | **No physical roads** | Road network is fixed; sky corridors are virtual, regulator‑defined and can change daily | Corridor graph is data, reloadable; edges can be closed dynamically (TFR/weather) | 🟡 |
| A3 | **Permission, not just possibility** | You can drive any public road; flying needs authorisation (LAANC, U‑space, clearances) | Airspace classes in data; routes flag "clearance required"; prohibited areas are hard constraints | ✅ (flags) 🗺️ (LAANC/USS filing) |
| A4 | **Safety‑critical** | A wrong road turn is an inconvenience; a wrong altitude can be fatal | Conflict detection (CPA), data‑age everywhere, disclaimer, no claim of certified navigation | ✅ advisory |
| A5 | **Weather dominates** | Rain rarely closes a road; wind, storms, icing, visibility ground aircraft | Wind affects ground speed & ETA; storm cells block layers; weather layer | 🟡 simulated |
| A6 | **Energy & range** | Cars refuel anywhere; eVTOL batteries need reserves and landing sites | Vehicle profiles with range; energy % per route; reserve warning | ✅ |
| A7 | **Destination capacity** | Parking is rarely a routing constraint; vertiport pads are | Vertiport pad occupancy + slot booking API; route shows arrival slot | ✅ |
| A8 | **Data source** | Google gets traffic from phones (crowdsourcing); aircraft data comes from ADS‑B, Remote ID, UTM | Pluggable `TrafficSource` adapters, trust level per source; OpenSky adapter | ✅ interface 🟡 adapters |
| A9 | **Coverage holes** | Phones are everywhere; low‑altitude ADS‑B coverage is patchy and many drones don't broadcast | Show source and data age; coast stale tracks; roadmap: own receivers, Remote ID network | 🟡 |
| A10 | **Spoofing & security** | Phone GPS spoofing is low impact; ADS‑B is unauthenticated | Trust levels, plausibility checks (speed/teleport) | 🟡 trust levels 🗺️ checks |
| A11 | **Noise & community impact** | Road noise isn't a routing objective | "Quietest" route preference using ground noise sensitivity | ✅ |
| A12 | **Priority traffic** | Ambulances use sirens; in the sky medevac/emergency needs reserved priority | Priority flag on tracks; routing penalties near emergency ops | 🗺️ |
| A13 | **Interop with ATC/UTM** | Google Maps doesn't talk to traffic police; we must talk to ATC/USS | Data model aligned to ASTM F3411/F3548 concepts | 🗺️ |
| A14 | **Multiple user types** | One consumer audience | Public viewers, passengers, pilots, drone operators, vertiport ops, regulators → role‑based views | 🗺️ |
| A15 | **Privacy of aircraft** | Individual cars aren't shown live; aircraft can be | Honour privacy lists, delay/blur for blocked registrations | 🗺️ |
| A16 | **Strategic deconfliction** | Cars resolve conflicts locally in real time; aircraft should deconflict *before* take‑off | 4‑D volume reservation in routing | 🗺️ |
| A17 | **Units & conventions** | km/h vs ft/kt/nm, AGL vs MSL | Units toggle; altitudes stored in ft MSL internally | ✅ |
| A18 | **Terrain & obstacles** | Roads already avoid buildings | Obstacle DB (towers, buildings) as airspace volumes | 🗺️ |

## B. Review of our own first‑draft plan

| # | Issue found in v0 plan | Risk | Change made |
|---|---|---|---|
| B1 | Live traffic layer was 2‑D (aircraft per area) | A busy 500 ft drone layer would make the 2,500 ft air‑taxi layer look red | Congestion computed **per corridor per altitude layer** |
| B2 | Routing ignored the time dimension of closures (TFRs) | Routes through a TFR that activates mid‑flight | Airspace has `activeFrom/activeTo`; router checks activity at departure time (full 4‑D check on roadmap) |
| B3 | UI showed positions without freshness | Users trust stale data | Status pill shows data age; flight card shows source + age; aircraft fade when stale |
| B4 | Single hard‑coded data source | Lock‑in to one provider, licence issues (OpenSky is non‑commercial) | `TrafficSource` interface; simulator is just one source; licence noted in README |
| B5 | Tiles assumed always online | Blank map in poor connectivity (exactly where pilots are) | Bundled **offline basemap** fallback, automatic switch |
| B6 | No explicit safety disclaimer | Product could be mistaken for certified navigation | Always‑visible disclaimer strip |
| B7 | Routing returned one route | Google's strength is alternatives | Up to 3 alternatives across preferences, de‑duplicated |
| B8 | Colour‑only congestion | Inaccessible for colour‑blind users | Text labels (Light / Moderate / Heavy / Saturated) alongside colours |
| B9 | Conflict detection O(n²) | Doesn't scale past a few hundred aircraft | Spatial grid bucketing before pairwise CPA |
| B10 | Server and client duplicated geometry logic | Inconsistent results (route drawn ≠ route computed) | Shared `@air-maps/core` package used by both |
| B11 | No vertical view of a route | Altitude changes invisible on a 2‑D map | Vertical profile chart in Directions panel |
| B12 | Arrival capacity ignored | Routes to full vertiports | Slot availability returned with each route |
| B13 | No tests for safety‑relevant maths | Silent errors in CPA / routing | Unit tests for geodesy, airspace, router, conflicts; API tests for server |
