---
title: Least-Churn Declarative Reconciliation of CODEOWNERS Teams and Bot Permissions Across Mixed Forgejo Namespaces
slug: declarative-forgejo-reconciler-codeowners-teams
description: Architecture study and live pilot evaluation of a declarative Forgejo reconciler that projects one logical teams catalog to native organization teams or personal-repo collaborators, manages CODEOWNERS via bounded prefix markers, and converges protected branches through a single idempotent PR.
abstract: Autonomous coding fleets need consistent least-privilege repository permissions for implementation and review bots alongside reliable CODEOWNERS review routing across both organization and personal user namespaces. Hand-maintained collaborator lists drift silently, whereas whole-file template overwrites destroy repository-specific path ownership and fail repeatedly against branch-protected main branches. We evaluate a declarative reconciler design combining a top-level logical teams catalog, cached owner-kind projection (native organization teams vs. direct personal-repo collaborators), bounded prefix CODEOWNERS markers that preserve last-match-wins specificity, and automatic HTTP 403/422 fallback to a single idempotent pull request. Verified across 40/40 reconciler unit tests and two live pilot repositories, the architecture converged in a single pass without disturbing unrelated collaborators and produced zero write churn on subsequent runs; we also document an adversarial critique of revocation asymmetry, unmatched marker hazards, and catch-all shadowing.
rq_id: RQ-0259
status: concluded
publish_date: 2026-12-29
published: true
tags:
  - forgejo
  - gitops
  - codeowners
  - reconciler
  - software-factory
  - access-control
pdf: null
repo_url: null
authors:
  - name: Nicholas Romero
    role: Lead Researcher
    affiliation: ncrmro.com
    credit: []
ai_assistance:
  - agent: Coding and review agents
    model: Frontier coding models
    role: Reconciler implementation, adversarial architecture critique, and public-edition sanitization
headerImage: null
data_boundary: sanitized-external-ok
history_mode: git+frontmatter
source_revision: RQ-0259@57f5d214f6ce
amendments: []
updated_date: 2026-12-29
id: d8617de0-08d1-46d2-95b2-f87e3f63f61a
createdAt: 2026-12-29
---
## Executive Answer

Teams running automated coding and review bots on a self-hosted Git forge (Forgejo) split repository duties across distinct bot accounts—typically an implementation bot with `write` access and a review bot with `read` access—paired with `CODEOWNERS` files (which automatically assign pull-request reviewers by file path). Across a multi-repository fleet spanning both **Organizations** (which support native teams) and **personal user namespaces** (which only support direct repository collaborators), manual administration drifts silently. Conversely, pushing whole-file `CODEOWNERS` templates destroys repository-specific review rules and fails repeatedly on branch-protected `main` branches.

**How can a declarative reconciler (an automated control loop that aligns live forge state with a configuration file) manage `CODEOWNERS` teams and bot permissions across personal and organization repositories with least-churn convergence?**

By combining four mechanisms in one reconciler:

1. **A top-level logical `teams:` catalog** defining team members, repository permission levels (`read`, `write`, `admin`), and `CODEOWNERS` expansion mode (`auto`, `team`, `members`) once, composed additively into repository profiles and per-repository specs.
2. **Cached owner-kind projection** that probes whether a repository owner is an Organization (`200`) or personal user (`404`) once per owner: for Organizations, it creates or updates native org teams, attaches enrolled repositories, and emits `@<org>/<team>` rules; for personal user namespaces, it projects team permissions to direct repository collaborator grants (skipping the owner account and preserving unrelated collaborators) and expands `CODEOWNERS` entries to `@<member>`.
3. **Bounded prefix `CODEOWNERS` markers** (`# BEGIN FOUNDRY MANAGED CODEOWNERS` / `# END FOUNDRY MANAGED CODEOWNERS`) placed _before_ preserved unmanaged path rules so a managed catch-all (`.*`) never overrides repository-specific ownership under Forgejo's last-match-wins semantics, folding duplicate managed patterns in a single pass.
4. **Protected-branch HTTP 403/422 idempotent PR fallback** that detects both `ErrFilePathProtected` (`422`) and Forgejo 17's `"user cannot commit to repo"` (`403`) on protected `main` and falls back to a single idempotent pull request (`chore/foundry-reconcile-codeowners`), issuing zero writes while the PR is open and zero writes (`actions=[none]`) after merge.

Across `40/40` passing reconciler unit tests (`47/47` across the reconciler and observability script suites; `50/50` in the Foundry PR CI run) and two live pilot repositories, both protected and unprotected repositories converged in a single pass without disturbing pre-existing collaborators and produced zero write churn or duplicate PRs on repeat reconciliation. An independent adversarial review of the implementation also identified concrete hardening items—including an unimplemented `prune_members` schema flag and an org-team concurrency race under `--concurrency 4`—that must be addressed before multi-repo organization rollout.

