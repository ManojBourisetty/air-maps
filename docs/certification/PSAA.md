# Plan for Software Aspects of Approval (PSAA)

*Standard: RTCA DO-278A, "Software Integrity Assurance Considerations for CNS/ATM Systems". Draft for discussion with the approval authority.*

## 1. System overview
Air Maps is a ground-based CNS/ATM information service: a live air-traffic and airspace map, routing advisory,
"Can I fly here?" verdicts, and strategic deconfliction / authorisation filing through UTM (ASTM F3548) and network
Remote ID (ASTM F3411). Components: `packages/core` (models, routing, verdict logic), `apps/server` (data
ingestion, engine, API, UTM/RID clients), `apps/web` (display). Architecture: [../ARCHITECTURE.md](../ARCHITECTURE.md).

## 2. Assurance levels (AL)
Assigned from the hazard classification in [../SAFETY_CASE.md](../SAFETY_CASE.md) (Cat/Haz/Maj/Min).

| Function | Worst credible effect | Proposed AL |
|---|---|---|
| Airspace verdict (`check.ts`, `live/airspace.ts`), restricted-volume routing (`airspace.ts`, `router.ts`), authorisation status (`authorization/`) | Hazardous (H3, H5, H6) mitigated by advisory posture and authority hand-off | **AL4** |
| Traffic display, Remote ID display, weather and launch layers | Major (H1, H2, H8, H9) | AL5 |
| UI chrome, search, analytics | No safety effect | AL6 |

The product is advisory ("not for navigation", SR-6). Raising any function to AL3 requires removing that posture
and re-assessing.

## 3. Software lifecycle
Iterative: requirement → design note → code → requirement-based tests → review, per change. Lifecycle data:
SDP, SVP, SCMP, SQAP (this folder); requirements in the safety case and API contract; source and tests in Git.

## 4. Means of compliance
| DO-278A objective group | Means |
|---|---|
| Planning (Table A-1) | This PSAA plus SDP/SVP/SCMP/SQAP |
| Requirements, design, code (A-2…A-5) | SDP standards; reviews recorded on pull requests |
| Integration and testing (A-6, A-7) | vitest suites, InterUSS integration test, recorded official-data fixtures; traceability enforced by `trace.test.ts` |
| Configuration management (A-8) | SCMP: Git, protected branch, signed releases, container digests |
| Quality assurance (A-9) | SQAP: independent QA sign-off per release |
| Approval liaison (A-10) | Stage-of-involvement reviews with the authority (proposed: SOI 1 planning, SOI 2 development, SOI 3 verification, SOI 4 final) |

## 5. COTS and adaptation data
Third-party libraries (MapLibre, ws, React) and external data (FAA AIS, OpenAIP, ADS-B, METAR) are treated as COTS
/ adaptation data: each feed has validation, freshness checks and a conservative failure mode (SR-1, SR-7).

## 6. Open items
Independence of verification for AL4 objectives, tool qualification assessment for vitest/tsc (expected: no
qualification needed, outputs are reviewed), and the authority's agreement to this plan.
