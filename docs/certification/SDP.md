# Software Development Plan (SDP)

## Environment
TypeScript 5 (strict), Node.js 22 LTS, React 19, MapLibre 5, vitest. Builds are reproducible from `package-lock.json`
(`npm ci`), container builds from `Dockerfile` pinned to a Node LTS image.

## Requirements standard
- Safety requirements are numbered `SR-n` in the safety case and trace to hazards `Hn`.
- Every safety requirement is verifiable and traced to at least one test via a `// @verifies` tag (checked in CI).
- External interface requirements reference the governing standard section (ASTM F3548-21, F3411-22a, FAA AIS layer
  definitions, OpenAIP API).

## Design standard
- Safety-relevant logic lives in pure functions in `packages/core` (no I/O), so it can be tested deterministically.
- Any external data source must expose status and freshness; a failure must degrade to a conservative state, never
  to "clear".
- Simulated data is always labelled and never shown in `live` mode.

## Code standard
- `strict` TypeScript; no `any` in `packages/core` public types; no silent `catch` in verdict paths.
- Units are explicit in names (`altFt`, `floorFt`, `distNm`) and altitude references are explicit (`floorRef: 'AGL'|'MSL'`).
- Secrets only from the environment.

## Change process
Every change goes through a pull request with: linked requirement or problem report, tests, reviewer approval,
green CI (typecheck, unit tests, build, InterUSS integration, traceability).
