---
title: "Budget-Aware Agent Orchestration: From RCPSP Heuristics to Hard Admission Control"
description: "An amended research note tracing how a February 2026 multi-budget scheduling hypothesis evolved into three shipped control planes: Kueue v1beta2 priority admission with presence-aware spill, governance-policy.v1 dual attention budgets (<= 3/day human interruptions), and Foundry ATIF-v1.8 trajectory accounting."
abstract: "In February 2026, an initial note on this site framed agentic workflow management as a Resource-Constrained Project Scheduling Problem (RCPSP) over five budgets—human attention, risk, time, money, and tokens—and sketched a calendar-block JSON schedule to coordinate them. Ten months of operating autonomous software and research agents across self-hosted infrastructure refuted the calendar-block premise while validating the multi-budget diagnosis: humans do not maintain manual schedules for background agents; admission controllers do. Led by Nicholas Romero across the ks.systems Foundry and Fleet OS research program (RQ-0100, RQ-0123, RQ-0124), this amended research note documents the three-plane architecture that actually survived contact with production: (1) Kueue v1beta2 compute admission with a four-tier WorkloadPriorityClass hierarchy and desktop presence-aware spill, (2) a CODEOWNERS-locked governance-policy.v1 ingress enforcing hard daily attention quotas (<= 3 human interruptions/day, <= 6 inter-resident summons/day, session thread ack budget = 2) and explicit autonomous ceilings, and (3) Foundry ATIF-v1.8 trajectory accounting paired with reversible eval-dag-v1 graphs and stage-level lifecycle telemetry. This publication also establishes the site's precedent for amended research notes—redirecting an earlier blog post into the research record with transparent revision history and AI-assistance disclosure."
rq_id: "RQ-0100 / RQ-0124"
status: "working-paper"
publish_date: 2026-02-06
updated_date: 2026-12-26
published: true
data_boundary: "sanitized-external-ok"
supersedes: "/posts/budget-aware-agent-orchestration/"
repo_url: "https://github.com/keystone-systems/os"
tags:
  - agent-orchestration
  - kueue
  - governance
  - attention-budgets
  - atif
  - evals
  - ks-systems
amendments:
  - date: 2026-12-26
    version: "v2 — Production Amendment"
    supersedes: "/posts/budget-aware-agent-orchestration/"
    summary: "Converted the February 2026 speculative blog post into a canonical research note with a permanent redirect. Replaced the hypothetical calendar-block JSON scheduler with the three control planes shipped in 2026: Kueue v1beta2 four-tier priority admission and presence-aware spill, governance-policy.v1 dual attention budgets (<= 3/day human interruptions), and Foundry ATIF-v1.8 trajectory accounting."
  - date: 2026-02-06
    version: "v1 — Initial Note"
    summary: "Published original blog post framing agentic orchestration as a five-budget RCPSP problem (human attention, risk, time, money, tokens) with a speculative cognitive-block JSON schema."
authors:
  - name: "Nicholas Romero"
    role: "Lead Researcher / Principal Investigator"
    affiliation: "ks.systems / ncrmro.com"
    credit:
      - "Conceptualization"
      - "Methodology"
      - "Investigation"
      - "Supervision"
      - "Writing – Original Draft"
      - "Writing – Review & Editing"
ai_assistance:
  - agent: "Antigravity / T3 Code"
    model: "Gemini Neon"
    role: "Empirical Synthesis, Amendment Architecture & Manuscript Drafting"
    notes: "Audited the February 2026 note against shipped governance-policy.v1 manifests, Kueue v1beta2 queue configurations, and ATIF-v1.8 harness specs; implemented the site's amended-research-note schema and drafted this v2 revision under lead researcher direction."
  - agent: "KS Foundry Resident Agents"
    model: "Multi-model (local & frontier eval cohort)"
    role: "Telemetry Collection, Schema Validation & Eval Harness Execution"
    notes: "Executed bounded Foundry workflow runs, DuckLake lifecycle queries, and ATIF-v1.8 recall/ablation verification suites whose outputs informed the shipped budget thresholds."
---

> **Why this is an amended research note.** An earlier version of this piece appeared as a blog post on February 6, 2026 (`/posts/budget-aware-agent-orchestration/`), before any of the infrastructure described below existed in production. Rather than silently overwriting a stale prediction—or leaving a speculative sketch detached from the systems that replaced it—we have redirected the original post here and established a first-class revision record for amended research notes going forward.

## 1. Thesis: Admission Controllers Replaced the Calendar

In February 2026, I argued that agent swarms stall not because models run out of tokens, but because they contend for five invisible budgets: **human attention, risk, time, money, and tokens**. The diagnosis held up. The prescription did not.