## Scope and Assumptions

- **Target forge semantics:** Evaluated against Forgejo 17 REST API behavior, where branch protection with `enable_push: false` returns HTTP `403` (`"user cannot commit to repo"`) on direct `/contents` updates and `protected_file_patterns` returns HTTP `422` (`ErrFilePathProtected`).
- **Rule precedence:** Forgejo evaluates `CODEOWNERS` patterns as **Go regular expressions** (not GitHub `.gitignore` globs) with last-match-wins precedence, which is why the catch-all pattern is `.*` and why repository-specific path overrides must appear _after_ generic catch-alls.
- **Additive safety boundary:** Unmanaged collaborators and pre-existing org team memberships are preserved by default. While `prune_members` is reserved in the `teams:` schema, automated member revocation is not yet implemented in either organization or personal namespaces to avoid accidental lockout during initial fleet rollout.

## Architectural Options Compared

We evaluated four designs against six operational requirements:

1. **Option A — Manual per-repository administration:** Operators manually grant bot collaborator roles and hand-edit `CODEOWNERS` per repository.
2. **Option B — Whole-file `file_refs` overwrite:** Push a static `CODEOWNERS` template to every repository on every reconciliation pass.
3. **Option C — One-time `seed_files` bootstrap:** Write `CODEOWNERS` only when missing, then never reconcile future changes.
4. **Option D — Declarative `teams:` catalog + owner-kind projection + bounded prefix markers + idempotent PR fallback:** The implemented Foundry architecture.

| Requirement                            | Option A: Manual                  | Option B: Raw Overwrite             | Option C: One-Time Seed         | Option D: `teams:` + Bounded Markers + PR Fallback                                 |
| -------------------------------------- | --------------------------------- | ----------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------- |
| **Org vs. personal parity**            | Poor (different manual workflows) | Poor (static file cannot adapt)     | Poor (static seed cannot adapt) | **Pass** — one logical catalog projects to `@org/team` or `@member`                |
| **Last-match-wins path safety**        | Fragile                           | **Fail** (wipes repo-local rules)   | Safe after seed, no updates     | **Pass** — managed block precedes preserved unmanaged path rules                   |
| **Protected-branch resilience**        | Manual PR per repo                | **Fail** (errors every run)         | Avoids errors by never updating | **Pass** — HTTP 403/422 falls back to one idempotent PR                            |
| **Single-pass zero-churn idempotency** | N/A                               | Fails on protected/customized repos | Zero churn, permanent drift     | **Pass** — deterministic output; `actions=[none]` while open and post-merge        |
| **Additive blast-radius safety**       | High human error risk             | High (deletes local owners)         | Safe, low coverage              | **Pass** — skips owner self-grant; preserves unrelated collaborators               |
| **Fleet drift auditability**           | None                              | Coarse file hash only               | None after day 1                | **Pass** — structured `drift=` / `actions=` logs with `--mode audit` and `--repos` |

## Evidence Summary

### Observed Implementation and Unit Tests

- **Declarative catalog and projection (`reconcile-repos.mjs`, commits `aeb717d` and `958aa47`):** Added top-level `teams:` schema validation, `WeakMap`-cached `probeOwnerKind`, `resolveCodeownersRules`, pure deterministic `reconcileCodeownersContent`, `--repos` CLI filtering, and HTTP 403 `"cannot commit"` matching in `isProtectedPathError`.
- **Unit test suite (`scripts/reconcile-repos.test.mjs`):** `40/40` unit tests passed locally in `1.23 s` (`47/47` across `scripts/*.test.mjs`; `50/50` reported in the Foundry PR CI run), covering spec layering, invalid team rejection, unmanaged path rule preservation after the managed block, single-pass duplicate pattern folding, `@org/team` vs. `@member` expansion, Forgejo 17 HTTP 403 PR fallback, native org team creation + repo attachment, and second-pass zero-churn idempotency.

### Observed Live Pilot Receipts

Two pilot repositories under a personal user namespace were enrolled in the fleet spec with `maintainers` (`codeowners_mode: members`), `foundry-authors` (`write`), and `foundry-reviewers` (`read`):

- **Branch-protected repository (`research`, commit `25216cc`):** Reconciler granted `foundry: write` and `foundry-review: read`, left three pre-existing unrelated collaborators untouched, hit Forgejo 17 HTTP `403` on protected `CODEOWNERS`, automatically opened a single PR on `chore/foundry-reconcile-codeowners`, logged `actions=[none]` on repeat reconciliation while the PR remained open (zero duplicate commits or PRs), and logged `actions=[none]` with zero collaborator or `CODEOWNERS` drift after merge.
- **Unprotected initial creation (`website`, commit `72ce841a`):** Reconciler granted `foundry: write` and `foundry-review: read`, created bounded `CODEOWNERS` (`.* @ncrmro @foundry-review`), applied `auto-merge` branch and tag protections, and verified `actions=[none]` on Pass 2.

