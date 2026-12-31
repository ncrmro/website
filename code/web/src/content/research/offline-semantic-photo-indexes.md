---
title: "Privacy-Preserving Offline Semantic Photo Indexes and Reversible ATIF-v1.8 + DAG Evaluations"
description: "Standardizing a three-tier offline semantic index across Apple Neural Engine, self-hosted Immich, and desktop GPU models—validated with a runner-agnostic ATIF-v1.8 + eval-dag-v1 contract."
abstract: "Personal photo archives capture lived history that should never be uploaded to third-party cloud vision APIs, yet pure EXIF GPS and timestamps miss what actually happened inside each photograph. We present two coupled architectural standards: (1) a three-tier, purely offline semantic photo index (ncrmro.semantics v1) spanning Apple on-device Vision/ANE, self-hosted Immich CLIP embeddings, and desktop-class GPU VRAM models (qwen3-4b + qwen3-vl-8b), and (2) a runner-agnostic evaluation contract (eval-dag-v1 + strict ATIF-v1.8 with cheaply reversible versioned extra['ncrmro.*'] namespaces) that decouples repeatable benchmarks from Harbor's container CLI while preserving oracle=1/nop=0 discriminability and conclusion.json verdicts. In a k=3 non-Harbor pilot benchmark on real March 2026 travel photos, pairing Apple Vision as a Layer-1 screenshot gate with local VLM extraction achieved a 1.0000 mean reward with 0 screenshot false positives—outperforming Apple Vision alone (0.6198, missing plant species and distant wildlife) and VLM-only (0.9456, 0.3333 mean screenshot FP)—while powering portable MDX publishing across personal trips, EONMUN gallery posts, and Loveland Yoga community outings."
rq_id: "RQ-0130 / RQ-0132"
status: "working-paper"
publish_date: 2026-12-20
updated_date: 2026-12-31
published: true
ro_bundle: "trip-fotos-semantic-index"
data_boundary: "sanitized-external-ok"
tags:
  - local-ai
  - privacy
  - semantic-search
  - evals
  - atif
  - local-first
authors:
  - name: "Nicholas Romero"
    role: "Lead Researcher / Principal Investigator"
    affiliation: "ncrmro.com"
    credit:
      - "Conceptualization"
      - "Methodology"
      - "Software"
      - "Validation"
      - "Writing – Original Draft"
ai_assistance:
  - agent: "Antigravity / T3 Code"
    model: "gemini-4-neon"
    role: "Architecture Specification, Prototype Implementation & Benchmark Execution"
    notes: "Implemented the eval-dag-v1 validator, ran Apple Vision and local workstation VLM benchmarks, and assisted with manuscript drafting under lead researcher supervision."
---

## 1. Motivation & Privacy Boundary

