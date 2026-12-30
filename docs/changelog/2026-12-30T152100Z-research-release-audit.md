# Verify deployed research releases

The website release job verifies every member of each published RO bundle against its Git-reviewed SHA256SUMS pin and reads back the private AIAA PDF with the existing deployment identity. The scheduled audit checks bundle availability and the anonymous access boundaries without deployment credentials. The draft egg entry stays out of public discovery and its release receipt reports missing storage until an approved export is staged.

Observability — The Website Release and Cron jobs emit a JSON receipt with the deployed revision, bundle coverage and paper checksum when storage access is enabled. Grafana metrics and alerts are N/A.

Product metrics — N/A.

To enable a reviewed RO export, put its public-safe files under
`code/web/research-release-inputs/<slug>/`. Add the SHA-256 of its
`SHA256SUMS` to `code/web/research-release-pins.json` under that slug, and
set the research post's `ro_bundle`, an eligible public `data_boundary`,
and `published: true` in the same change.
Validate checks the pinned export before merge. Release uploads only members
listed in the verified inventory, then activates the Worker with that
inventory's storage path. An interrupted upload leaves the previous
Worker's bundle available. Subsequent releases reuse a completed upload.
