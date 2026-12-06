# Software Verification Plan (SVP)

## Methods
| Method | Applies to | Evidence |
|---|---|---|
| Requirement-based unit tests | All SR-n | `packages/core/test`, `apps/server/test` |
| Recorded real-data tests | Official airspace verdicts (Oakland Class C, P-56, Kansas) | `apps/server/test/fixtures/faa/` |
| Interoperability tests | ASTM F3548 / F3411 against the InterUSS reference DSS | `interuss.integration.test.ts`, CI job `interuss` |
| Robustness tests | Feed failure, malformed input, overload | `hardening.test.ts`, `airspace.test.ts` › failing feed |
| Reviews | Requirements, design, code, test procedures | Pull-request reviews |
| Traceability analysis | Hazard → requirement → test | `scripts/trace.ts`, `trace.test.ts` (fails CI on gaps) |
| Structural coverage | AL4: not required by DO-278A; statement coverage reported as a quality metric | `vitest --coverage` (to add) |

## Independence
AL4 objectives requiring independence (verification of requirements-based test results) are performed by a reviewer
who did not author the change. To be staffed (SAFETY_CASE O7).

## Regression
Full suite on every pull request; InterUSS interoperability on every pull request; official-data fixtures are
re-recorded on each AIRAC cycle (28 days) and diffs reviewed.

## Problem reporting
Defects found in verification are logged as issues labelled `safety` with the affected SR/H, and must be closed or
assessed before release.
