---
title: "I Designed 24 Ventilation Slots That Went Nowhere: Headless OpenFOAM CFD for 3D-Printed Enclosure Airflow"
description: "A six-minute headless OpenFOAM v2412 + Blender Cycles CFD pipeline caught blocked HDD caddy rails and an 84%-stalled dual-40mm fan operating point before printing a custom 2-bay NAS enclosure—plus an honest postmortem on when buoyant thermal solvers lie."
abstract: "Hobbyist and small-batch hardware enclosures are routinely 3D-printed and tested by trial and error because traditional GUI CFD tools are heavy, brittle, and hard to automate. We evaluate a fully headless, container-native CFD pipeline (OpenFOAM v2412 snappyHexMesh + simpleFoam + PyVista + Blender 5.2.3 Cycles) on a contributed 2-bay 3.5-inch HDD NAS pedestal (ks-modular-nas) driven by two 40x20 mm Noctua NF-A4x20 PWM fans. All findings in this working paper are simulation-only; no physical prototype airflow or differential-pressure measurements have been collected yet. Even on a coarse first-pass mesh, the six-minute run caught two geometric airflow bottlenecks missed in CAD review: solid drive-caddy rails sitting directly behind 24 decorative side louvers, and a 1.8 mm lower plenum gap throttling both 40 mm exhaust fans to ~1.39 m³/h each (~15% of rated 9.4 m³/h free-air flow, operating at 84% of stall pressure). We also report two methodological boundaries: a 120 mm NF-A12x25 fan-into-box boundary-condition sanity check and qualitative 9-blade MRF illustration against Cybenetics ISO 5801 data, and an unconverged buoyantSimpleFoam thermal run (+0.13 °C exhaust rise against ~20 °C first-law expectation) showing why uncoupled fluid-only thermal runs fail energy conservation and require conjugate heat transfer."
rq_id: "RQ-0201"
status: "working-paper"
publish_date: 2026-12-24
published: true
tags:
  - cfd
  - openfoam
  - hardware
  - cad
  - thermal
  - blender
authors:
  - name: "Nicholas Romero"
    role: "Lead Researcher / Principal Investigator"
    affiliation: "ncrmro.com"
    credit:
      - "Conceptualization"
      - "Methodology"
      - "Software"
      - "Investigation"
      - "Writing – Original Draft"
ai_assistance:
  - agent: "Antigravity / T3 Code"
    model: "gemini-4-neon"
    role: "Headless OpenFOAM Pipeline, PyVista/Blender Rendering & Manuscript Drafting"
    notes: "Configured containerized OpenFOAM v2412 snappyHexMesh/simpleFoam/buoyantSimpleFoam cases, generated Blender 5.2.3 Cycles streamline renders and the interactive fan-physics explorer, and incorporated multi-model adversarial review critiques (GPT-6.3 Astra and Claude Fable 5.2) under lead researcher supervision."
---

> **Simulation-only working paper:** Every flow rate and pressure figure below comes from headless OpenFOAM v2412 simulations. **No physical printed-prototype airflow, differential-pressure, or thermocouple measurements have been taken yet.** Before making predictive thermal claims, we will print and instrument both the baseline and modified enclosures.

## 1. The 6-Minute Catch: 24 Side Vents Blocked by Solid Caddy Rails

While designing the 2-bay 3.5-inch HDD pedestal for a custom modular NAS (`ks-modular-nas`), the CAD assembly looked well-ventilated: 24 side ventilation slots flanking the drive bays, a perimeter bottom intake gap, and two rear `40×20 mm` Noctua `NF-A4x20 PWM` exhaust fans.

Running a **6-minute headless OpenFOAM v2412 `simpleFoam` pass** (1.03M `snappyHexMesh` cells, Podman container, zero GUI) exposed two geometric defects that visual CAD review completely missed:

![Headless Blender 5.2.3 Cycles cutaway showing 3D OpenFOAM velocity streamlines through the 2-bay NAS pedestal](/research/openfoam-cfd-enclosure-fans/blender_cycles_streamlines.png)

1. **Blocked side louvers:** The 24 side ventilation slots sit directly in front of the solid outer walls of the internal HDD caddies. Streamlines never enter through the side vents; the slots are effectively cosmetic until matching cutouts are added to the caddy rails.
2. **A 1.8 mm lower plenum choke:** Almost all intake air is forced underneath the drive bays through a `1.8 mm` bottom gap. A back-of-the-envelope Poiseuille channel estimate puts the pressure drop across that gap near `~20 Pa` at laminar Reynolds numbers (`Re ≈ 500`), corroborating the CFD finding without needing a million cells to see why the fans are starved.

---

## 2. Where Did My CFM Go? Dual 40 mm Fans at 84% of Stall

A Noctua `NF-A4x20 PWM` is rated for **9.4 m³/h** (`5.53 CFM`) in free air and **22.17 Pa** (`2.26 mmH₂O`) at static stall. Inside the un-slotted pedestal, the simulated operating point collapses onto the steep left shoulder of the P–Q curve:

![Dual Noctua NF-A4x20 simulated operating point on the P-Q curve](/research/openfoam-cfd-enclosure-fans/fan_pq_operating_point.png)

| Quantity | Datasheet Free-Air Rating | Simulated Pedestal Operating Point | Share of Rating |
|---|---:|---:|---:|
| Volumetric flow per fan | `9.40 m³/h` (`5.53 CFM`) | **`1.39 m³/h`** (`0.82 CFM`) | **14.8%** |
| Combined dual-fan flow | `18.80 m³/h` (`11.06 CFM`) | **`2.78 m³/h`** (`1.64 CFM`) | **14.8%** |
| Static pressure rise | `0.0 Pa` | **`18.7 Pa`** (`84%` of `22.17 Pa` stall) | — |

