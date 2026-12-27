---
title: "Data-Grounded Elicitation Studios: Synthesizing Disparate Personal Telemetry into Multi-Lens Interactive Narratives for Human-Voiced Storytelling"
description: "An agent-orchestrated, local-first workbench that transforms personal data-lake streams into interactive narrative studios designed to elicit authentic human narration."
abstract: "Individuals passively accumulate rich, multi-modal records of their lives across siloed personal systems—geotagged photo libraries, wearable biometric streams, financial transaction logs, and unstructured notes. Yet existing personal informatics tools overwhelmingly terminate in static dashboards that fail to capture human meaning, while generative AI storytelling tools produce generic or hallucinated prose when disconnected from lived evidence. We introduce Data-Grounded Elicitation Studios, an agent-orchestrated, local-first architecture that transforms disparate personal data-lake streams into interactive, multi-lens narrative workbenches designed to elicit authentic human narration rather than replace it. Centered on a standardized window-based cross-dataset slice convention, the pipeline uniformly slices local Immich photos, Apple Health telemetry, and PII-safe financial records, syncs editable Immich sub-albums per chapter, and serves a zero-base64 local studio with interactive maps, landmark-pinned biometrics, and per-chapter voice recording. Validated across Mount Kilimanjaro (2022, 719 photos, 11 chapters) and India (2017, 973 photos, 10 chapters), the architecture bridges personal data lakes and human-voiced essays, talks, and storyboards."
rq_id: "RQ-0046"
status: "working-paper"
publish_date: 2026-12-15
published: true
data_boundary: "sanitized-external-ok"
tags:
  - personal-data-lake
  - elicitation-studio
  - storytelling
  - local-first
  - biometrics
  - agent-workflows
pdf: "/research/data-grounded-elicitation-studios.pdf"
repo_url: "https://git.ncrmro.com/experiments/2026-12-15-data-grounded-elicitation-studio"
authors:
  - name: "Nicholas Romero"
    role: "Lead Researcher / Principal Investigator"
    affiliation: "ncrmro.com"
    credit:
      - "Conceptualization"
      - "Methodology"
      - "Data Curation"
      - "Supervision"
      - "Validation"
      - "Writing – Review & Editing"
ai_assistance:
  - agent: "Antigravity / T3 Code"
    model: "gemini-4-neon"
    role: "Data Pipeline Engineering, Visualization & Prototyping, Drafting & Formatting Assistance"
    notes: "Assisted with data-lake slicing scripts, local zero-base64 studio prototyping, interactive map and biometric chart engineering, and manuscript drafting under the direction and review of the lead researcher."
---

## 1. Introduction & Motivation

Modern personal computing produces an unprecedented longitudinal archive of lived experience: smartphones record sub-second GPS coordinates and camera EXIF metadata; wearables log continuous heart rate, resting heart rate, blood oxygen saturation (SpO₂), and exertion alerts; credit card statements capture timestamped merchant locations even when a camera never leaves a pocket.

Despite this richness, two persistent gaps prevent personal telemetry from becoming compelling public or personal storytelling:

1. **The Dashboard Dead-End (Personal Informatics):** Quantified-self tools and personal BI dashboards visualize isolated time series (steps per day, spending by category, photo map pins) without narrative structure. A chart showing a resting heart rate spike on June 21 means little without knowing *why*—that the wearer had just climbed past Barafu to Kosovo High Camp at `4,870 m` ahead of a 4:00 AM summit push.
2. **The Grounding & Voice Gap (Generative AI Writing):** Prompting an LLM to write a travel essay, technical post, or video storyboard from thin notes yields generic, cliché-ridden prose ("an unforgettable journey of resilience"). Even when given raw data tables, autonomous models lack the author's lived memory of *what actually felt hard, funny, or surprising*—and uploading raw Apple Health XML or financial statements to hosted clouds violates personal privacy boundaries.

