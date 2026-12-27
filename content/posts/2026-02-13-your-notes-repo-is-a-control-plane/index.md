---
title: Your Notes Repo Is a Control Plane
description: Amended December 2026 — I don't use a notes repo as a control plane anymore. Once agents started running unattended across Keystone, Artera, Sunny, and ncrmro.com/lab/, flat markdown broke down and I moved execution to Foundry.
publish_date: 2026-02-13
updated_date: 2026-12-26
tags: ["technical", "agents", "git", "governance", "foundry"]
slug: your-notes-repo-is-a-control-plane
headerImage: null
id: f2108b6e-534e-596d-afd9-0585a2ccb2b9
createdAt: 2026-02-13
amendments:
  - date: 2026-12-26
    version: "v2 — Foundry Replacement"
    summary: "Replaced the February 2026 notes-repo control-plane post with what replaced it in production: Foundry (ncrmro/foundry, USC-0027) on self-hosted Forgejo with guarded monotonic issues, a central ncrmro/agents harness, CODEOWNERS-locked governance.yaml in ncrmro/wiki, and PRD-0072 Governance. Noted catalyst as an early precursor to ai-outfitter and foundry."
  - date: 2026-02-13
    version: "v1 — Initial Post"
    summary: "Original post proposing a Git-tracked markdown notes repo with TASK.md frontmatter, a root CLAUDE.md, and git worktrees as an agent control plane (preserved in Git history)."
---

> **Amendment (2026-12-26):** I don't use a notes repo as a control plane anymore—I use **Foundry** (`ncrmro/foundry`) on self-hosted Forgejo with guarded monotonic issues (`USC-0027`), a central `ncrmro/agents` harness, and a `CODEOWNERS`-locked `governance.yaml` in `ncrmro/wiki` (see [`ncrmro.com/lab/foundry-lineage/`](https://ncrmro.com/lab/foundry-lineage/)). The original February 2026 post is preserved in Git history if you want to read the earlier notes-repo version; the `catalyst` repo referenced there was an early precursor to `ai-outfitter` and `foundry`.

An earlier version of this post argued that a Git-tracked markdown repo with `TASK.md` files, a root `CLAUDE.md`, and `git worktree` sandboxes could orchestrate AI agents across projects. That worked while I was the only one writing to the repo. It fell apart the week agents started running unattended across [Keystone](https://ks.systems), [Artera](https://artera.space), Sunny, and [`ncrmro.com/lab/`](https://ncrmro.com/lab/).

## Why the notes-repo control plane died

A flat markdown repo is good at holding durable notes. It is a terrible place to run an execution control plane:

- **Status-only PR spam.** Storing task state, cross-links, and daily rollups in Git turns every routine update into a branch, a pull request, and a CI run. Knowledge repos drown in churn and merge conflicts.
- **Forge split-brain.** Leaving issues and pull requests open on both GitHub and a self-hosted Forgejo instance guarantees that triage, review state, and history diverge.
- **Polite suggestions instead of boundaries.** A root `CLAUDE.md` or `AGENTS.md` does not stop an agent from burning your attention budget, opening duplicate PRs for the same artifact, or leaking private context into public repos.

## What replaced it: Foundry

Execution state moved out of markdown files and into **`ncrmro/foundry`** running on a single canonical self-hosted Forgejo instance (`USC-0027`). Public GitHub mirrors are strictly read-only with Issues and Pull Requests disabled.

Instead of `TASK.md` files and status-only PRs, Foundry uses:

- **Guarded monotonic issues.** The issue body is rewritten in place as the authoritative current-state summary, and incremental session notes append as dated journal comments—zero CI runner cost, zero branch churn.
- **Hard PR caps.** At most one open PR per canonical artifact ID (`PRD-NNNN`, `RQ-NNNN`, `WS-NNN`), and zero same-repo drafting PRs spawned by autonomous reviewers.
- **One Product Kanban board + synced Milestones.** Delivery dates live on Forgejo Milestones synced back to the canonical product issue; individual engineering repos do not groom separate boards.
- **Git for durable decisions only.** Engineering PRs carry a timestamped `docs/changelog/YYYY-MM-DDTHHMMSSZ-<slug>.md` decision record, and contract fixtures are gated in CI by a zero-dependency recursive Draft 2020-12 JSON Schema validator (`scripts/json-schema-2020-12.mjs`).

Shared skills (`.agents/skills/`) and execution policy (`AGENTS.md`) live in one central harness repo (`ncrmro/agents`) rather than being copied into vaults or consumer repos, with a pinned `## Eval evidence` block required before harness changes can be approved.

## What stayed in the wiki

My wiki (`ncrmro/wiki`) went back to being a wiki—not a task runner. It holds cross-project lineage (`product-lineage.md`), product priorities (`product.md`), and research notes indexed by Quiescent hybrid search (`/api/v1/search`), plus a single `CODEOWNERS`-locked `governance.yaml` (`governance-policy.v1`) that sets hard ceilings agents cannot edit:

```yaml
attention_budgets:
  human_interruption_per_day: 3
  inter_resident_summons_per_day: 6
  session_thread_ack_budget: 2

privacy_defaults:
  data_boundary: local-only
  respect_opt_out_roster: true
  strip_home_gps_exif: true
```

Above Foundry and `governance.yaml` sits the human layer currently tracked in `PRD-0072` (*Governance*) under [`ncrmro.com/lab/foundry-lineage/`](https://ncrmro.com/lab/foundry-lineage/): three-parameter alignment (competence, enjoyment, livelihood), a protected **agentless-life** boundary, and opt-in Alignment Cards so personal context stays `local-only` by default.

Notes in Git are still worth keeping. They just belong to knowledge, not orchestration. For the control plane, I use Foundry.
