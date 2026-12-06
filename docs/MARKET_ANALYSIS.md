# Air Maps — Market & Competitor Gap Analysis

*Researched December 2026. Market facts come from public sources listed at the bottom; where
sources conflicted, this says so. Vendor feature claims are self-reported.*

## 1. Short answer: is there a "Google Maps for the sky"?

**No.** Several products each cover one slice of it, but **none combines all of these:**
live traffic of *every* flying vehicle (crewed and uncrewed), 3‑D route planning, congestion,
airspace rules and destination capacity, for the public *and* operators, *worldwide*.
The market splits into five silos:

| Segment | Products | Audience | What they're good at |
|---|---|---|---|
| **A. Flight trackers** | Flightradar24, FlightAware, ADS‑B Exchange, AirNav Radar (formerly RadarBox), Plane Finder | Public, aviation fans, airlines | Global live map of transponder‑equipped aircraft, history and playback, alerts, 3‑D/AR views |
| **B. Pilot EFBs** | ForeFlight, Garmin Pilot, SkyVector | Crewed pilots (mostly GA) | Charts, weather stack, flight plan filing, terrain, synthetic vision |
| **C. Drone airspace apps** | Aloft Air Control, Airspace Link AirHub (B4UFLY), DJI FlySafe, NATS Drone Assist | Drone pilots | Airspace zones, "can I fly here?", authorisation (LAANC), ground hazards |
| **D. UTM / U‑space providers** | ANRA, OneSky, Indra (acquired Altitude Angel's GuardianUTM, Jan 2026), SkyGrid (now part of Wisk) | Regulators, ANSPs, fleet operators (B2B) | 4‑D strategic deconfliction, conformance monitoring, flight approvals |
| **E. Space‑launch integration** | FAA Space Data Integrator (prototype) | Air traffic control | Live launch/reentry state vectors, aircraft hazard areas, faster airspace reopening |

## 2. Product by product

### A. Flight trackers
| Product | Strengths | Gaps relevant to Air Maps |
|---|---|---|
| **Flightradar24** | Global coverage; rebuilt 3‑D view (Jan 2026) with outside and cockpit views; airport boards; alerts | Drones and eVTOL: I found no confirmed launch, only reports that it is "exploring" the idea. No airspace rules, no route planning, no congestion, no vertiport capacity. Paywall on 3‑D/AR |
| **FlightAware** | Airline status and delays, alerts, history, commercial API | Airline‑centric; no low‑altitude traffic, planning or airspace |
| **ADS‑B Exchange** | Unfiltered data (includes military and private aircraft) | Raw tracker: no planning, no rules, no privacy controls |
| **AirNav Radar** | Long history playback (30–365 days on paid tiers) | Same silo: watch, don't plan |
| **Plane Finder** | AR view, 3‑D on premium | Same silo |

**Silo gap:** they *watch* only cooperative (ADS‑B) aircraft. There's no **directions**, no
**airspace legality**, no **drones / air taxis / flying cars / rockets** in one picture, and coverage
is weak at low altitude. All of them read the same ADS‑B signals, so they compete on filtering,
history and price.

### B. Pilot EFBs
| Product | Strengths | Gaps |
|---|---|---|
| **ForeFlight** | Full EFB: charts, planning and filing, deep weather, traffic, terrain, synthetic vision (Essential tier) | Crewed‑pilot tool; paid; no drone/UTM traffic, no congestion, not for the public |
| **Garmin Pilot** | Avionics integration, two‑way flight‑plan transfer with Garmin panels | Same audience limits; tied to Garmin hardware |
| **SkyVector** | Free web charts and planning, METAR/TAF, winds aloft | Planning only: no live traffic, no in‑flight use |

**Silo gap:** built for a licensed pilot flying one aircraft, not for a shared sky full of
autonomous vehicles. Chart coverage follows national charting.

### C. Drone airspace apps
| Product | Strengths | Gaps |
|---|---|---|
| **Aloft Air Control** | Says it handles the majority of US LAANC authorisations; layers for live traffic, missions, B4UFLY; ingests ADS‑B, radar, Remote ID | **US‑only** authorisation; drone‑only view; no crewed planning |
| **Airspace Link AirHub (B4UFLY)** | Free; ground layers (schools, hospitals, power lines); drop a pin to check; weather; ArcGIS layers | US‑focused; drone telemetry "coming soon"; no routing |
| **DJI FlySafe** | GEO zones built into the aircraft | One manufacturer; colour legends differ between sources/regions; advisory only |
| **NATS Drone Assist** (Altitude Angel) | UK interactive sky map, ground hazards | **Altitude Angel went into administration (Oct 2025)**; reports of outages and *outdated maps* afterwards ("zombie app"). Shows **single‑vendor risk and stale data** |

**Silo gap:** each is **country‑bound**, mostly **2‑D zones**, drones only, and has no
directions or congestion. The Altitude Angel collapse showed that pilots can't tell when map
data goes stale.

### D. UTM / U‑space service providers
| Product | Strengths | Gaps |
|---|---|---|
| **ANRA** | Reported as EASA's first certified U‑space service provider | B2B; no public map |
| **OneSky** | 4‑D volumes, strategic deconfliction, conformance monitoring, simulation (Singapore, Korea) | B2B/government; per‑country deployments |
| **Indra GuardianUTM** | Acquired from Altitude Angel in 2026 | Transition risk; B2B |
| **SkyGrid (Wisk)** | Aircraft‑agnostic AAM services | Owned by an aircraft maker, so neutrality is a question; B2B |

**Silo gap:** the *right* safety concepts (4‑D intents, conformance), but **invisible to the
public**, fragmented by country, and with no consumer "directions" experience.

### E. Rockets and space launch
FAA's Space Data Integrator shares live launch and reentry state vectors and **aircraft hazard
areas**. It has cut typical airspace closures from 4+ hours to about 2, and airspace can reopen
minutes after a vehicle passes. It's an ATC prototype and data sharing is voluntary. **No public
map shows rockets and hazard areas alongside other traffic.**

### F. Flying cars (future)
No flying car holds full certification for public sale yet. XPeng's Aridge is on China's
first eVTOL compliance list and targets deliveries in 2027. Alef holds an FAA *experimental*
special airworthiness certificate. Klein Vision's AirCar status is reported inconsistently.
**No map plans a trip that both drives and flies.**

## 3. Cross‑market gaps → what Air Maps does about them

| # | Gap in the market | Who has it | Air Maps fix | Status |
|---|---|---|---|---|
| M1 | **One map for every flying vehicle**: drones, eVTOL, helicopters, light aircraft, business jets, airliners, balloons, gliders, airships, rockets, flying cars | Nobody (each silo shows 1–2 classes) | 11 vehicle classes with profiles, icons, separation rules and simulation | ✅ |
| M2 | **Worldwide, not one country** (LAANC is US‑only, Drone Assist UK‑only, UTM per country) | Trackers are global but watch‑only | Region registry spanning 6 continents, **jurisdiction rule profiles** (FAA, EASA, UK CAA, DGCA, CAAC, JCAB, CASA, GCAA, CAAS, ANAC…), localised UI incl. RTL, local time zones, metric altitudes where required | ✅ |
| M3 | **Directions for the sky** (Google‑style route options) | Nobody for UAM; EFBs plan for one pilot | 3‑D corridor router plus a **worldwide fixed‑wing planner** (great‑circle, e.g. SFO → LHR) | ✅ |
| M4 | **Door‑to‑door / multimodal** ("how do I get from *here*?", flying cars) | Nobody | Routes from any point: access legs by ground (passengers), **drive mode for flying cars**, direct flight for drones | ✅ |
| M5 | **Strategic deconfliction visible to everyone** | UTM providers (B2B only) | 4‑D intent book: routes reserve corridor‑layer‑time slots; router avoids full slots | ✅ |
| M6 | **Conformance monitoring** | OneSky and other UTM providers | Lateral/vertical deviation vs. the planned route → non‑conformance alerts | ✅ |
| M7 | **"Can I fly here?"** with local rules | AirHub, B4UFLY (US only) | Drop a pin anywhere → airspace, hazards, local drone altitude limit, authorisation system, Remote ID rule | ✅ |
| M8 | **Ground‑risk layers** (schools, hospitals, stadiums, power lines) | AirHub, Drone Assist | Hazard layer; used in "quietest" routing and the pin check | ✅ |
| M9 | **Rockets and launch hazard areas on the public map** | FAA SDI (ATC only) | Launch sites worldwide, scheduled launches, hazard areas that close airspace for routing | ✅ (simulated schedule) |
| M10 | **History and playback** | AirNav Radar, Flightradar24 (paid) | 30‑min replay slider (free) | ✅ |
| M11 | **Airport/vertiport boards** | Flightradar24, FlightAware | Arrivals and departures list on each place card | ✅ |
| M12 | **Alerts and notifications** | Trackers | Watch a flight → browser notification on landing or traffic conflict | ✅ |
| M13 | **Stale data you can't detect** (Drone Assist after Altitude Angel collapsed) | Everyone | Source and "valid until" date on every airspace item; expiry banner; per‑source health | ✅ |
| M14 | **Vendor lock‑in / data portability** | Most | Open GeoJSON export of airspace, corridors and hazards; pluggable source adapters | ✅ |
| M15 | Congestion per altitude layer, vertiport capacity, slot booking | Nobody publicly | Already built in the MVP | ✅ |
| M16 | Real weather (METAR/TAF, radar), terrain and obstacles, synthetic vision | EFBs | Roadmap Phase 2 (real feeds); simulated storm cells today | 🗺️ |
| M17 | Real authorisation filing (LAANC, U‑space, DigitalSky, DIPS…) | Aloft, USSPs | Jurisdiction profiles name the system; integrations need provider certification (Phase 3) | 🗺️ |
| M18 | Certified, safety‑grade data | UTM providers | Clearly advisory until certified (Phase 5) | 🗺️ |

## 4. Positioning

Air Maps is the **consumer‑grade, global "front door"** that sits on top of the silos:
*trackers' reach* + *EFB‑style planning* + *drone‑app legality checks* + *UTM's safety concepts*,
for **every vehicle class** and **every country**, built on open standards, so no single
company's failure leaves pilots with a stale map.

## Sources
- Flightradar24 3‑D view: https://www.flightradar24.com/blog/inside-flightradar24/exploring-the-new-flightradar24-3d-view/
- Flightradar24 drones/AAM (secondary): https://explore.st-aug.edu/exp/flightradar24-inside-the-technology-mapping-the-worlds-skies-in-real-time
- Tracker comparisons: https://flightdb.org/blog/best-flight-data-websites · https://airspacelive.com/flightradar24-alternatives.html · https://argosatlas.com/en/blog/flightradar24-alternatives/
- EFBs: https://www.pilotmall.com/blogs/news/garmin-pilot-vs-foreflight · https://ascentefb.com/blog/foreflight-vs-garmin-pilot-2026 · https://metarcentral.com/learn/pilot-weather-apps
- Aloft: https://www.aloft.ai/ · https://help.aloft.ai/en/articles/7931867-understanding-map-layers-by-color · https://help.aloft.ai/en/articles/12237501-live-traffic-and-telemetry
- Airspace Link / B4UFLY: https://airspacelink.com/airhubportal · https://www.faa.gov/uas/getting_started/b4ufly · https://support.airspacelink.com/feature-releases
- DJI GEO / Drone Assist: https://dji.com/flysafe/introduction · https://caa.co.uk/drones/airspace-and-restrictions/airspace-alerting-apps
- Altitude Angel administration & Indra: https://www.airtraffictechnologyinternational.com/content/news/unmanned-traffic-management-provider-altitude-angel-closes-down · https://aviationweek.com/aerospace/advanced-air-mobility/indra-acquires-altitude-angels-guardian-traffic-management-system · https://www.suasnews.com/2026/02/fly-at-your-own-peril-the-zombie-app-leading-uk-pilots-into-a-national-security-trap/
- OneSky: https://www.onesky.xyz/post/the-onesky-uatm-solution-for-korea-part-three-strategic-deconfliction-conformance-monitoring · https://uavionix.com/press/uavionix-and-onesky-partner-to-advance-uas-traffic-management-with-integrated-flightline-ads-b-data/
- UTM overview / ANRA: https://en.wikipedia.org/wiki/Unmanned_aircraft_system_traffic_management
- SkyGrid / Wisk: https://wisk.aero/newsroom/wisk-advances-its-autonomy-capabilities-skygrid-to-become-a-wisk-subsidiary
- eVTOL 2026 status: https://www.ainonline.com/aviation-news/futureflight/2026-12-01/year-evtols-2026-brought-real-routes-no-fares
- FAA Space Data Integrator: https://www.faa.gov/space/airspace_integration/ · https://www.faa.gov/newsroom/faa-activates-system-track-space-launch-reentry-vehicles
- Flying cars: https://cnevpost.com/2026/07/22/xpeng-aridge-certification-boost-evtol-compliance-list/ · https://www.techrepublic.com/article/news-apac-xpeng-flying-car-deliveries-2027/ · https://www.flyingmag.com/alef-aeronautics-flying-car-design-awarded-faa-special-airworthiness-approval/
