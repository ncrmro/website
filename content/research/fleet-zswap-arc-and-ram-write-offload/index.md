---
title: Cutting Fleet NVMe Write Amplification with zswap, ZFS ARC Bounds, Periodic TRIM, and RAM Write-Offload
slug: fleet-zswap-arc-and-ram-write-offload
description: Working paper reporting live NVMe write telemetry across a ZFS and ext4 NixOS fleet, showing how uncapped ZFS ARC co-occurs with heavy encrypted swap writes and why zswap + ARC bounds + zfs-trim outperform a ZFS SLOG for asynchronous churn.
abstract: Consumer NVMe drives in always-on home servers and workstations suffer accelerated flash wear when uncapped ZFS Adaptive Replacement Cache (ARC), encrypted swap churn, missing periodic TRIM, and ephemeral container writes compound on the same boot pool. Live 24-hour and 7-day telemetry across three 54–62 GiB NixOS hosts (one ZFS server, one ZFS workstation, and one LUKS+LVM+ext4 laptop) measured 1.07 TB/day on the primary ZFS server (with 51% pool fragmentation, 29% SMART wear, and ~151 GB/day of encrypted swap writes alongside an uncapped 61 GiB ARC ceiling), ~110 GB/day of swap writes on the workstation, and 1.53 TB/day on the laptop. We show that enabling kernel zswap (zstd, 20% max pool) ahead of encrypted swap preserves laptop hibernation unlike zramSwap, capping ZFS ARC frees RAM headroom without starving hot reads, activating zfs-trim.timer reclaims flash blocks, and targeting ephemeral RAM/endurance tiers—rather than a ZFS SLOG—matches the predominantly asynchronous write profile.
rq_id: RQ-0143
status: working-paper
publish_date: 2027-01-01
published: true
tags:
  - zfs
  - nvme
  - linux
  - nixos
  - performance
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
    role: Telemetry aggregation, kernel parameter audit, and public-edition sanitization
headerImage: null
data_boundary: sanitized-external-ok
history_mode: git+frontmatter
source_revision: RQ-0143@6b721f2915c2
amendments: []
id: 669c8fed-32ab-4b94-86aa-6b794ad41a38
createdAt: 2027-01-01
---
# Cutting Fleet NVMe Write Amplification with zswap, ZFS ARC Bounds, Periodic TRIM, and RAM Write-Offload

> **Status:** Working paper (`RQ-0143`). Baseline 24-hour and 7-day live fleet telemetry and kernel feasibility audit recorded; 7-day post-activation SMART and swap measurements pending fleet rollout.

## Question

How much NVMe write amplification and encrypted swap churn can `zswap`, ZFS ARC bounds, periodic `zpool trim`, and bounded RAM write-offload eliminate across a NixOS fleet without breaking Kubernetes QoS or laptop hibernation?

## Baseline Fleet Telemetry

Live Prometheus/Mimir metrics and kernel audits across three 54–62 GiB RAM NixOS hosts revealed why consumer NVMe drives wear faster than expected under mixed server and workstation workloads:

| Host Role                | Storage Layout                                                                |              24h Host Writes | 7d Avg Writes | Encrypted Swap (`dm-0`)                       | ZFS ARC `c_max` / Size | `zfs-trim.timer` | `zswap`  |
| ------------------------ | ----------------------------------------------------------------------------- | ---------------------------: | ------------: | --------------------------------------------- | ---------------------- | ---------------- | -------- |
| **Primary Server / NAS** | 1× 2 TB NVMe (ZFS `rpool`, 42% cap, 51% frag, 29% wear) + 5× 14 TB HDD RAIDZ2 | `12.39 MB/s` (`1.07 TB/day`) |   `6.85 MB/s` | `3.2 GiB` used, `1.75 MB/s` (`~151 GB/day`)   | `61.15` / `12.32 GiB`  | inactive         | disabled |
| **Workstation**          | 2× 2 TB NVMe (ZFS `rpool`)                                                    |                            — |             — | `20.8 GiB` used, `1.28 MB/s` (`~110 GB/day`)  | Uncapped (~61 GiB)     | inactive         | disabled |
| **Roaming Laptop**       | 1× 2 TB NVMe (LUKS + LVM + ext4, `51.8 GiB` free RAM)                         | `17.76 MB/s` (`1.53 TB/day`) |             — | Encrypted swap partition (hibernation target) | N/A                    | N/A              | disabled |

## Key Findings

1. **`zswap` beats `zramSwap` when hibernation matters:** All running fleet kernels already compile in `zswap` (`compressor=zstd`, `max_pool_percent=20`), currently disabled (`enabled=N`, `shrinker_enabled=N`). Unlike `zramSwap`, `zswap` acts as a compressed RAM write-back cache _in front of_ the existing encrypted swap partition—absorbing swap churn without breaking Linux suspend-to-disk (`resume=/dev/pool/swap`) on laptops.
2. **Uncapped ZFS ARC competes with application memory and triggers swap churn:** Leaving `zfs_arc_max` uncapped (~`61 GiB` on `62 GiB` hosts) co-occurred with `110–151 GB/day` of encrypted swap writes. Bounding ARC explicitly reserves predictable headroom for Kubernetes pods and desktop workloads.
3. **Periodic TRIM and `-nosnap` separation are low-hanging endurance wins:** Enabling `zfs-trim.timer` alongside separating ephemeral writes (`-nosnap` datasets and bounded RAM `emptyDir`) prevents deleted container/cache blocks from pinning flash pages and inflating pool fragmentation (`51%` on the server NVMe).
4. **Why a ZFS SLOG is the wrong hardware target here:** Because dominant NVMe writes in this workload (container layers, caches, swap, logs) are **asynchronous**, adding a high-endurance SSD as a ZFS Separate Intent Log (SLOG)—which accelerates only synchronous `fsync` writes—would miss most of the wear. Any dedicated endurance SSD should instead serve as an explicit ephemeral/cache write tier.

## Scope and Limitations

- Baseline measurements reflect a single pre-activation window on 64 GiB-class hosts; post-activation 7-day SMART `data_units_written` and swap-rate deltas remain pending host rollout and systemd SMART textfile collector deployment.
- Bounded RAM-backed scratch (`tmpfs` / Kubernetes `emptyDir: { medium: Memory }`) must always pair a strict `sizeLimit` with a matching container memory limit to avoid OOM kills.