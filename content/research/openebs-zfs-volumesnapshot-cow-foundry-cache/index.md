---
title: OpenEBS ZFS VolumeSnapshot Copy-on-Write Clones vs. Containerd Layers and Object-Store Hydration for CI Caches
slug: openebs-zfs-volumesnapshot-cow-foundry-cache
description: Working paper auditing live OpenEBS ZFS-LocalPV deployments and NVMe write telemetry, identifying four concrete Kubernetes admission, WaitForFirstConsumer, snapshot-reaper, and memory-cap blockers before CoW CI cache clones can ship.
abstract: "Self-hosted CI runners and developer workstations burn significant NVMe endurance re-hydrating container layers, package caches, and build trees on every job. OpenEBS ZFS-LocalPV offers instant, zero-copy VolumeSnapshot Copy-on-Write (CoW) clones on ZFS-backed Kubernetes nodes, promising near-zero hydration writes. In this working paper we audit a live K3s + OpenEBS ZFS-LocalPV cluster and its NVMe write telemetry—where containerd runtime datasets were the largest single write contributor (4.09–16.04 MB/s sustained, bursting to 86.81 MB/s on runner starts)—and review a static Kustomize prototype. While OpenEBS ZFS-LocalPV is healthy in production, adversarial review exposed four concrete blockers that prevent static manifests from shipping safely: emptyDir-only CEL admission rules, WaitForFirstConsumer seed-PVC deadlocks and immutable snapshot rotation/clone-reaper needs, hardcoded hot/cold object-store lifecycle endpoints, and tight pod memory caps that constrain tmpfs scratch on non-ZFS nodes."
rq_id: RQ-0144
status: working-paper
publish_date: 2027-01-01
published: true
tags:
  - zfs
  - openebs
  - kubernetes
  - ci-cd
  - nvme
  - storage
pdf: null
repo_url: null
authors:
  - name: Nicholas Romero
    role: Lead Researcher
    affiliation: ncrmro.com
    credit: []
ai_assistance:
  - agent: Coding and research agents
    model: Frontier coding models
    role: Cluster telemetry audit, adversarial manifest review, and public-edition sanitization
headerImage: null
data_boundary: sanitized-external-ok
history_mode: git+frontmatter
source_revision: RQ-0144@e77a2442fc1b
amendments: []
id: ecc846d4-266c-452e-b122-ec338f2a24ec
createdAt: 2027-01-01
---
# OpenEBS ZFS VolumeSnapshot Copy-on-Write Clones vs. Containerd Layers and Object-Store Hydration for CI Caches

> **Status:** Working paper (`RQ-0144`). Initial live cluster inspection and adversarial prototype review complete; controlled A/B write benchmark pending resolution of the four design blockers below.

## Question

Can OpenEBS ZFS `VolumeSnapshot` Copy-on-Write (CoW) clones materially reduce CI runner and developer-workstation NVMe cache writes compared to `containerd` layer unpacking and S3 object-store hydration?

## Key Observations

Live cluster and NVMe write telemetry from a ZFS-backed K3s fleet established both the motivation and the operational boundary:

- **OpenEBS ZFS-LocalPV is already live and healthy:** `zfs-localpv-controller` and node DaemonSet pods run cleanly on ZFS-backed nodes, provisioning encrypted ZFS child datasets directly under standard parent datasets (`kube-pv` for snapshotted durable state vs. `kube-pv-nosnap` for excluded caches).
- **Container runtime churn dominates NVMe writes:** Host telemetry showed `rpool/crypt/containerd/*` as the #1 NVMe write contributor on the primary server (`4.09–16.04 MB/s` sustained logical writes, bursting to `86.81 MB/s` device writes during CI runner starts).
- **Misplaced cache PVCs amplify snapshot pinning:** Auditing manifests caught build-cache PVCs initially placed on snapshotted NVMe classes instead of `-nosnap` classes—pinning deleted build artifacts until snapshots expired.
- **Heterogeneous nodes need a non-ZFS fallback:** Non-ZFS worker nodes (e.g., LUKS + LVM + ext4 laptops) cannot mount OpenEBS ZFS clones and must instead use bounded memory-backed `emptyDir` (`medium: Memory`) with matching container memory limits.

## Four Concrete Blockers Surfaced by Adversarial Review

Before shipping static Kustomize manifests or running a live A/B clone benchmark, four operational contracts must be resolved:

1. **CEL admission conflicts (`emptyDir`-only runners):** Hardened CI runner admission policies enforce `volumes.all(v, has(v.emptyDir))`, which rejects per-job CoW clone PVCs unless an explicit allowlist and runner-plugin lifecycle contract is added.
2. **`WaitForFirstConsumer` deadlocks and snapshot pinning:** A static seed PVC without a consumer remains `Pending` on `WaitForFirstConsumer` storage classes, and an OpenEBS `VolumeSnapshot` is immutable once taken. Production use requires a scheduled seed-refresh CronJob plus a **clone reaper / TTL** so crashed CI jobs do not pin parent snapshots forever.
3. **Parameterized cache-only object storage:** Object-store ILM init jobs must parameterize endpoints so cache-only S3 tiers never accidentally strip snapshot protection from durable Forgejo LFS/attachment buckets.
4. **Memory-cap alignment for RAM scratch:** On non-ZFS nodes, `emptyDir: { medium: Memory }` counts toward pod memory limits (`tmpfs`). Declaring a `14 GiB` `sizeLimit` inside a `5 GiB` pod memory cap risks OOM kills; scratch limits must stay strictly below container memory limits (e.g., `2–3 GiB` or an explicitly raised admission cap on RAM-rich nodes).

## Operational Constraints of OpenEBS ZFS Clones

- Clones are **node-local and pool-local** (they cannot migrate across nodes without copying).
- Clones **pin their origin snapshot** until the clone is destroyed or `zfs promote`d.
- Cross-namespace snapshot restoration requires the Kubernetes `CrossNamespaceVolumeDataSource` feature gate.

## Next Steps

1. Resolve the admission allowlist, seed-refresh + clone-reaper lifecycle, parameterized cache ILM endpoints, and `tmpfs` memory caps.
2. Run a measured A/B CI job benchmark comparing cold object-store hydration vs. `containerd` layer unpacking vs. OpenEBS ZFS CoW clone mounts.