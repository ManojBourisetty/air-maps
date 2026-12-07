# Certification and approval package

This folder holds the documents a regulator, an accredited assessor or a partner USS will ask for. They are
**drafts prepared by the engineering team**; none of them has been reviewed or accepted by an authority. An
approval can only be granted by the FAA, EASA/a national aviation authority, or the equivalent body in each
state, after an audit of the organisation as well as the software.

| Document | Purpose | Status |
|---|---|---|
| [PSAA.md](PSAA.md) | Plan for Software Aspects of Approval (DO-278A §12.1): scope, assurance level, lifecycle, compliance | Draft |
| [SDP.md](SDP.md) | Software Development Plan, incl. requirements, design and code standards | Draft |
| [SVP.md](SVP.md) | Software Verification Plan: reviews, analyses, tests, coverage, independence | Draft |
| [SCMP.md](SCMP.md) | Software Configuration Management Plan | Draft |
| [SQAP.md](SQAP.md) | Software Quality Assurance Plan | Draft |
| [TRACEABILITY.md](TRACEABILITY.md) | Hazard / requirement → test matrix, generated and enforced in CI | Automated |
| [APPROVALS.md](APPROVALS.md) | Readiness for FAA LAANC USS, EU U-space USSP, India DigitalSky, Japan DIPS 2.0 and others | Readiness checklist |

What the code already demonstrates for an assessor:

- Hazard log and safety requirements: [../SAFETY_CASE.md](../SAFETY_CASE.md).
- Requirement-based tests with automated traceability (`npx tsx scripts/trace.ts`).
- Interoperability evidence: ASTM F3548 strategic coordination and ASTM F3411 network Remote ID tested against the
  InterUSS reference DSS (`scripts/interuss/run-local-dss.sh up` + `INTERUSS_IT=1 npx vitest run apps/server/test/interuss.integration.test.ts`), run in CI.
- Official airspace data sources with conservative behaviour when they are unavailable (SR-7).

What only the organisation can do: appoint accountable managers, sign agreements with each authority, pass their
audits and onboarding tests, and maintain the management system that these plans describe.
