# 2026-12-27T15:00:00Z — Align CI to 3-Workflow Foundry Website Audit Standard

## Context

`ncrmro/website` ran both the new Foundry `actions/website-audit` step inside `validate.yaml` and legacy `ncrmro/agents/.forgejo/workflows/website-visual-diff.yaml` jobs in `validate.yaml` and `deploy.yaml`. Spoke website repositories are standardizing strictly on three canonical workflows (`validate.yaml`, `agent.yaml`, `release.yaml`) with zero extra workflow files and SHA-pinned Foundry `actions/website-audit` (USC-0028).

## Decision

- Removed the duplicate legacy `visual-diff` job from `.forgejo/workflows/validate.yaml` and re-pinned `ncrmro/foundry/actions/website-audit@96d5d376e5cffec08588c6c86db3c8448927b921`.
- Renamed `.forgejo/workflows/deploy.yaml` → `.forgejo/workflows/release.yaml`, dropped the legacy `sync-screenshots` job, and added a post-deploy live `actions/website-audit` step against `https://ncrmro.com/`.

## Trade-offs

- Consolidating onto `validate.yaml`, `agent.yaml`, and `release.yaml` removes legacy LFS screenshot-sync drift and Agent Pages 403 upload failures while keeping PR preview and post-deploy verification standardized on Foundry USC-0028.
