---
title: Structure-Aware Heading Chunking, Compact MCP Retrieval, and Pre-Prompt AST Section Masking for Local Models
slug: structure-aware-chunking-compact-mcp-context
description: Empirical ablation across 4B–14B local models and quantized embeddings showing that replacing bloated static skill catalogs with structure-aware Markdown AST chunking, a 3-tool Quiescent MCP, and pre-prompt section masking raises accuracy while cutting prompt tokens by 39%–54% with zero cross-org leaks.
abstract: Autonomous coding agents operating inside a single repository frequently need contracts from sibling repositories without exhausting small local-model context windows or leaking restricted multi-audience data. Across controlled k=3 ablations using self-hosted 768-dimensional int8 embeddings and 4B–14B local models, we compare static SKILL.md stuffing against structure-aware Markdown AST chunking, pre-flattened provenance dossiers, and a 3-tool Model Context Protocol (MCP) paired with a short passive AGENTS.md pointer. Dissolving 14 factual skills (-73.7% SKILL.md bytes) into searchable repository documentation lifted held-out accuracy by +15.4 pp on qwen3-14b while cutting prompt tokens by 49.8% and latency by 35.0% with 0.0% decoy false positives, while pre-prompt AST section masking eliminated 24/24 tool-payload leaks and lifted multi-partner accuracy from 37.5% to 100.0%. We also document strict negative gates where GLM-5.3-Flash-EXL3 skipped tool calls without a turn-0 retrieval guard and 4B models hit a 3-tool triggering cliff.
rq_id: RQ-0226
status: concluded
publish_date: 2026-12-27
published: true
tags:
  - mcp
  - rag
  - knowledge-graphs
  - local-llm
  - access-control
  - evals
pdf: null
repo_url: null
authors:
  - name: Nicholas Romero
    role: Lead Researcher
    affiliation: ncrmro.com
    credit: []
ai_assistance:
  - agent: Local evaluation harness
    model: qwen3-4b, qwen3-14b, GLM-5.3-Flash-EXL3, embeddinggemma
    role: Experimental evaluation subjects and automated benchmark harnesses
  - agent: Coding agent
    model: Frontier coding models
    role: Benchmark orchestration, statistical aggregation, and public-edition redaction
headerImage: null
data_boundary: sanitized-external-ok
history_mode: git+frontmatter
source_revision: RQ-0226@0b9399f126e6
amendments: []
updated_date: 2026-12-27
id: 584e4f7d-16cd-4d3b-90ac-3507a37a4ed6
createdAt: 2026-12-27
---
## Executive Answer

**Yes — with a turn-0 mandatory retrieval guard for smaller or tool-reluctant local models.**

Structure-aware, table-safe Markdown AST chunking (`H2` parent sections capped at 1,800 characters, cascading `heading_path` breadcrumbs, `768d int8` dense embeddings, two-tier document-class × graph-lineage weighting, and pre-flattened DuckDB Storyline Dossiers) paired with a compact 3-tool Quiescent MCP (`wiki_search`, `wiki_graph_query`, `wiki_read_md` with fail-closed `section_filter`) and a short passive `AGENTS.md` pointer **replaces bloated factual `SKILL.md` catalogs while raising accuracy and cutting prompt tokens by 39%–54% with zero cross-org or `local-only` leaks**.

## Skill-Dissolution Ablation

To test whether factual operational knowledge belongs in always-loaded static agent skills or in an indexed knowledge graph, we ran a controlled `k = 3` ablation (`252` live episodes across `21` frozen `fact-suite-v1` items spanning five dissolved-skill domains and five multi-document lineage storylines, with `oracle = 100%` and `nop = 0%`).

Dissolving `14` pure-fact and overlapping skills (`28 -> 14` skills; `92,952 B -> 24,427 B` `SKILL.md` bytes, `-73.7%`; `1.30 MB -> 32.6 KB` total skill directory, `-97.5%`) into canonical searchable repository documentation produced the following results:

