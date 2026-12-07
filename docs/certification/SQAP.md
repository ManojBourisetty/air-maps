# Software Quality Assurance Plan (SQAP)

- **Independence:** QA is performed by a person outside the development reporting line (to be appointed).
- **Activities:** audit that each release followed the SDP/SVP/SCMP; check the traceability matrix is complete;
  confirm open `safety` problem reports are assessed; witness the InterUSS interoperability run.
- **Records:** a release conformity record per tag (checklist + sign-off), stored with the release.
- **Release gate:** no release with a red CI, an untraced SR/H, or an unassessed safety problem report.
- **Supplier and data oversight:** review terms and quality of each external data source (FAA AIS, OpenAIP,
  ADS-B provider, weather) annually and on change.
