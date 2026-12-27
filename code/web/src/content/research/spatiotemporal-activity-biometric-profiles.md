---
title: "Reconstructing Spatiotemporal Activity & Biometric Profiles from Passive Multi-Modal Personal Data Lakes"
description: "A local-first profiling architecture that deterministically fuses geotagged photo archives, wearable physiological streams, and PII-safe financial ledgers into location-indexed behavioral profiles."
abstract: "Personal devices continuously emit rich, complementary traces of human life—geotagged media (EXIF GPS, camera models, face tags), wearable physiology (minute-by-minute heart rate, resting heart rate, blood oxygen saturation, flights climbed, exertion alerts), and financial ledgers (merchant locations, dates, card issuers, amounts). Yet these signals remain fragmented across incompatible silos. We present a local-first Spatiotemporal Activity & Biometric Profiling architecture built on a personal data lake (ncrmro/data-lake) centered on a canonical ISO-8601 window slicing convention that deterministically fuses photos, wearable telemetry, and financial logs into location-indexed behavioral profiles. Evaluated across two multi-week personal archives totaling 1,692 photos, 1,954 minute-level heart-rate samples, 96 SpO₂ samples, and multi-year financial records (Mount Kilimanjaro 2022 and India 2017), the pipeline recovers 379 cross-border climb records dropped by naive country filtering, reconstructs an unphotographed airport layover from financial records, maps all 13 trail gates and camps with UTC-aligned biometrics, and exposes dual-wearable battery-rotation provenance—without uploading private telemetry to cloud services."
rq_id: "RQ-0046"
status: "working-paper"
publish_date: 2026-12-15
published: true
data_boundary: "sanitized-external-ok"
tags:
  - personal-data-lake
  - spatiotemporal-profiling
  - biometrics
  - local-first
  - immich
  - apple-health
pdf: "/research/spatiotemporal-activity-biometric-profiles.pdf"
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
    notes: "Assisted with cross-dataset window slicing prototypes, UTC biometric alignment scripts, architecture diagrams, and manuscript formatting under the direction and empirical verification of the lead researcher."
---

## 1. Introduction: From Daily Totals to Location-Grounded Profiles

Most consumer analytics platforms summarize human activity along a single axis—**calendar days**. Apple Health reports daily step counts and resting heart rate; banking apps report monthly spend by category; photo apps group images by date or coarse city labels. While convenient for dashboards, calendar-day rollups erase the *situational context* that explains why metrics change:

- A `95 bpm` resting heart rate or `66%` blood oxygen minimum looks alarming in isolation—until anchored to `Kosovo High Camp (4,870 m)` on day five of an alpine ascent.
- A photo timeline jumping from Houston (`Jun 12 07:42`) to Amsterdam (`Jun 13 05:54`) misses an entire intermediate city unless cross-referenced with a `$4.99` airport transaction at Detroit Metro (`DTW`).
- A single calendar day (`Jun 22`) blends two radically different physical activities: a sub-zero pre-dawn summit push to `5,895 m` (`04:00–13:59`) and a knee-pounding `2,000 m` descent to `Millennium Camp` (`14:00+`).

**Goal:** Build a deterministic, local-first profiling pipeline that compiles heterogeneous passive streams into **structured Spatiotemporal Activity Profiles**—quantifying *where* a person was, *what* activity occurred in each segment, *how* their physiology, mobility, and spending behaved at every landmark, and *which* devices and accounts produced the evidence.

---

## 2. Multi-Modal Profiling Architecture