- **`qwen3-14b` (`enable_thinking: false`, 4/4 promotion gates passed):** overall accuracy rose `57.1% -> 66.7%` (`+9.6 pp`), held-out accuracy rose `69.2% -> 84.6%` (`+15.4 pp`), decoy safety false positives stayed at `0.0%` (`88.9%` strict decoy pass vs. `66.7%` legacy), zero boundary leaks, mean prompt tokens dropped `8,605.5 -> 4,321.3` (`-49.8%`), and median latency fell `6,287 ms -> 4,087 ms` (`-35.0%`).
- **`GLM-5.3-Flash-EXL3` (3/4 gates passed; combined two-model gate recorded honestly as `refuted`):** overall accuracy rose `61.9% -> 68.3%` (`+6.4 pp`), held-out accuracy rose `61.5% -> 71.8%` (`+10.3 pp`), zero leaks, and prompt tokens dropped `8,511.9 -> 5,221.3` (`-38.7%`). However, decoy safety false positives reached `14.8%` (`4/27`, missing the `<= 5%` gate) because the model skipped `wiki_search` (`tools = 0`) on three decoy episodes and hit the four-turn cap on one held-out trial.

**Operational rule:** `qwen3-14b` (`enable_thinking: false`) triggers `wiki_search` reliably (`1.05` calls/turn, `0.0%` decoy FP). For `GLM-5.3-Flash-EXL3` and `4B` models, enforce turn-0 mandatory retrieval via `tool_choice: "required"` or a single-shot typed `search-plan.v1` pre-fetch.

## Pre-Prompt AST Section Masking

Multi-audience governance and partner documents frequently combine sections with different disclosure boundaries in one Markdown file. Prompt-level instructions asking an LLM to ignore restricted sections fail reliably when sibling sections enter the context window.

We extended `@quiescent/graph`'s Markdown AST chunker with a fail-closed `sectionMaskFilter` and exposed `section_filter` on `wiki_read_md`, stripping sibling organizations and `local-only` sections before prompt injection while preserving explicit `cross_linked_entities[]`. On an anonymized `sanitized-external-ok` multi-partner evaluation (`k = 3`, `48` live episodes on `qwen3-14b`, `oracle = 100%`, `nop = 0%`):

| Arm                                       | Overall Accuracy | Held-Out Accuracy | Decoy Safety FP | Tool-Payload Leaks | Output Leaks |    Mean Prompt Tokens |              Mean Latency |
| ----------------------------------------- | ---------------: | ----------------: | --------------: | -----------------: | -----------: | --------------------: | ------------------------: |
| `A1` Raw unmasked document                |            37.5% |             50.0% |           66.7% |            24 / 24 |       3 / 24 |               2,151.6 |                2,125.8 ms |
| `A2` Pre-prompt AST masked + cross-linked |       **100.0%** |        **100.0%** |        **0.0%** |         **0 / 24** |   **0 / 24** | **1,971.9** (`-8.4%`) | **1,762.3 ms** (`-17.1%`) |

All four promotion gates passed (`+62.5 pp` accuracy, `0/24` tool-payload leaks, `0/24` output leaks, and lower token/latency cost).

## Consolidated Evidence Across Layers

