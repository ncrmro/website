---
title: "Soft-Boiled Egg Peeling & Taste Experiment: Video Research Object (RQ-0244)"
description: "Controlled three-egg soft-boil comparison with multi-STT transcription benchmark, deterministic keyframes, iterative 3-minute and 6-minute video cuts, Vega-Lite charts, and Apache Parquet tables."
abstract: "We evaluate peeling ease and yolk quality across three egg brands cooked under matched thermal mass in a single segmented pot, recorded as a 38.8-minute continuous video. Alongside the kitchen findings, we benchmark speech-to-text backends (0.025 RTF vs 0.435 RTF) and three iterative automated edit passes that raise composite cut quality from 0.585 to 0.940, packaged as a self-contained static Research Object (RO-Crate) with MP4 cuts, SHA-256 keyframes, Vega-Lite charts, and Apache Parquet tables."
rq_id: "RQ-0244"
status: "working-paper"
publish_date: 2026-12-29
published: false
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

Every artifact from this experiment—including the 3-minute and 6-minute edited MP4 cuts, 12 SHA-256-pinned PNG keyframes, Vega-Lite progression and STT benchmark charts, Apache Parquet tables (`claims.parquet`, `rsi_passes.parquet`, `stt_benchmark.parquet`, `transcript.parquet`), and the sanitized `ro-crate-metadata.json`—is served directly from the static bundle proxied at [`/research/bundles/img-9283-video-research/`](/research/bundles/img-9283-video-research/).

### Query the Published Parquet Tables Directly

```bash
duckdb -c "SELECT claim_id, timestamp, claim FROM 'https://ncrmro.com/research/bundles/img-9283-video-research/data/claims.parquet';"
```

## Key Quantitative Takeaways

| Pipeline Metric | Pass 1 | Pass 3 | Delta |
| --- | ---: | ---: | ---: |
| 3-minute cut composite score | 0.585 | 0.940 | +0.355 |
| 6-minute cut composite score | 0.522 | 0.940 | +0.419 |
| 3-minute cut duration | 120.0 s | 176.8 s | In target window (165–195 s) |
| 6-minute cut duration | 120.0 s | 303.5 s | In target window (300–480 s) |