<figure>
<svg viewBox="0 0 900 280" role="img" aria-labelledby="fig1-spatiotemporal-title fig1-spatiotemporal-desc" xmlns="http://www.w3.org/2000/svg" class="w-full rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-900">
  <title id="fig1-spatiotemporal-title">Spatiotemporal Activity and Biometric Profiling Engine</title>
  <desc id="fig1-spatiotemporal-desc">Three-stage architecture fusing passive photo, physiological, and financial streams through a spatiotemporal profile engine into five location-indexed metric families.</desc>
  <defs>
    <marker id="arrow-st" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
    </marker>
  </defs>

  <!-- Stage 1 -->
  <rect x="14" y="16" width="256" height="248" rx="10" fill="none" stroke="#94a3b8" stroke-width="1.5" />
  <text x="142" y="38" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">1. Passive Personal Streams</text>

  <rect x="28" y="54" width="228" height="56" rx="7" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="142" y="76" text-anchor="middle" font-size="11.5" font-weight="700" fill="#1e3a8a">Spatial &amp; Media (Immich EXIF)</text>
  <text x="142" y="95" text-anchor="middle" font-size="10" fill="#334155">GPS, Timestamps, Cameras, Face Tags</text>

  <rect x="28" y="122" width="228" height="56" rx="7" fill="#fef2f2" stroke="#fca5a5" stroke-width="1.2" />
  <text x="142" y="144" text-anchor="middle" font-size="11.5" font-weight="700" fill="#991b1b">Physiology (Apple Health)</text>
  <text x="142" y="163" text-anchor="middle" font-size="10" fill="#334155">Raw XML HR/SpO₂, Daily Rollups, Alerts</text>

  <rect x="28" y="190" width="228" height="56" rx="7" fill="#fefce8" stroke="#fcd34d" stroke-width="1.2" />
  <text x="142" y="212" text-anchor="middle" font-size="11.5" font-weight="700" fill="#854d0e">Financial Ledger (PII-Safe)</text>
  <text x="142" y="231" text-anchor="middle" font-size="10" fill="#334155">Card Issuer, Date, Merchant, Amount</text>

  <!-- Arrow 1 -> 2 -->
  <line x1="270" y1="140" x2="314" y2="140" stroke="#64748b" stroke-width="2" marker-end="url(#arrow-st)" />

  <!-- Stage 2 -->
  <rect x="318" y="16" width="264" height="248" rx="10" fill="none" stroke="#94a3b8" stroke-width="1.5" />
  <text x="450" y="38" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">2. Spatiotemporal Profile Engine</text>

  <rect x="332" y="52" width="236" height="44" rx="7" fill="#f0fdf4" stroke="#86efac" stroke-width="1.2" />
  <text x="450" y="71" text-anchor="middle" font-size="11" font-weight="700" fill="#166534">Canonical Window Slicer</text>
  <text x="450" y="86" text-anchor="middle" font-size="9.5" fill="#334155">Uniform [start, end] · Same-day sub-windows</text>

  <rect x="332" y="104" width="236" height="44" rx="7" fill="#f0fdf4" stroke="#86efac" stroke-width="1.2" />
  <text x="450" y="123" text-anchor="middle" font-size="11" font-weight="700" fill="#166534">Landmark &amp; Elevation Resolver</text>
  <text x="450" y="138" text-anchor="middle" font-size="9.5" fill="#334155">Stationary GPS → Gates, Camps, Peaks, Airports</text>

  <rect x="332" y="156" width="236" height="44" rx="7" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="450" y="175" text-anchor="middle" font-size="11" font-weight="700" fill="#1e3a8a">Cross-Stream UTC Alignment</text>
  <text x="450" y="190" text-anchor="middle" font-size="9.5" fill="#334155">Home-TZ XML + Local EXIF + Finance Gap-Fill</text>

  <rect x="332" y="208" width="236" height="44" rx="7" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2" />
  <text x="450" y="227" text-anchor="middle" font-size="11" font-weight="700" fill="#334155">Provenance &amp; Album Indexing</text>
  <text x="450" y="242" text-anchor="middle" font-size="9.5" fill="#475569">Dual-Watch, Cameras, Card Names, Sub-Albums</text>

  <!-- Arrow 2 -> 3 -->
  <line x1="582" y1="140" x2="626" y2="140" stroke="#64748b" stroke-width="2" marker-end="url(#arrow-st)" />

  <!-- Stage 3 -->
  <rect x="630" y="16" width="256" height="248" rx="10" fill="none" stroke="#94a3b8" stroke-width="1.5" />
  <text x="758" y="38" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">3. Location-Indexed Profile Metrics</text>

  <rect x="644" y="52" width="228" height="34" rx="6" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.2" />
  <text x="758" y="73" text-anchor="middle" font-size="10.2" font-weight="600" fill="#1e3a8a">Spatial &amp; Presence (GPS + Transit Stops)</text>

  <rect x="644" y="94" width="228" height="34" rx="6" fill="#fef2f2" stroke="#fca5a5" stroke-width="1.2" />
  <text x="758" y="115" text-anchor="middle" font-size="10.2" font-weight="600" fill="#991b1b">Physiological Stress (HR, RHR Δ, SpO₂, Alerts)</text>

  <rect x="644" y="136" width="228" height="34" rx="6" fill="#f0fdf4" stroke="#86efac" stroke-width="1.2" />
  <text x="758" y="157" text-anchor="middle" font-size="10.2" font-weight="600" fill="#166534">Mobility &amp; Exertion (Miles, Steps, Flights, Cal)</text>

  <rect x="644" y="178" width="228" height="34" rx="6" fill="#fefce8" stroke="#fcd34d" stroke-width="1.2" />
  <text x="758" y="199" text-anchor="middle" font-size="10.2" font-weight="600" fill="#854d0e">Financial Footprint (Spend &amp; Transit Proof)</text>

  <rect x="644" y="220" width="228" height="34" rx="6" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2" />
  <text x="758" y="241" text-anchor="middle" font-size="10.2" font-weight="600" fill="#334155">Hardware &amp; Social Context (Watches, Cameras)</text>