The February draft borrowed the Resource-Constrained Project Scheduling Problem (RCPSP) from operations research and proposed a daily JSON schedule dividing a human's workday into `planning_blocks`, `review_blocks`, and `flow_blocks`. Each agent task would declare an upfront estimate of review minutes and risk delta, and a scheduler would slot tasks into matching calendar blocks.

Ten months of running autonomous coding, operations, and research agents across self-hosted infrastructure revealed why that model is etiolated in practice: **nobody maintains a daily cognitive-block manifest for their agents, and upfront review-time estimates drift faster than the work itself.** When a cluster is saturated or a resident agent loops on a flaky alert, a static JSON schedule does not stop the bleeding.

What survived contact with production is simpler and stricter: **hard admission control across three independent planes.**

| February 2026 Hypothesis | Shipped 2026 Control Plane | Enforced Invariant |
| --- | --- | --- |
| Daily JSON `flow_blocks` & task durations | **Compute Admission:** Kueue `v1beta2` + desktop presence spill + AI Gateway priority | Interactive human sessions never contend with deferrable batch or cron agents. |
| Manual `review_blocks` & risk-capacity integers | **Governance Ingress:** `governance-policy.v1` locked via `CODEOWNERS` on protected `main` | Hard daily quotas (`<= 3` human interruptions, `<= 6` inter-resident summons, ack budget `2`) and explicit `autonomous_ceiling` boundaries. |
| "Track actuals against estimates" | **Trajectory Accounting:** Foundry `ATIF-v1.8` + `eval-dag-v1` + DuckLake lifecycle measures | Every run emits verifiable trajectories, stage durations (`triage -> planning -> implement -> review`), and failure-class attribution. |

RCPSP remains a useful mental model for *why* single-resource optimization fails—a construction site cannot schedule every trade onto one crane, and a fleet cannot run unbounded browser or inference sweeps while an operator is reviewing brownfield PRs. The shift in 2026 was moving those constraints out of advisory schedules and into **non-bypassable admission boundaries**.

---

## 2. Plane One: Compute Admission and Presence-Aware Spill (Kueue `v1beta2`)

Tokens are rarely the binding constraint on self-hosted hardware; **tail latency during human-present work** is. Early fleet telemetry (`RQ-0123`, `RQ-0124`) exposed a concrete failure mode: static CPU and RAM reservations do not protect interactive responsiveness—compositor smoothness, audio, video calls, or interactive LLM time-to-first-token (TTFT)—when background agent jobs or local model inference contend for shared GPU VRAM and page-fault bandwidth. Worse, inference queue priorities that only reorder *waiting* requests fail to evict already-running batch streams.

Instead of asking humans to schedule background tasks around "flow blocks," compute admission now separates interactive work from deferrable automation at the cluster and gateway layers:

1. **Four-Tier `WorkloadPriorityClass` Hierarchy (`kueue.x-k8s.io/v1beta2`):** Under a shared compute cohort (`Cohort/ocean-compute`), opt-in Kubernetes Jobs for CI and embedding workloads enter `ClusterQueue` / `LocalQueue` admission through four explicit priority tiers:
   - `interactive-high` — reserved for operator-present interactive sessions; runner launch profiles explicitly block unprivileged CI jobs from escalating into this class.
   - `ci-batch` — foreground pull-request checks and active implementation jobs.
   - `batch-deferrable` — backfill indexing, corpus sweeps, and opportunistic evaluations.
   - `cron-low` — scheduled maintenance and staleness sweeps, matched alongside AI Gateway request-priority rules that demote explicit cron workflow paths (`/.forgejo/workflows/cron-`, `/.github/workflows/cron-`) without falsely demoting ordinary branches.
2. **Presence-Aware Spill:** Workstation and laptop presence daemons publish live operator-presence state so opportunistic cluster capacity is harvested when the human is away and yielded when the human is at the keyboard.
3. **Need-to-Know Spill Boundaries (`RQ-0124`):** When local capacity saturates, only workloads classified `upstream-ok` or `sanitized-external-ok` are eligible to spill to external batch APIs or hosted subscriptions. Workloads tagged `local-only` stay strictly on self-hosted hardware—trading wall-clock time rather than violating data residency.

This collapses the February post's "Time," "Money," and "Tokens" budgets into enforceable queue mechanics: priority classes protect interactive latency, presence signals harvest idle compute, and data-boundary labels gate external spend.

---

## 3. Plane Two: Dual Attention Budgets and `governance-policy.v1`

Human attention proved to be the scarcest budget—and the easiest for an enthusiastic agent fleet to exhaust. A single noisy monitor or an over-eager reviewer loop can burn an operator's entire day in ten-minute fragments.

