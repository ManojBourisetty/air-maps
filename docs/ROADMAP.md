# Air Maps — Roadmap

| Phase | Theme | Highlights |
|---|---|---|
| **1 — MVP (this repo)** | Prove the experience, worldwide | Live map for 11 vehicle classes, from drones to rockets and flying cars, in 12 cities on 6 continents. Includes: jurisdiction rule profiles; 3‑D corridor directions plus worldwide great‑circle routing for planes and jets; door‑to‑door trips; 4‑D intents; conformance alerts; "Can I fly here?"; launch hazard areas; congestion; airspace/TFR/weather; vertiport slots; navigation; replay; boards; notifications; 9 languages; GeoJSON export; offline basemap |
| **2 — Real data** | Plug into the world | ADS‑B aggregator contracts; Remote ID receivers; national NOTAM/TFR feeds (FAA SWIM, EAD, AAI); real METAR/TAF, radar and winds aloft; OpenAIP airspace for every country; terrain and obstacle DBs; real launch schedules (FAA, ESA, ISRO, CNSA notices); Postgres/PostGIS, Redis, Kafka (closes gap M16) |
| **3 — Predict & reserve** | Act before take‑off | Congestion forecasting; filing intents with real USS/U‑space/UTM services (ASTM F3548); LAANC, DigitalSky, DIPS and FlySafe authorisation; vertiport operator integrations (closes gap M17) |
| **4 — Platform** | Let others build | Public API & SDK; operator console; regulator dashboard; mobile apps; cockpit/EFB mode; region onboarding kit (drop in places + rules → corridors generated) |
| **5 — Scale & certify** | Global, safety‑grade | Multi‑region deployment with in‑country data residency; 1 M tracks; safety case & certification path (DO‑178C/DO‑278A considerations); SLAs (closes gap M18) |