**Core Thesis:** The right role for an LLM agent in personal and analytical storytelling is not *autonomous author*, but **local-first data journalist and documentary producer**. The agent's job is to fuse disparate local streams, surface hidden turning points and missing transit legs, organize media into human-editable sub-albums, and assemble an interactive **Data-Grounded Elicitation Studio** where the human inspects their own evidence and records focused, chapter-by-chapter voice narration. Those grounded audio takes and starred media picks then feed downstream editorial and evaluation pipelines (`ncrmro/research#34`, `#39`) to produce high-taste web posts, Slidev decks, and YouTube storyboards.

---

## 2. System Architecture & the `window`-Based Data-Lake Convention

<figure>
<svg viewBox="0 0 960 290" role="img" aria-labelledby="fig1-studio-title fig1-studio-desc" xmlns="http://www.w3.org/2000/svg" class="w-full rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900">
  <title id="fig1-studio-title">End-to-end Data-Grounded Elicitation Studio Architecture</title>
  <desc id="fig1-studio-desc">Four-stage pipeline from Local Data Lake through Window Slicer and Local Narration Studio to Public Output on ncrmro.com.</desc>
  <defs>
    <marker id="arrow-ds" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
    </marker>
  </defs>

  <!-- Stage 1 -->
  <rect x="12" y="16" width="212" height="258" rx="10" fill="none" stroke="#94a3b8" stroke-width="1.5" />
  <text x="118" y="38" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">1. Local Data Lake (Private)</text>

  <rect x="24" y="52" width="188" height="46" rx="6" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="118" y="72" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1e3a8a">Immich Photos &amp; EXIF</text>
  <text x="118" y="88" text-anchor="middle" font-size="9.5" fill="#334155">GPS, Cameras, Face Tags</text>

  <rect x="24" y="106" width="188" height="46" rx="6" fill="#fef2f2" stroke="#fca5a5" stroke-width="1.2" />
  <text x="118" y="126" text-anchor="middle" font-size="10.5" font-weight="700" fill="#991b1b">Apple Health Telemetry</text>
  <text x="118" y="142" text-anchor="middle" font-size="9.5" fill="#334155">Daily + Raw XML HR &amp; SpO₂</text>

  <rect x="24" y="160" width="188" height="46" rx="6" fill="#fefce8" stroke="#fcd34d" stroke-width="1.2" />
  <text x="118" y="180" text-anchor="middle" font-size="10.5" font-weight="700" fill="#854d0e">Finance Transactions</text>
  <text x="118" y="196" text-anchor="middle" font-size="9.5" fill="#334155">Apple Card / Merchants (PII-safe)</text>

  <rect x="24" y="214" width="188" height="46" rx="6" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2" />
  <text x="118" y="234" text-anchor="middle" font-size="10.5" font-weight="700" fill="#334155">Personal Notes &amp; Drafts</text>
  <text x="118" y="250" text-anchor="middle" font-size="9.5" fill="#475569">Markdown / Pre-Trip Context</text>

  <!-- Arrow 1 -> 2 -->
  <line x1="224" y1="145" x2="254" y2="145" stroke="#64748b" stroke-width="2" marker-end="url(#arrow-ds)" />

  <!-- Stage 2 -->
  <rect x="258" y="16" width="212" height="258" rx="10" fill="none" stroke="#94a3b8" stroke-width="1.5" />
  <text x="364" y="38" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">2. Window Slicer</text>

  <rect x="270" y="62" width="188" height="54" rx="6" fill="#f0fdf4" stroke="#86efac" stroke-width="1.2" />
  <text x="364" y="84" text-anchor="middle" font-size="10.5" font-weight="700" fill="#166534">Canonical Chapter Windows</text>
  <text x="364" y="102" text-anchor="middle" font-size="9.2" fill="#334155">window: &#123; start, end &#125; (ISO-8601)</text>

  <rect x="270" y="128" width="188" height="54" rx="6" fill="#f0fdf4" stroke="#86efac" stroke-width="1.2" />
  <text x="364" y="150" text-anchor="middle" font-size="10.5" font-weight="700" fill="#166534">Domain Grounding</text>
  <text x="364" y="168" text-anchor="middle" font-size="9.2" fill="#334155">Official Gates, Camps, UTC Match</text>

  <rect x="270" y="194" width="188" height="54" rx="6" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="364" y="216" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1e3a8a">Immich Sub-Album Sync</text>
  <text x="364" y="234" text-anchor="middle" font-size="9.2" fill="#334155">1 Editable Sub-Album / Chapter</text>

  <!-- Arrow 2 -> 3 -->
  <line x1="470" y1="145" x2="500" y2="145" stroke="#64748b" stroke-width="2" marker-end="url(#arrow-ds)" />

  <!-- Stage 3 -->
  <rect x="504" y="16" width="212" height="258" rx="10" fill="none" stroke="#94a3b8" stroke-width="1.5" />
  <text x="610" y="38" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">3. Local Narration Studio</text>

  <rect x="516" y="52" width="188" height="46" rx="6" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="610" y="72" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1e3a8a">Satellite &amp; Topo Maps</text>
  <text x="610" y="88" text-anchor="middle" font-size="9.2" fill="#334155">Esri Imagery + OpenTopoMap</text>

  <rect x="516" y="106" width="188" height="46" rx="6" fill="#fef2f2" stroke="#fca5a5" stroke-width="1.2" />
  <text x="610" y="126" text-anchor="middle" font-size="10.5" font-weight="700" fill="#991b1b">Gate-Pinned Biometrics</text>
  <text x="610" y="142" text-anchor="middle" font-size="9.2" fill="#334155">Elevation + Exact HR &amp; SpO₂</text>

  <rect x="516" y="160" width="188" height="46" rx="6" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2" />
  <text x="610" y="180" text-anchor="middle" font-size="10.5" font-weight="700" fill="#334155">Zero-Base64 Proxy &amp; Lenses</text>
  <text x="610" y="196" text-anchor="middle" font-size="9.2" fill="#475569">Datasets › Devices · ★ Picks</text>

  <rect x="516" y="214" width="188" height="46" rx="6" fill="#f5f3ff" stroke="#c4b5fd" stroke-width="1.2" />
  <text x="610" y="234" text-anchor="middle" font-size="10.5" font-weight="700" fill="#5b21b6">Per-Chapter Audio Recorder</text>
  <text x="610" y="250" text-anchor="middle" font-size="9.2" fill="#334155">MediaRecorder → Git LFS</text>

  <!-- Arrow 3 -> 4 -->
  <line x1="716" y1="145" x2="746" y2="145" stroke="#64748b" stroke-width="2" marker-end="url(#arrow-ds)" />

  <!-- Stage 4 -->
  <rect x="750" y="16" width="198" height="258" rx="10" fill="none" stroke="#94a3b8" stroke-width="1.5" />
  <text x="849" y="38" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">4. Public Output</text>

  <rect x="762" y="72" width="174" height="68" rx="6" fill="#f0fdf4" stroke="#86efac" stroke-width="1.2" />
  <text x="849" y="96" text-anchor="middle" font-size="10.5" font-weight="700" fill="#166534">RQ-0039 Editorial Loop</text>
  <text x="849" y="113" text-anchor="middle" font-size="9.2" fill="#334155">Transcripts + Pyramid Brief</text>
  <text x="849" y="128" text-anchor="middle" font-size="9.2" fill="#334155">Human-Gated Redaction</text>

  <rect x="762" y="156" width="174" height="68" rx="6" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="849" y="180" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1e3a8a">ncrmro.com &amp; Media</text>
  <text x="849" y="197" text-anchor="middle" font-size="9.2" fill="#334155">Interactive Post, Slidev Deck</text>
  <text x="849" y="212" text-anchor="middle" font-size="9.2" fill="#334155">&amp; YouTube Storyboard</text>