The February draft treated attention as a soft minute-counter (`120 min/day`). In production, **interruption count** matters more than estimated minutes because every context switch carries a fixed cognitive tax. The shipped `governance-policy.v1` manifest encodes attention and risk as a single declarative ingress file, locked to human owners via `CODEOWNERS` so the software factory reads policy only from the protected `main` SHA:

```yaml
version: "1"
org: keystone
archetype: keystone-personal

attention_budgets:
  human_interruption_per_day: 3
  inter_resident_summons_per_day: 6
  session_thread_ack_budget: 2

privacy_defaults:
  data_boundary: local-only
  respect_opt_out_roster: true
  strip_home_gps_exif: true
```

Three structural properties make this work where calendar blocks failed:

- **Dual Attention Quotas:** Capping `human_interruption_per_day: 3` forces every upstream layer—alert deduplication, resident-agent triage, and asynchronous PR batching—to absorb noise before paging a person. A separate `inter_resident_summons_per_day: 6` cap (plus `session_thread_ack_budget: 2`) prevents agent-to-agent chatter from turning into a self-reinforcing token and coordination storm.
- **Explicit Autonomous Ceilings vs. Human Gates:** Rather than assigning each task an arbitrary integer `risk.delta`, every policy declares an explicit `autonomous_ceiling` (for example: `read_only_investigation`, `draft_wiki_or_research`, `open_issue_or_pr`, `propose_signal_collector`, `dispatch_bounded_foundry_dag`) alongside a non-negotiable `human_approval_required` list (`spend`, `public_publish`, `permission_change`, `policy_merge`, `external_outreach`).
- **Two Governance Planes with Distinct Escalation Channels:** Operational fires (`plane: internal_reliability`, tier 1 webhook ingress from Alertmanager) may route to real-time chat when deduplicated by alert fingerprint. Strategic blindspots and cadence staleness sweeps (`plane: product_governance`, tiers 2–3 on weekly cron schedules) route exclusively to asynchronous Forgejo issues and PRs—never interrupting deep work.

The `<= 3/day` cap acts as a forcing function for the entire architecture. When an agent cannot casually ping a human for clarification, it must either stay within its autonomous ceiling, open a well-evidenced asynchronous PR, or wait for the next batched review window.

---

## 4. Plane Three: Trajectory Accounting (`ATIF-v1.8`) and Lifecycle Measures

The February note ended with an unimplemented wish: *"Track actuals against estimates."* Without structured telemetry, budget rules turn into superstition—you never know whether a policy is saving attention or silently dropping work.

Across the Foundry software factory (`RQ-0100`) and evaluation harness work, we closed that loop with two complementary mechanisms:

1. **Reversible `ATIF-v1.8` + `eval-dag-v1` Evidence:** Every evaluated agent run emits a standard `ATIF-v1.8` trajectory that passes upstream allowlist validation unchanged, while custom workflow metadata lives strictly inside versioned `extra["ncrmro.*"]` namespaces alongside a companion `dag.json` (`eval-dag-v1`) capturing non-LLM nodes (deterministic checks, verifiers, and blind human judges). Skills, prompts, and governance policies cannot merge without verifiable eval evidence (`oracle = 1.0` / `nop = 0.0` discriminability, pinned subject SHAs, and `conclusion.json` verdicts).
2. **Foundry Lifecycle & Failure-Attribution Measures:** The `ks-foundry-lifecycle-measures` policy tracks queue open age, per-stage durations (`triage -> planning -> implement -> review`), and failure attribution by stage and failure class across DuckLake ETL and Mimir. Instead of guessing which task types consume review bandwidth, the pipeline measures where PRs actually stall and which failure classes trigger human intervention.

---

## 5. Implication: Design the Forcing Function, Not the Schedule

If you are operating more than two autonomous agents across real repositories, skip the calendar-block scheduler. Start by placing hard caps at the boundaries that actually hurt when breached:

1. **Put a hard ceiling on human interruptions** (we settled on `<= 3/day` and `<= 6/day` inter-resident summons) in a version-controlled, human-owned policy file, and force lower-tier governance into asynchronous queues.
2. **Separate interactive compute from deferrable batch work** with real admission control (such as Kueue `v1beta2` priority classes and presence-aware spill) so background automation never degrades the human's terminal, browser, or interactive inference latency.
3. **Require structured trajectory and stage-duration accounting** (`ATIF-v1.8` + lifecycle metrics) before widening any agent's `autonomous_ceiling`.

The bottleneck in 2026 is still not how fast an agent can generate a diff. It is whether your admission planes protect human judgment closely enough for that diff to be worth reviewing.
