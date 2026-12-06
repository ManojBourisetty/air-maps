# Air Maps — UI Design

Principle: **if you can use Google Maps, you can use Air Maps.** Same layout grammar —
floating search, slide‑in side panel, layers button, zoom controls — plus the few things
the sky genuinely needs: an **altitude selector**, **data freshness** and **safety alerts**.

## 1. Main map screen (desktop)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ┌──────────────────────────────┐ ┌──────┐            ● LIVE 148 aircraft · 1s │
│ │ ☰  Search airports, vertip…  │ │  ⤴  │            ⚠ 2 alerts   ft/kt  ⚙   │
│ └──────────────────────────────┘ └──────┘                                     │
│ [Vertiports] [Airports] [Air taxis] [Drones] [Weather] [Restricted]   ┌────┐  │
│                                                                       │12k │  │
│            ✈→          ▒▒▒ TFR ▒▒▒                                    │ ┃  │  │
│     ◆ SFO         ═══green═══◉ Oakland            ✚                   │ ┃  │  │
│                ═══amber═══                                            │ ●  │  │
│        ◉ San Mateo       ═══red═══◉ Fremont                           │ ┃  │  │
│                                                                       │ 0  │  │
│                                                                       └────┘  │
│ ┌──────┐                                                       Altitude  [+]  │
│ │Layers│                                                                 [−]  │
│ └──────┘                                                                 [⌖]  │
│ Situational awareness only — not for navigation · Sources: Sim, ADS‑B   2 km  │
└──────────────────────────────────────────────────────────────────────────────┘
```

| Element | Google Maps analogue | Behaviour |
|---|---|---|
| Search box (top‑left) | Same | Airports, vertiports, waypoints, live callsigns; keyboard navigable |
| Directions button | Same | Opens the Directions panel |
| Category chips | "Restaurants, Hotels…" chips | Filter what is shown on the map |
| Status pill (top‑right) | — (new) | Connection state, aircraft count, **data age** |
| Alerts bell | — (new) | Conflict & airspace alerts; click to fly to it |
| **Altitude selector** (right) | Indoor "floor picker" | Two‑handle range: only show traffic/airspace in that band |
| Layers button (bottom‑left) | Same | Traffic, congestion, corridors, airspace, weather, basemap |
| Zoom / compass / 3‑D tilt | Same | Tilt shows perspective view |
| Disclaimer strip | Attribution strip | Always‑visible safety & source statement |

## 2. Side panel states (400 px, slides in from left)

1. **Place card** (vertiport / airport): name, codes, type, pads in use (live), next
   free slots, local wind, restrictions nearby, buttons **Directions · Save · Share**.
2. **Flight card** (click an aircraft): callsign, type (eVTOL / drone / heli / airliner),
   altitude, speed, vertical rate, heading, origin → destination, progress bar, source &
   data age, **Follow** button.
3. **Directions**: From / To (searchable, swap), vehicle (air taxi / drone / helicopter),
   departure time (now / later), preference (Fastest · Least congested · Quietest ·
   Most efficient). Results list of **route options** with ETA, distance, energy %, max
   altitude, warnings badges. Selected route shows the **vertical profile chart** and a
   leg list ("Climb to 1,500 ft · Corridor SFO‑East · 6.2 nm"). Button **Start**.
4. **Navigation**: big next‑instruction banner, ETA / remaining distance, altitude
   target vs actual, live reroute notice, **End**.
5. **Alerts list**: severity, aircraft involved, time to CPA, distances.

## 3. Map visual language

| Feature | Rendering |
|---|---|
| Airliner | Blue plane icon, rotated to heading |
| Air taxi (eVTOL) | Purple icon |
| Drone | Teal small icon |
| Helicopter | Orange icon |
| Selected / followed aircraft | White halo + trail |
| Corridors | Lines coloured by congestion: green < 40 % · amber < 70 % · red < 100 % · dark red ≥ 100 % |
| Planned route | Thick blue line with white casing (Google's route style); alternatives grey |
| Prohibited / TFR | Red fill 15 % + dashed red outline |
| Controlled (clearance req.) | Blue fill 8 % + outline |
| Weather cell | Animated orange/red polygon |
| Vertiports | Purple "H" circle; badge with pad load |
| Airports | Dark grey runway‑style marker with code |

Labels show altitude in flight levels/ft according to the units setting.

## 4. Mobile

Same components; side panel becomes a **bottom sheet** (peek / half / full), search sits
on top, altitude selector collapses into a chip that opens a slider.

## 5. Accessibility & usability

* Congestion is never colour‑only: route options also show a text label ("Heavy").
* Keyboard: `/` focuses search, `Esc` closes panel, arrow keys in suggestions.
* Units toggle (ft/kt ↔ m/km/h) because pilots and the public use different units.
* Dark map style option for cockpit night use (roadmap).