</svg>
<figcaption><strong>Figure 1.</strong> End-to-end Data-Grounded Elicitation Studio architecture: local private data-lake slicing (Immich, Apple Health, Finance) into an interactive multi-lens studio for human voice narration and PII-free publication.</figcaption>
</figure>

### 2.1 The Canonical Chapter Window Contract

Standardized in [`ncrmro/data-lake/docs/story-slice-convention.md`](https://git.ncrmro.com/ncrmro/data-lake/src/branch/main/docs/story-slice-convention.md), every chapter or sub-trip declares a single canonical ISO-8601 window:

```json
{
  "id": "summit-day",
  "title": "Summit Day — Kosovo High Camp (4,870m) -> Uhuru Peak (5,895m)",
  "window": { "start": "2022-06-22T00:00:00", "end": "2022-06-22T13:59:59" }
}
```

All three primary datasets are sliced **uniformly** by this window (zero manual cherry-picking):
- **Second-level streams** (Immich photos, raw Apple Health XML heart-rate/SpO₂ records) partition strictly by exact timestamp.
- **Day-level streams** (daily Apple Health rollups, date-only credit card statements) attach cleanly by date; when a single calendar day is split into sub-windows (e.g., `summit-day` morning vs. `descent-to-hotel` afternoon), day-level transactions attach once to the first window of that day to prevent double-counting.

### 2.2 Hierarchical Dataset-to-Device Provenance

Every chapter renders a unified **Datasets** provenance bar showing *which datasets contributed* and *which specific hardware/accounts recorded them* (strictly omitting account numbers and raw statement hashes):
- **`Apple Health ›`** wearable devices (`Apple Watch S4`, `Apple Watch S7 · SpO₂`, `iPhone`) + physiological alert counts (`High-HR Alerts`).
- **`Immich Photos ›`** camera models with asset counts (`iPhone 12 mini`, AirDrop teammate cameras).
- **`Finance ›`** human-readable account/issuer name, date, merchant, and formatted amount (`Apple Card · Jun 12 DTW FORBES ($4.99)`).

### 2.3 Immich Sub-Albums as the Editable Source of Truth

Because Immich's *Folders* view mirrors raw filesystem dates (`/ocean/media/photos/library/admin/YYYY/YYYY-MM-DD`), the slicer implements `--sync-immich` to idempotently create or update **one Immich sub-album per chapter** (`<Trip Prefix> — <NN> <Chapter Title> (<Dates>)`) containing 100% of that window's assets, and persists each `immichAlbumId` and `immichAlbumUrl` back into `<trip>-trip.json`. Humans can curate photos natively in the Immich mobile/web app while every studio chapter links directly to its live sub-album.

---

## 3. Engineering Primitives & Failure Modes Solved

Building the prototype against real multi-year personal archives exposed five concrete failure modes that general-purpose scripts routinely miss:

1. **Reverse-Geocoding Border Traps:** Querying Immich with `country: "Tanzania"` returned only 189 photos and **silently dropped 379 northern-slope Kilimanjaro climb photos** because their GPS coordinates reverse-geocoded across the border to *Oloitokitok, Kajiado County, Kenya*, and also dropped the return flight-delay detour (*Addis Ababa, Ethiopia* and *Kelsterbach/Frankfurt, Germany*). **Fix:** Always slice by continuous temporal-spatial windows, never country strings.
2. **Unphotographed Transit Gaps:** Photo GPS alone showed a jump from Houston (`Jun 12 07:42`) straight to Amsterdam Schiphol (`Jun 13 05:54`). Uniformly slicing `finance-transactions.jsonl` across the same window recovered an **unphotographed Detroit Metro Airport (`DTW`) layover** (`$4.99` at `DTW FORBES` on Apple Card), plus a June 28 Frankfurt-detour Wi-Fi purchase (`T-MOBILE HOTSPOT GMBH`).
3. **Zero-Base64 Local Caching Proxy & HEIC Sniffing:** Embedding even 18 base64 photos bloated `index.html` to `2.8 MB`, making 700+ photo exploration impossible, while read-only Immich keys lacked `/thumbnail` (`asset.view`) access and `/original` returned iPhone `.heic` binaries with `Content-Type: application/octet-stream` (causing ImageMagick to fail if saved with a `.jpg` extension). **Fix:** `serve.mjs` keeps `index.html` at `~50 KB` (zero base64), proxies `/api/photo/<id>` on demand, **sniffs binary magic bytes** (`0xff 0xd8` JPEG, `0x89 0x50` PNG, `ftyp` at byte offset 4 for HEIC), converts once to `760×760` JPEG into a gitignored `.cache/` folder (concurrency = 4), and serves with 24-hour browser caching.
4. **Fast Hero-Shot Surfacing Without Heavy VLM/CLIP Latency:** Cold-starting Immich's CLIP smart search timed out; instead, filtering `immich-source.jsonl` by existing local face-recognition tags (`people[].name == "Nicholas"`) surfaced 28 climb hero shots (and 73 India hero shots) in `<1 s`, enabling an instant `Only Nicholas` gate/camp filter on every chapter.
5. **UTC Timestamp Alignment Across Devices:** Apple Health XML logs timestamps in the home timezone (`-0500` CDT), while iPhone EXIF records local mountain time (`+0300` EAT). Converting both streams to UTC epoch milliseconds before matching nearest HR (±45 min) and SpO₂ (±180 min) readings eliminated 8-hour offset errors and aligned biometrics cleanly to every gate and summit photo.

---

## 4. Empirical Validation Across Two Multi-Week Expeditions

### 4.1 Case Study 1 — Mount Kilimanjaro Expedition (June 12–28, 2022)

- **Scale:** 719 uncapped Immich photos across **11 chapters** (`Courage Rising — 00..10`), 1,954 raw Apple Watch HR records, 96 raw SpO₂ records, 8 Apple Card transactions.
- **Narrative Restructuring:** Separating **Intro (Houston → DTW → AMS → JRO → Arusha)**, **Climb Days 1–5**, **Summit Day (`Jun 22 AM`, 32 photos)**, **Getting Off the Mountain → Hotel (`Jun 22 PM–23`, 32 photos)**, **Safari Day (`Jun 24`, 88 photos)**, **Recovery Day (`Jun 25`, 18 photos)**, and **Epilogue Flight Detour (`Jun 26–28`, 56 photos)** turned a flat folder dump into a documentary arc.
- **Gate-Anchored Apple Watch Biometrics (Machame → Kosovo → Uhuru → Mweka):**

| Waypoint | Elevation | Timestamp (Local) | Heart Rate (at point / peak) | Blood O₂ (SpO₂) |
|---|---:|---|---:|---:|
| **Machame Gate** | `1,800 m` | `Jun 17 09:34` | `76 bpm` (peak `86`) | `97%` |
| **Machame Camp** | `2,835 m` | `Jun 17 17:23` | `94 bpm` (peak `122`) | `97%` |
| **Shira Cave Camp** | `3,750 m` | `Jun 18 18:30` | `104 bpm` (peak `140`) | `87%` |
| **Lava Tower** | `4,630 m` | `Jun 19 09:28` | **`142 bpm`** (peak `147`) | `92%` |
| **Barranco Camp** | `3,976 m` | `Jun 19 17:42` | `128 bpm` (peak `141`) | `90%` (min `72%`) |
| **Karanga Camp** | `3,995 m` | `Jun 20 21:03` | `98 bpm` (peak `103`) | `92%` |
| **Barafu Camp** | `4,673 m` | `Jun 21 12:40` | `114 bpm` (peak `145`) | `91%` (min `71%`) |
| **Kosovo High Camp** | `4,870 m` | `Jun 21 13:53` | **`127 bpm`** (peak `145`) | **`78%`** (min `71%`) |
| **Uhuru Peak Summit** | **`5,895 m`** | **`Jun 22 10:44`** | **`117 bpm` (peak `140`)** | **`85%`** |
| **Millennium Camp** | `3,820 m` | `Jun 22 17:44` | `109 bpm` (peak `118`) | `89%` |
| **Mweka Camp** | `3,100 m` | `Jun 23 11:49` | `132 bpm` (peak `132`) | — |
| **Mweka Gate** | `1,640 m` | `Jun 23 15:27` | `94 bpm` (peak `105`) | **`98%`** |

- **Device Provenance Discovery:** Cross-referencing `health-daily.jsonl` sources automatically revealed a **dual Apple Watch battery-rotation strategy** (`Apple Watch S4` + `Apple Watch S7` through Day 5 Kosovo Camp, switching to `Apple Watch S7` solo for Summit Day 6 & Day 7) and **25 High-HR alerts** clustered on Day 2 (`11`), Day 3 (`2`), Day 4 (`1`), and Day 5 (`11`).

### 4.2 Case Study 2 — India Expedition (October 30 – November 30, 2017)

- **Purpose:** Validate that the standardized `window` slicer generalizes beyond alpine expeditions to a multi-city overland trip with zero Kilimanjaro-specific code.
- **Scale:** **973 photos** sliced cleanly into **10 Immich sub-albums** (`India 2017 — 00..09`: Houston/Paris/Rome outbound `20`, PyCon India & New Delhi `167`, Bikaner `123`, Jaisalmer & Thar Desert `212`, Jodhpur `180`, Udaipur `52`, Pushkar & Ajmer `19`, Jaipur `59`, Agra & Delhi `35`, Kashmiri Weddings in Srinagar `106`), untangling a legacy mixed album (`PyCon India, Rahjastain, Kashmiri Wedings`) that previously contained stray June 2022 Tanzania assets.
- **Result:** Added to the live studio as a second full interactive tab (`India 2017 Trip`) with its own Leaflet satellite route map, chapter cards, `Only Nicholas` filters (73 face-tagged shots), and live Immich album links.

---

## 5. Privacy, Disclosure & Publishing Pipeline (`ncrmro.com`)

A defining property of Data-Grounded Elicitation Studios is the **strict air-gap between private elicitation and public publication**:

1. **Local-First Elicitation:** All raw data (`raw/health/*.xml`, `finance-transactions.jsonl`, full Immich library) stays on the user's machine; `serve.mjs` binds strictly to `127.0.0.1` and never exposes Immich API keys to browser JavaScript.
2. **PII-Safe Provenance:** Financial evidence surfaces only human-readable issuer/account names (`Apple Card`), dates, merchants, and amounts—never card/account numbers or statement identifiers.
3. **Human-Gated Export to `ncrmro.com`:** Only human-narrated audio takes (transcribed into `brief.yaml` with a Pyramid Principle `audience_contract` per `RQ-0039`), human-starred `★ Pick` photos, and approved aggregate route/biometric series are exported as static web assets into `ncrmro/website/docs/posts/`.

---

## 6. Limitations & Future Work

- **Manual Window Definition:** While daily GPS clustering surfaces candidate boundaries automatically, fine-grained narrative splits (e.g., splitting Summit Morning from Descent Afternoon at `14:00`) still benefit from human confirmation. Future work can propose candidate sub-windows automatically via change-point detection on altitude/velocity/merchant-city transitions.
- **Album Cleanup Permissions:** Scoped API keys with `album.create` can create clean sub-albums non-destructively, while deleting legacy mixed albums remains a manual UI action unless `album.delete` is explicitly granted.
- **Downstream Publishing Components:** The next milestone for `ncrmro/research#46` is porting the interactive Leaflet Satellite/Topo route map + gate-pinned Apple Health elevation/HR chart into reusable static components in `ncrmro/website` and publishing the narrated Kilimanjaro story on `ncrmro.com`.

---

## 7. Conclusion

Personal data lakes already contain the raw evidence for extraordinary technical and personal storytelling—the missing link is a **human-centered elicitation layer**. By standardizing `window`-based cross-dataset slicing (`Immich + Apple Health + Finance`), syncing Immich sub-albums as the editable source of truth, and rendering lightweight, multi-lens satellite + biometric narration studios locally, agents can act as tireless data journalists that surface what humans forgot—while leaving the story, taste, and voice squarely with the human author.