Turning a private local photo folder into meaningful travel notes, artist gallery posts ([EONMUN](https://eonmun.com/)), or yoga studio community outings ([Loveland Yoga](https://lovelandyoga.com/)) requires knowing what is *inside* each photo—without uploading private family or community archives to cloud vision APIs.

Existing on-device classifiers and self-hosted tools each solve only part of the problem:

- **Tier 1 — Apple On-Device (`VNClassifyImageRequest` + `VNDetectFaceRectanglesRequest`, 0 MB):** Instant and private on Apple Silicon, and an accurate screenshot/document gate—but its fixed taxonomy only outputs broad labels (`plant`, `outdoor`, `structure`, `rocks`) and misses plant species, dishes, and nuanced travel scenes.
- **Tier 2 — Self-Hosted Immich (`smart_search` CLIP + `asset_face`):** Instant vector search over stored embeddings with zero photo re-encoding, ideal for full-library recall when a home server is available.
- **Tier 3 — Desktop GPU VRAM Models (`llama-swap` `qwen3-4b` + `qwen3-vl-8b`):** A local LLM generates trip-specific visual search probes from offline GeoNames + cached OpenStreetMap context, and a local VLM (~0.73–0.98 s/photo once warm) identifies exact plant species (`Camellia`), distant wildlife (cattle in pastureland), and concrete scenes—but can occasionally misclassify real photos as screenshots when run without a Layer-1 gate.

---

## 2. Reversible `ATIF-v1.8` + `eval-dag-v1` Standard (`RQ-0130`)

To benchmark native Apple Neural Engine code, local GPUs, and browser apps repeatably without forcing every test through Harbor's container CLI, we standardized a **strict envelope / loose interior** contract:

1. **Strict upstream `ATIF-v1.8` leaf trajectories:** Every LLM/agent node writes a standard `*.atif.json` file passing upstream allowlist validation unchanged.
2. **Cheaply reversible `extra["ncrmro.*"]` namespaces:** All custom metadata lives under versioned namespaces (`extra["ncrmro.dag"]`, `extra["ncrmro.eval"]`, `extra["ncrmro.media"]`, `extra["ncrmro.semantics"]`, each with `v: 1`). Deleting every `extra["ncrmro.*"]` key leaves a 100% valid, human-readable upstream `ATIF-v1.8` file (`stripNcrmroExtra()` lossless strip invariant).
3. **Companion `dag.json` (`eval-dag-v1`):** Captures arbitrary DAG dependencies and typed non-LLM nodes (`vision`, `deterministic`, `grader`, `human_judge`) alongside `conclusion.json` (`oracle=1.0`, `nop=0.0`, `k >= 3`).

---

## 3. Pilot Benchmark Results (`RQ-0132`, `k = 3`)

Evaluated strictly offline/self-hosted (`personal/workstation/qwen3-vl-8b`, `Client-Name: evals`, zero raw images committed—SHA-256 digests only) on real March 2026 travel photos:

| Arm | Trials | Mean Reward | Mean Screenshot FP | Plant Species | Animal TP |
| --- | ---: | ---: | ---: | ---: | ---: |
| `oracle` (discriminability) | 1 | `1.0000` | `0` | `1/1` | `1/1` |
| `nop` (discriminability) | 1 | `0.0000` | `0` | `0/1` | `0/1` |
| `tier1_apple_vision` | 1 | `0.6198` | `0` | `0/1` | `0/1` |
| `tier3_vlm_only` (`qwen3-vl-8b`) | 3 | `0.9456` | `0.3333` | `1/1` (`Camellia`) | `1/1` |
| **`tiered_vision_plus_vlm`** | 3 | **`1.0000`** | **`0`** | **`1/1` (`Camellia`)** | **`1/1`** |

- **Verdict:** **`supported`** — using Apple Vision as the fast Layer-1 screenshot/face gate and local VLM extraction on 6–8 sampled photos per trip eliminated screenshot false positives while preserving full species and scene specificity.

---

## 4. On-Device Selection & Content-Sensitivity Review Gate

A personal photo archive mixes shareable travel photography with private everyday frames—hotel bathroom mirrors, shirtless or partially clothed candid shots, receipts, boarding passes, and IDs. A core requirement of our offline semantic index is **default-safe selection gating**: sensitive frames must be flagged on-device and **never displayed in trip mosaics, reflections, or public exports until explicitly approved in a local review queue**.

| Selection State | Trigger Flags (`sensitivity_flags[]`) | Default UI & Export Behavior |
| --- | --- | --- |
| `allow_auto_mosaic` | `[]` (landscape, architecture, food, nature, street, clothed portraits) | Eligible for trip mosaics, adaptive color sampling, and draft MDX exports. |
| `hold_for_review` | `shirtless_or_intimate`, `bathroom_or_mirror`, `screenshot_or_receipt`, `sensitive_document`, `low_quality_blur` | **Hidden / blurred by default**; never included in mosaics or exports until the user explicitly opens the local Review Queue and approves individual selections. |
| `never_export` | User-marked private (`private_only`) | Permanently excluded from all exports and shared views; stays local on disk. |

- **Why this gate must be 100% offline:** Uploading private bathroom, shirtless, or document photos to a cloud moderation API just to hide them defeats the privacy goal. Running the fast Tier-1 gate (Apple Vision / on-device classifier) plus Tier-3 local VLM (`qwen3-vl-8b`) keeps every flagged image strictly on local hardware, emitting only structured boolean flags and SHA-256 digests into the index.

---

## 5. Published R2-Backed `trip-fotos` Example Corpus (RO-Crate 1.1)

To make `RQ-0132` and `trip-fotos` directly inspectable without exposing private personal archives, the [public R2-backed RO-Crate bundle (`/research/bundles/trip-fotos-semantic-index/`)](/research/bundles/trip-fotos-semantic-index/) publishes four synthetic travel fixtures (`sanitized-external-ok`) embedded with genuine EXIF GPS coordinates and `DateTimeOriginal` headers, alongside their `ncrmro.semantics` (`v: 1`) records, Vega-Lite v6 benchmark chart, Apache Parquet table, and SHA-256 inventory.

Download the four JPEGs below into any local folder and open that folder in [`/lab/trip-fotos/`](/lab/trip-fotos/) to verify offline EXIF trip clustering with zero cloud uploads:

| Example Photo (R2-Backed) | EXIF GPS & Timestamp | Tier 1 Apple Vision | Tiered Vision + Local VLM (`ncrmro.semantics` v1) |
| --- | --- | --- | --- |
| ![Red Camellia japonica in a Kyoto temple courtyard](/research/bundles/trip-fotos-semantic-index/images/01-kyoto-camellia-courtyard.jpg) | `2026-03-18 09:14:22` · `35.0168° N, 135.6713° E` (Kyoto) | `plant`, `flower`, `outdoor` | `plant.species: ["Camellia japonica"]`, `mossy Kyoto temple courtyard`, `stone lantern` |
| ![View from a scenic train window over Hozugawa canyon in Arashiyama](/research/bundles/trip-fotos-semantic-index/images/02-arashiyama-canyon-train.jpg) | `2026-03-18 11:42:05` · `35.0195° N, 135.6620° E` (Arashiyama) | `outdoor`, `structure`, `water` | `vintage scenic railway car window`, `forested canyon cliffs`, `emerald river valley` |
| ![Steaming bowl of shoyu ramen on a hinoki cedar counter in Kyoto](/research/bundles/trip-fotos-semantic-index/images/03-kyoto-shoyu-ramen-counter.jpg) | `2026-03-18 13:18:40` · `35.0142° N, 135.6776° E` (Kyoto) | `food`, `bowl`, `indoor` | `food.items: ["shoyu ramen", "soft-boiled egg", "chashu pork", "scallions"]` |
| ![Distant cattle grazing in a West Texas desert pasture near Marfa](/research/bundles/trip-fotos-semantic-index/images/04-marfa-desert-pasture-cattle.jpg) | `2026-03-24 17:36:10` · `30.3095° N, 104.0206° W` (Marfa, TX) | `outdoor`, `landscape` *(missed wildlife)* | `animal.species: ["cattle"]`, `Davis Mountains mesas at golden hour` |

### Query the published benchmark table

```bash
duckdb -c "SELECT label, trials, mean_reward, mean_screenshot_fp FROM 'https://ncrmro.com/research/bundles/trip-fotos-semantic-index/data/tier_benchmark.parquet' ORDER BY mean_reward DESC;"
```

---

## 6. Live Product Surfaces

- **Published Example Photos & RO-Crate Bundle (R2):** [trip-fotos Semantic Index Examples (`/research/bundles/trip-fotos-semantic-index/`)](/research/bundles/trip-fotos-semantic-index/)
- **Project Overview:** [Chronograph (Working Codename)](/projects/chronograph)
- **Public Offline Web Demo (Zero Login):** [Try `trip-fotos` on any local photo folder (`/lab/trip-fotos/`)](/lab/trip-fotos/)
- **Personal Trip Stories:** [/trips](/trips)
- **Design Partners:** [EONMUN](https://eonmun.com/) (gallery & exhibition posts) · [Loveland Yoga](https://lovelandyoga.com/) (studio outings & community stories)