### Inferred Properties

- Caching the owner-kind Promise per `(client, owner)` keeps steady-state reconciliation on converged repositories at `O(owners + repos)` read calls and zero write calls.
- Placing managed rules ahead of preserved unmanaged rules allows legacy repositories with complex subsystem `CODEOWNERS` files to enroll without pre-migration, provided their existing file lives in a probed path.

## Adversarial Critique and Defense

An independent code-level review stress-tested four high-risk failure modes:

1. **Org-team vs. personal-owner parity, concurrency, and blast radius:** Neither org teams nor personal collaborators currently automate member revocation (`prune_members` is validated in the schema but not yet executed in `reconcileRepo`). Worse, while `probeOwnerKind` caches in-flight Promises, `getOrgTeamsCached` and `getTeamMembersCached` await before caching—creating a duplicate-team-creation race when reconciling multiple repositories in the same Organization concurrently under default `--concurrency 4`. Existing org teams also check only `permission` drift, ignoring `includes_all_repositories` and `units_map`. **Defense:** Additive-by-default collaborator handling safely preserves legacy contributors during personal-repo pilots, but in-flight Promise caching (or org-level serialization), `includes_all_repositories`/`units_map` drift checks, and fail-closed `prune_members` handling must land before multi-repo Organization enrollment.
2. **Last-match-wins shadowing via alternate Go regular expressions:** Exact-token folding deduplicates managed `.*` lines without non-deterministic merge loops, and human maintainers are preserved inside the managed rule via `maintainers` (`codeowners_mode: members`). However, if an unmanaged file already contains an alternate valid Go catch-all regex such as `^.*$`, `.+`, or `^/` below the managed block, exact-token matching on `.*` will not fold it, allowing it to shadow the managed catch-all. Similarly, per-repository `codeowners.rules` overrides replace rather than append to a profile's `teams`/`owners` list for the same pattern. **Defense:** Emit an `--mode audit` warning whenever an unmanaged trailing Go catch-all appears after the managed block and document layer replacement semantics explicitly.
3. **Unmatched marker corruption and incomplete `CODEOWNERS` path lookup:** If a manual edit deletes `# END FOUNDRY MANAGED CODEOWNERS` while leaving `# BEGIN FOUNDRY MANAGED CODEOWNERS`, the line scanner skips everything until EOF. Additionally, probing only `CODEOWNERS` and `.forgejo/CODEOWNERS` misses `docs/CODEOWNERS` and `.gitea/CODEOWNERS`, risking silent shadowing if a repo already uses one of those Forgejo-recognized paths. **Defense:** Because `CODEOWNERS` is branch-protected, reconciled updates flow through a human-reviewable PR rather than silent overwrites; hardening `reconcileCodeownersContent` to fail closed on unmatched markers, probing all four Forgejo paths, and rejecting `files`/`codeowners` overlap eliminates both hazards.
4. **Operational failure modes (audit exit code 2, stale PR branches, and 403 over-matching):** While `--mode reconcile` logs `actions=[none]` when the fallback PR is open, `--mode audit` still exits with code `2` until the PR merges because `main` remains drifted. Furthermore, reusing an orphaned `chore/foundry-reconcile-codeowners` branch without resetting it to `defaultBranch` can cause merge conflicts, and matching bare `forbidden`/`not allowed` on HTTP `403` in `isProtectedPathError` can mask read-only token auth failures. **Defense:** Narrow `isProtectedPathError` to Forgejo's specific protected-branch messages, reset orphaned PR branches when no open PR is attached, and verify live Organization enrollment via a scoped `--repos` pilot.

## Recommendation and Conditions That Would Flip It

Adopt **Option D** (`teams:` catalog + owner-kind projection + bounded prefix `CODEOWNERS` markers + HTTP 403/422 idempotent PR fallback) as the standard fleet reconciliation pattern. Before expanding from personal-namespace pilots to multi-repo Forgejo Organizations, land the four adversarial hardening fixes: (1) Promise-cached/serialized org-team reconciliation + `includes_all_repositories`/`units_map` drift checks, (2) fail-closed unmatched-marker handling + 4-path `CODEOWNERS` probing, (3) narrowed HTTP 403 protected-path matching + orphaned PR branch reset, and (4) explicit fail-closed or implemented `prune_members`.

**Conditions that would change this recommendation:**

- Frequent member offboarding on personal-owner repositories would require adding an explicit managed-collaborator revocation ledger.
- Migrating all repositories into Forgejo Organizations would allow retiring the personal-owner collaborator projection layer entirely.