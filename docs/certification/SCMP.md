# Software Configuration Management Plan (SCMP)

- **Identification:** Git commit SHA identifies every configuration item; releases are annotated tags `vX.Y.Z`.
- **Baselines:** each release tag is a baseline; container images are referenced by digest in deployment manifests.
- **Change control:** protected main branch; changes only via reviewed pull requests with green CI.
- **Problem reports:** GitHub issues; `safety` label for anything touching SR-n; status tracked to closure.
- **Data configuration:** recorded fixtures and the official GeoJSON imports (`OFFICIAL_DATA_DIR`) are versioned with
  the release that used them; the `dataSource` string shown to users names the import file.
- **Archive and retrieval:** Git history plus the container registry; release artefacts retained for the product life.
- **Environment control:** `package-lock.json`, pinned Node LTS image, pinned InterUSS DSS image in CI.
