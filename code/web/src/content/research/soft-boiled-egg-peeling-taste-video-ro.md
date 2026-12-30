---
title: "Soft-Boiled Egg Peeling & Taste Experiment: Video Research Object (RQ-0244)"
description: "An exploratory three-egg soft-boil comparison and a benchmark of transcription backends and three automated video-edit passes. The public research object includes Vega-Lite charts and Apache Parquet tables."
abstract: "We recorded an exploratory comparison of peeling ease and yolk quality across three egg brands cooked in the same segmented pot. On the 38.8-minute recording, gateway and local Whisper ran at real-time factors of 0.025 and 0.435. The internal 3-minute edit score rose from 0.585 to 0.940. The public RO-Crate contains the aggregate results and charts."
rq_id: "RQ-0244"
status: "working-paper"
publish_date: 2026-12-29
published: true
tags:
  - research-objects
  - video-research
  - cooking-experiments
  - ro-crate
ro_bundle: "img-9283-video-research"
data_boundary: "sanitized-external-ok"
history_mode: "frontmatter-only"
authors:
  - name: "Nicholas Romero"
    role: "Lead Researcher"
ai_assistance:
  - agent: "Foundry Video-RSI Pipeline"
    model: "qwen3-14b + Whisper"
    role: "Transcription benchmark, claim extraction, deterministic keyframe anchoring, and 3-pass EDL synthesis"
---

## Experiment Setup

Three egg brands (including Happy Eggs and Texas-sourced Kinz variants differing in soy, corn, animal-byproduct, and antibiotic claims) were soft-boiled simultaneously in a single pot partitioned into three cups to hold thermal mass constant, then mapped to labeled cooling bowls and evaluated for shell-release ease and yolk quality.

## Interactive Research Object Bundle

The [public RO-Crate](/research/bundles/img-9283-video-research/) includes the three edit passes and the transcription benchmark as JSON and Parquet, two interactive Vega-Lite charts, RO-Crate metadata, and SHA-256 checksums. The recordings, edited cuts, keyframes, and transcripts remain in the local source crate.

### Query the published edit scores

```bash
duckdb -c "SELECT pass, target, duration_seconds, composite_score FROM 'https://ncrmro.com/research/bundles/img-9283-video-research/data/rsi_passes.parquet' ORDER BY pass, target;"
```

## Key Quantitative Takeaways

| Pipeline Metric | Pass 1 | Pass 3 | Delta |
| --- | ---: | ---: | ---: |
| 3-minute cut composite score | 0.585 | 0.940 | +0.355 |
| 6-minute cut composite score | 0.522 | 0.940 | +0.419 |
| 3-minute cut duration | 120.0 s | 176.8 s | In target window (165–195 s) |
| 6-minute cut duration | 120.0 s | 303.5 s | In target window (300–480 s) |

The diarization backend returned no segments across eight attempted chunks. The edit scores describe the internal pipeline criteria. One cooking run cannot establish a brand or ingredient effect.
