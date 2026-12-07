# Regulator and network onboarding readiness

Filing directly with a national authority requires that authority to admit Air Maps as a provider. Until then,
`AuthorizationService` hands the operator off to the official portal with a pre-filled application (status
`handoff`), and never claims approval (SR-5). This page lists, per scheme, what is built and what the organisation
must still do.

## United States — FAA LAANC USS
| Requirement | Ready in code | Organisation action |
|---|---|---|
| UAS facility map grid ceilings | ✅ official FAA UAS Facility Map (`FAA_UAS_FacilityMap_Data_V5`) drives the verdict and pre-check | — |
| Airspace, SUA, NSUFR, TFR checks | ✅ FAA AIS layers + live TFR feed | — |
| Part 107 / 44809 request flows, auto vs further coordination | ◑ pre-check flags eligibility for automatic authorization; request payloads to the FAA LAANC API to implement against FAA's interface document (available only after selection) | Apply in an FAA LAANC onboarding window; sign the MOA; pass FAA's API tests and the USS performance rules |
| Record keeping and audit | ✅ SQLite audit trail of every authorisation step | Data retention policy |
| Remote ID (Part 89) | ✅ ASTM F3411 display and service provider | FAA RID USS MOA if offering a network RID service |

## European Union — U-space Service Provider (Reg. (EU) 2021/664)
| Requirement | Ready in code | Organisation action |
|---|---|---|
| Network identification service (Art. 8) | ✅ ASTM F3411 | — |
| Geo-awareness (Art. 9) | ◑ OpenAIP adapter (needs key) + official GeoJSON import for each state's UAS geographical zones (ED-269 data can be converted) | Obtain each state's ED-269 zone data and data-use licence |
| UAS flight authorisation (Art. 10) | ✅ F3548 strategic deconfliction tested against InterUSS | — |
| Traffic information (Art. 11) | ✅ live traffic and conflict alerts | — |
| Common information service connection | ◑ standards-based APIs | Contract with the designated CIS provider of each U-space airspace |
| Certification (Art. 14–15) | Plans in this folder | Management system, safety and security assessments, certificate from EASA / the NAA |

## India — DigitalSky
Ready: NPNT-style permission artefact flow can be modelled with the existing authorisation records; green/yellow/red
zone verdicts via the official import. Organisation: apply for DigitalSky provider API access with DGCA; Indian
entity and data localisation.

## Japan — DIPS 2.0
Ready: application text generation and hand-off. Organisation: MLIT partner/API access; Japanese-language support
for the application flow.

## Others
- **Australia (CASA)** — "verified" drone safety app scheme: needs CASA's data feed agreement and app verification.
- **UK (CAA)** — Drone and Model Aircraft Registration integration; NATS data licence for UK airspace.
- **Brazil (DECEA SARPAS)**, **China (CAAC UOM)** — require a licensed local partner.

## Interoperability testing
Before applying anywhere that uses ASTM standards, run the InterUSS `monitoring` qualifier suites (uss_qualifier)
against a deployment. The local DSS setup in `scripts/interuss/` is the starting point.