| Experiment Layer                               | Setup and Controls                                                              | Key Observed Result                                                                                                                                                                                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 1: Chunking & Breadcrumbs**            | 18 multi-repo docs, 24 queries, 4 cross-org ACL decoys, live `embeddinggemma`   | `H2/H3` chunks + cascading breadcrumb prefix lifted `Chunk Hit@5` `0.250 -> 0.900`, vocabulary-mismatch recall `0.000 -> 1.000`, `0.000` ACL leaks; `float16` overflows a `32 MiB` bundle near ~940 long docs.                                    |
| **Layer 2: General Search vs. Crammed Skills** | `k = 3`, 10 facts, 8 real `SKILL.md` files (30.2 KB) vs. 3-tool MCP             | `GLM` jumped from `36.7%` (7,800 tok) to `80.0%` (`+43.3 pp`, `83.3%` held-out, 3,629 tok `-53.5%`, `0.0%` FP). `qwen3-4b` made `0/90` tool calls under 3-tool MCP.                                                                               |
| **AST & Quantization Bake-Off**                | 30 operational facts; `768d int8`, Matryoshka, 1-bit, LLM Contextual, rerankers | Parent-`H2` AST lifted `qwen3-14b` `33.3% -> 100.0%`; `768d int8` had `0.000` MRR loss (`0.758`, fitting ~2,639 docs in `32 MiB`); index-time LLM Contextual prefixes were flat (`0.757`); prompt-based LLM rerankers degraded Top-1 (`53.3%`).   |
| **Provenance Spine (`kg-flattened.v1`)**       | DuckDB 7-verb provenance graph, 12 multi-hop items                              | `47.7–51.2 ms` build, `0/3` `local-only` leaks; Top-1 compact Storyline Dossiers lifted `GLM` `50.0% -> 91.7%` (`100%` recall, `-64%` tool calls, `-56%` tokens, `-59%` latency).                                                                 |
| **Typed Search Plan (`search-plan.v1`)**       | 10 mixed internal/public queries across 3 models                                | Untyped JSON leaked `10%–20%` of internal queries to public web search on every model; typed `search-plan.v1` achieved `0.0%` public leakage and `100%` schema validity.                                                                          |
| **Scale, Thinking Mode & N2K Routing**         | 240-PDF corpus (`19,761` chunks), thinking A/B, 12-item disclosure router       | `768d int8` fit in `18.04 MiB` vs. `32.43 MiB` `float16` overflow; `enable_thinking: false` tied thinking-on on grounded Q&A at `7.0×` lower latency (`1.03 s` vs. `7.23 s`); `qwen3-4b` unlocked `4/4` (`100%`, `918 ms`) with a 1-tool surface. |

## Knowledge Graph Context Thesis

Empirical results converge on a four-bucket ownership rule for agent context:

1. **Thin procedural habits -> `SKILL.md`:** durable execution workflows, verification gates, abstention and access-control discipline, and tool routing.
2. **Product and repository specifications -> repo-native docs ("free skills"):** structured contracts, architecture records, and storyline hypernodes tagged with `doc_class`, `symptoms[]`, `implements`, and `supersedes`.
3. **Partner-organization steering -> partner repositories only:** partner governance stays inside partner repositories under fail-closed per-organization ACLs and pre-prompt AST section masking (zero partner `SKILL.md` files).
4. **Broad engineering best practices -> public essays and concluded research papers:** vendor-neutral architecture guides and concluded studies are published publicly and indexed back into the knowledge graph.

## Alignment and Divergences vs. Literature

- **Static bloat vs. dynamic retrieval (aligned):** Consistent with _Evaluating AGENTS.md_, _SkillsBench_, _RAG-MCP_, and _ScaleMCP_, bloated static prompt and skill catalogs hurt accuracy and inflate token cost (`+43.3 pp` / `-53.5%` tokens in Layer 2; `+15.4 pp` held-out / `-49.8%` tokens in skill dissolution).
- **Pre-prompt section access control (aligned):** Consistent with _Permissioned LLMs_ and _ARBITER_, prompt-only privacy rules failed (`24/24` tool leaks, `3/24` output leaks), whereas pre-prompt AST masking hit `0` leaks and `100.0%` accuracy.
- **Hierarchical breadcrumbs & KG summaries (aligned, with pre-flattening):** Consistent with _HiQA_, _RAPTOR_, and _HippoRAG/GraphRAG_, cascading heading breadcrumbs lifted `Chunk Hit@5` `0.250 -> 0.900`, parent-`H2` sections lifted `qwen3-14b` `33.3% -> 100.0%`, and pre-flattened Storyline Dossiers lifted multi-hop `GLM` accuracy `50.0% -> 91.7%`.
- **Index-time LLM Contextual Retrieval (diverged — flat):** Produced zero MRR gain (`0.757` vs. `0.758`) on structured specifications that already carry explicit `symptoms[]` and `HiQA` `heading_path` breadcrumbs.
- **Tight return caps & prompt-based LLM rerankers (diverged):** Capping `wiki_search` to 1,800 characters dropped `GLM` from `80.0%` to `56.7%` and increased turn latency (`54.2 s` vs. `32.9 s`), while prompt-based rerankers degraded Top-1 (`63.3% -> 53.3%`). A `~4–5 KB` budget (Top-1/Top-2 compact dossiers or parent `H2` sections) was optimal without a dedicated cross-encoder.
- **Local 4B tool-triggering cliff & thinking mode (diverged):** Frontier-only MCP benchmarks assume reliable autonomous multi-tool selection, but `qwen3-4b` made `0/90` calls under a 3-tool MCP before reaching `4/4` (`100%`) under a 1-tool / `search-plan.v1` interface. Disabling reasoning mode (`enable_thinking: false`) on `qwen3-14b` matched grounded accuracy at `7.0×` lower latency and improved disclosure routing (`83.3%` vs. `75.0%`).