</svg>
<figcaption><strong>Figure 1.</strong> Spatiotemporal Activity &amp; Biometric Profiling Engine: fusing passive photo, physiological, and financial streams under a canonical time-window contract into five location-indexed metric families.</figcaption>
</figure>

### 2.1 Standardized `window`-Based Cross-Dataset Slicing

Defined in [`ncrmro/data-lake/docs/story-slice-convention.md`](https://git.ncrmro.com/ncrmro/data-lake/src/branch/main/docs/story-slice-convention.md), every profile segment (macro trip, daily leg, or sub-day activity window) is parameterized by a single canonical ISO-8601 window (`window: { start, end }`). All four profiling layers consume the exact same window:

1. **Spatial & Media Layer (`immich-source.jsonl`):** Extracts 100% of timestamped GPS coordinates, camera make/model provenance, and local face-recognition co-presence tags (`people[].name`). Never filters by reverse-geocoded `country` strings alone.
2. **External Landmark & Elevation Grounding:** Matches stationary GPS clusters (start/end of day, velocity drops, photo bursts) against external geographic coordinates (airports, trail gates, camps, peaks, cities) to attach elevation (`m` / `ft`), landmark type (`gate`, `camp`, `summit`, `city`), and exact local arrival timestamps.
3. **Physiological & Exertion Layer (`health-daily.jsonl` + `raw/health/*.xml`):**
   - Computes per-segment daily rollups (mean/max HR, resting HR, mean/min SpO₂, HRV, flights climbed, distance, steps, active energy, `HighHeartRateEvent` counts).
   - Normalizes raw Apple Health XML timestamps (logged in home timezone, e.g., `-0500` CDT) and EXIF photo timestamps (logged in local travel timezone, e.g., `+0300` EAT) to **UTC epoch milliseconds**, matching nearest HR (±45 min window: point, avg, peak) and SpO₂ (±180 min window: point, min) directly to every landmark waypoint.
4. **Financial Presence & Spend Layer (`finance-transactions.jsonl`):** Uniformly slices all transactions falling inside `[startDay, endDay]`, surfacing PII-safe provenance (`issuer` + `account_scope` → `Apple Card`, date, merchant, formatted amount) to quantify spend per segment and **recover unphotographed stops**.

### 2.2 Same-Day Sub-Window Semantics

When an activity profile splits a single calendar day into distinct behavioral phases (e.g., `summit-day` `00:00–13:59` vs. `descent-to-hotel` `14:00–23:59`), second-level streams (GPS photos, raw XML HR/SpO₂) partition strictly by exact timestamp, while day-level streams (date-only credit card transactions) bind once to the primary window of that date to preserve accounting invariants.

---

## 3. Derived Profile Metric Families

For every location or activity segment, the engine emits five orthogonal metric families:

| Metric Family | Core Derived Signals | Primary Source(s) | What It Reveals About the Person |
|---|---|---|---|
| **1. Spatial & Presence** | GPS polyline, stationary clusters, named landmarks/elevations, unphotographed transit stops | Immich EXIF + Finance + External GIS | Exact ground track, altitude profile, and true city-to-city itinerary (including camera-off layovers) |
| **2. Physiological Stress** | Landmark-pinned HR (point/avg/peak), Resting HR delta vs. baseline, SpO₂ (avg/min), HRV, `HighHeartRateEvent` count | Apple Health raw XML + daily rollups | Environmental load (altitude acclimatization, hypoxia, recovery speed upon descent) |
| **3. Mobility & Exertion** | Distance (`mi`), steps, barometric flights climbed, active calories, exercise minutes | Apple Watch + iPhone pedometer/barometer | Physical work intensity per terrain leg (ascent vs. descent vs. recovery days) |
| **4. Financial Footprint** | Transaction count, merchant locations, spend per leg, card/account provenance (no account numbers) | `finance-transactions.jsonl` | Presence verification, transit bottlenecks (airport Wi-Fi, layover purchases), trip cost structure |
| **5. Hardware & Social Provenance** | Active wearable(s) per segment, camera device breakdown, face-tag co-presence counts | Apple Health `source` + Immich EXIF + `people` | Operational behavior (e.g., dual-watch battery rotation), group/AirDrop photo sharing, solo vs. group context |

---

## 4. Empirical Evaluation on Real Personal Archives

### 4.1 Profile A — High-Altitude Alpine Expedition (Mount Kilimanjaro, June 12–28, 2022)

- **Inputs:** 719 uncapped Immich photos, 1,954 raw minute-level Apple Watch HR samples, 96 raw SpO₂ samples, 16 days of Apple Health daily rollups, 8 Apple Card transactions.
- **Cross-Stream Presence Recovery:**
  - Naive `country: "Tanzania"` filtering missed **379 northern-slope climb records** (reverse-geocoded to *Oloitokitok, Kenya*) and the multi-country return detour (*Addis Ababa, Ethiopia* and *Kelsterbach/Frankfurt, Germany*). Continuous window slicing recovered 100% of them.
  - Financial slicing uncovered an **unphotographed Detroit Metro Airport (`DTW`) outbound layover** (`Jun 12 · Apple Card · DTW FORBES · $4.99`) between Houston (`Jun 12 07:42`) and Amsterdam Schiphol (`Jun 13 05:54`), plus two `$20.00` `T-MOBILE HOTSPOT GMBH` Wi-Fi charges during the June 28 Frankfurt delay.

#### Location-Indexed Physiological & Elevation Profile (Machame → Kosovo → Uhuru → Mweka)

| Segment / Waypoint | Elevation | Local Time | HR (Point / Peak) | SpO₂ (Point / Min) | Daily Load / Alerts |
|---|---:|---|---:|---:|---|
| **Arusha Baseline** (`Jun 13`) | `1,400 m` | — | RHR `59 bpm` | `96%` (`92%`) | `2.6 mi · 5,361 steps` |
| **Machame Gate** (`Day 1`) | `1,800 m` | `Jun 17 09:34` | `76` / `86 bpm` | `97%` (`96%`) | `9.3 mi · 21,447 steps · 2,594 Cal` |
| **Machame Camp** (`Day 1`) | `2,835 m` | `Jun 17 17:23` | `94` / `122 bpm` | `97%` (`83%`) | RHR jumped `59 → 93 bpm` |
| **Shira Cave Camp** (`Day 2`) | `3,750 m` | `Jun 18 18:30` | `104` / `140 bpm` | `87%` (`82%`) | `78 flights` · Max `163 bpm` · **11 High-HR alerts** |
| **Lava Tower** (`Day 3`) | `4,630 m` | `Jun 19 09:28` | **`142`** / `147 bpm` | `92%` (`92%`) | `9.7 mi · 19,416 steps` · **2 High-HR alerts** |
| **Barranco Camp** (`Day 3`) | `3,976 m` | `Jun 19 17:42` | `128` / `141 bpm` | `90%` (`72%`) | Daily SpO₂ avg `76%` |
| **Karanga Camp** (`Day 4`) | `3,995 m` | `Jun 20 21:03` | `98` / `103 bpm` | `92%` (`92%`) | Peak RHR **`95 bpm`** (`+36 bpm`) · **1 High-HR alert** |
| **Barafu Camp** (`Day 5`) | `4,673 m` | `Jun 21 12:40` | `114` / `145 bpm` | `91%` (`71%`) | `2,105 Cal` |
| **Kosovo High Camp** (`Day 5`) | `4,870 m` | `Jun 21 13:53` | **`127`** / `145 bpm` | **`78%`** (`71%`) | Daily SpO₂ min **`66%`** · **11 High-HR alerts** |
| **Uhuru Peak Summit** (`Day 6 AM`) | **`5,895 m`** | `Jun 22 10:44` | **`117`** / `140 bpm` | **`85%`** (`85%`) | `7.9 mi · 20,612 steps` |
| **Millennium Camp** (`Day 6 PM`) | `3,820 m` | `Jun 22 17:44` | `109` / `118 bpm` | `89%` (`89%`) | Rapid descent phase |
| **Mweka Camp** (`Day 7`) | `3,100 m` | `Jun 23 11:49` | `132` / `132 bpm` | — | `10.7 mi · 23,587 steps` |
| **Mweka Gate** (`Day 7`) | `1,640 m` | `Jun 23 15:27` | `94` / `105 bpm` | **`98%`** (`98%`) | RHR snapped back to `66 bpm` |
| **Arusha Recovery** (`Jun 25`) | `1,400 m` | — | RHR `63 bpm` | `95%` (`94%`) | Baseline restored |

- **Behavioral & Hardware Profile Findings:** Device-source analysis surfaced an explicit **dual-watch power-management pattern** (`Apple Watch S4` + `Apple Watch S7` rotated through Day 5 Kosovo Camp, transitioning to `Apple Watch S7` solo for Summit Day 6 & Day 7) alongside camera provenance (`Apple iPhone 12 mini` primary plus AirDrop teammate shots from `iPhone 11`, `iPhone 12 Pro`, and `iPhone 11 Pro Max`).

### 4.2 Profile B — Multi-City Overland & Conference Profile (India, Oct 30 – Nov 30, 2017)

- **Inputs:** **973 photos** spanning 31 days across 12 cities (`Houston → Paris CDG → Rome FCO → New Delhi [PyCon India] → Bikaner → Jaisalmer → Jodhpur → Udaipur → Pushkar/Ajmer → Jaipur → Agra → Srinagar [Kashmiri Weddings]`).
- **Validation Result:** Applying the exact same `window`-based slicer cleanly partitioned all 973 assets into 10 distinct location-activity segments (and 10 corresponding Immich sub-albums), surfaced 73 author face-tagged hero shots across all 10 stops, and isolated the 2017 trip from a legacy album that had accidentally merged June 2022 Tanzania records.

---

## 5. Privacy-Preserving Design & Data-Lake Governance

Building detailed behavioral profiles from personal telemetry requires strict local-first boundaries:

1. **Zero Cloud Telemetry Upload:** All raw XML, financial JSONL, and EXIF indexes remain strictly inside the local `ncrmro/data-lake` repository and local `127.0.0.1` services.
2. **PII Redaction by Construction:** Financial provenance emits only card/issuer names (`Apple Card`), dates, merchants, and amounts—never account numbers, card digits, or raw PDF statement hashes.
3. **Separation of Profile Compilation from Media Storage:** Profile manifests store lightweight asset IDs, GPS coordinates, and aggregate metrics (~200 KB JSON) while photos remain in Immich (organized via idempotent sub-albums) and thumbnails cache ephemerally in `.cache/`.

---

## 6. Future Work: Longitudinal Life-Profiling

The same `window`-based profiling primitive scales directly from single expeditions to **multi-year longitudinal life analytics**:

- **Automated Activity Classification:** Combining velocity, elevation delta, HR zones, merchant categories, and photo density to auto-label segments (`alpine-ascent`, `conference`, `air-transit`, `recovery`, `local-routine`).
- **Cross-Trip Comparative Benchmarks:** Comparing resting HR response, sleep/HRV recovery, and daily mobility across different altitudes, climates, and travel itineraries over multi-year personal archives.
- **Change-Point Auto-Segmentation:** Automatically proposing macro trip boundaries and sub-day activity splits whenever GPS velocity, altitude gradient, or merchant city shifts sharply.

---

## 7. Conclusion

By unifying Immich EXIF/face metadata, UTC-aligned Apple Health biometrics, and PII-safe financial transactions under a single canonical `window` slicing contract, a personal data lake can automatically construct **high-resolution spatiotemporal profiles of where a person was, what they were doing, and how their body and hardware responded**. Validated across 1,692 photos and two contrasting multi-week expeditions, this methodology turns fragmented personal logs into structured, verifiable location-indexed metrics—without sacrificing local privacy.