![OpenFOAM simpleFoam velocity and pressure cross-section slices through the 2-bay NAS pedestal](/research/openfoam-cfd-enclosure-fans/simpleFoam_slices.png)

### Mesh & Modeling Limits (Explicit)
- **Coarse gap resolution:** The first-pass mesh places only `2–3` cells across the `1.8 mm` bottom gap with `addLayers false`, solved with `k-ω SST` wall functions rather than a dedicated laminar pass or mesh-independence study.
- **What survives mesh criticism vs. what does not:** The **geometric blockage** of the 24 side slots by solid caddy rails and the **order-of-magnitude restriction** of the 1.8 mm gap are durable design catches. Exact percentage stagnation numbers and exact pressure drops (`±Pa`) require a refined-gap mesh, a laminar comparison run, and a before/after simulation of slotted rails + taller plenum clearance.

---

## 3. Interactive Reduced-Order Explorer

Explore how restriction impedance and fan count shift the P–Q operating point and first-law bulk air temperature rise (`ΔT = Q / (ρ c_p V̇)`). This standalone, zero-CDN browser tool is a **reduced-order analytical model anchored to the CFD operating points**, not a live browser CFD solver:

<div style="margin: 1.5rem 0; border: 1px solid rgba(128,128,128,0.25); border-radius: 10px; overflow: hidden;">
  <iframe
    src="/research/openfoam-cfd-enclosure-fans/fan-physics-lab.html"
    title="Interactive Fan P-Q & Enclosure Airflow Lab"
    style="width: 100%; height: 680px; border: 0; display: block;"
    loading="lazy"
  ></iframe>
</div>

<p style="font-size: 0.9rem; opacity: 0.8;">
  <a href="/research/openfoam-cfd-enclosure-fans/fan-physics-lab.html" target="_blank" rel="noopener">Open interactive lab in full screen ↗</a>
</p>

---

## 4. Boundary-Condition Sanity Check & Qualitative MRF Illustration (120 mm `NF-A12x25`)

Before trusting the `fanPressure` boundary condition on complex enclosures, we ran two standalone 120 mm `NF-A12x25 PWM` checks against published Noctua endpoints and **Cybenetics ISO 5801** test data (`Report NC12000004`, which measures **9.22 Pa at 49.4 m³/h**):

![Comparison of Noctua datasheet endpoints, Cybenetics ISO 5801 data, fanPressure BC sanity check, and qualitative MRF points](/research/openfoam-cfd-enclosure-fans/fan120_ground_truth_vs_mrf_vs_pq.png)

1. **`fanPressure` BC sanity check (not predictive validation):** Feeding an interpolated P–Q table into `fanPressure` and recovering the same curve within `0.24 Pa` verifies that our OpenFOAM boundary-condition wiring and sign conventions are implemented correctly. It does **not** prove predictive accuracy against real hardware.
2. **Qualitative 9-blade MRF illustration:** We also generated a synthetic 9-blade rotating-frame (`MRFProperties`) mesh to visualize swirl and tip leakage in Blender Cycles. Because the blade twist/chord were hand-picked (constant thickness, not CAD-scanned Noctua Sterrox blades) and the `0.5 mm` tip gap sat under `1.25 mm` cells, this run is strictly a **qualitative illustration** of what rotating-frame models capture vs. axial actuator disks—not a calibrated aerodynamic benchmark.

![Qualitative 9-blade MRF spinning fan streamlines rendered in Blender Cycles](/research/openfoam-cfd-enclosure-fans/fan120_mrf_spinning_streamlines.png)

---

## 5. Second Act: Knowing When a Thermal Simulation Lies

To test whether a single-region fluid solver could estimate drive temperatures, we ran `buoyantSimpleFoam` with `20 W` total heat flux (`10 W` per 3.5-inch HDD, conservative worst-case). The run **failed energy conservation**:

![Unconverged buoyantSimpleFoam thermal slices showing local wall hot spots and unconserved bulk exhaust temperature](/research/openfoam-cfd-enclosure-fans/buoyantSimpleFoam_thermal_slices.png)

- **First-law reality check:** At `2.78 m³/h` (`0.000772 m³/s`, `ρ c_p ≈ 1200 J/(m³·K)`), `20 W` of steady heat **must** raise the bulk exhaust air temperature by **`~21.6 °C`** above ambient.
- **What the solver reported:** Only **`+0.13 °C`** bulk exhaust rise, while local low-velocity boundary cells hit the solver's `154 °C` temperature clamp.
- **Takeaway:** A bulk air energy balance cannot predict HDD casing temperature, and an unconverged fluid-only `buoyantSimpleFoam` run is **not** a thermal verdict. Credible casing temperatures require a multi-region conjugate heat transfer (`chtMultiRegionFoam`) model coupling solid drive/chassis conduction to fluid convection, validated with physical thermocouples on a printed prototype.

---

## 6. Headless Pipeline & Next Steps

Every mesh, solver run, slice, and Cycles render ran headlessly inside Podman containers (`opencfd/openfoam-run:2412` + `PyVista` + `Blender 5.2.3`) with zero GUI interaction.

Before upgrading this working paper to a concluded benchmark:
1. **Simulate the CAD fixes (A/B):** Compare baseline vs. slotted caddy rails vs. increased bottom plenum clearance vs. both, integrating volumetric flow through each intake face separately.
2. **Mesh & regime sensitivity:** Run a refined-gap mesh (`>= 8` cells across the 1.8 mm gap) and a laminar solver comparison (`Re ≈ 500`).
3. **Physical hardware validation:** Print the baseline and slotted pedestals, measure differential pressure and hot-wire/anemometer exhaust flow, and log drive SMART temperatures under sustained I/O.