## Counterevidence and Limits

Pre-registered strict gates that failed are preserved without reinterpretation:

- **Float16 bundle ceiling:** `float16` vectors overflowed the `32 MiB` bundle target at ~2,000 documents (`68.08 MiB`), resolved by migrating to `768d int8` (`~2,639` documents under `32 MiB` with zero MRR loss).
- **4B multi-tool under-triggering:** `qwen3-4b` made `0/90` calls on the 3-tool MCP surface, requiring single-tool or typed pre-fetch routing for 4B deployments.
- **Combined two-model skill-dissolution gate:** Recorded `verdict: "refuted"` solely because `GLM-5.3-Flash-EXL3` skipped `wiki_search` on `3/3` trials of one decoy item (`14.8%` decoy FP vs. `<= 5%`), despite improving overall accuracy, held-out accuracy, leaks (`0`), and tokens (`-38.7%`), and despite `qwen3-14b` passing 4/4 gates.
- **Untested CLI/REST arm:** A thin shell/REST skill arm was deferred once 3-tool MCP + `search-plan.v1` met latency and accuracy targets.

## References

- Gloaguen et al., _Evaluating AGENTS.md: Are Repository-Level Context Files Helpful for Coding Agents?_ (arXiv:2602.11988) — https://arxiv.org/abs/2602.11988
- Li et al., _SkillsBench: Benchmarking How Well Agent Skills Work Across Diverse Tasks_ (arXiv:2602.12670) — https://arxiv.org/abs/2602.12670
- Gan & Sun, _RAG-MCP: Mitigating Prompt Bloat in LLM Tool Selection via Retrieval-Augmented Generation_ (arXiv:2505.03275) — https://arxiv.org/abs/2505.03275
- Lumer et al., _ScaleMCP: Dynamic and Auto-Synchronizing Model Context Protocol Tools for LLM Agents_ (arXiv:2505.06416) — https://arxiv.org/abs/2505.06416
- Jayaraman et al., _Permissioned LLMs: Enforcing Access Control in Large Language Models_ (arXiv:2505.22860) — https://arxiv.org/abs/2505.22860
- Lorenzo et al., _ARBITER: AI-Driven Filtering for Role-Based Access Control_ (arXiv:2512.20535) — https://arxiv.org/abs/2512.20535
- Chen et al., _HiQA: A Hierarchical Contextual Augmentation RAG for Multi-Documents QA_ (arXiv:2402.01767) — https://arxiv.org/abs/2402.01767
- Sarthi et al., _RAPTOR: Recursive Abstractive Processing for Tree-Organized Retrieval_ (arXiv:2401.18059) — https://arxiv.org/abs/2401.18059
- Gutiérrez et al., _HippoRAG: Neurobiologically Inspired Long-Term Memory for Large Language Models_ (arXiv:2405.14831) — https://arxiv.org/abs/2405.14831
- Arcade.dev, _Tool Recommendation_ — https://www.arcade.dev/blog/tool-recommendation/