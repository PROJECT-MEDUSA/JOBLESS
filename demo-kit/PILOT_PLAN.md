# Pilot plan — 4-week paid pilot at one plant

**Status:** offer template, 19 Dec 2026. No pilot signed, no plant visited, no customer yet. Every number in the app today is a modelled sample value; this plan is how the first real numbers replace them.
**Beachhead:** one Biratnagar plastics / extrusion SME, 20–200 workers, 1–2 lines.
**Objective:** prove that Paper Twin's workbook prediction matches a real plant's measured burn, and that at least one engine-verified intervention reduces it on the floor.

## 1. Four-week timeline

| Week | Focus | What happens | Output |
| --- | --- | --- | --- |
| **1** | Intake & meter/log collection | Floor walk; 16×16 sketch; tariff bill, 15-min or shift-level kWh, downtime log, scrap counts; agree the four cost parameters; written consent. | Intake sheet (`docs/REAL_DATA_INTAKE.md`); coverage check |
| **2** | Baseline + workbook build | Load sketch, log and parameters; build twin + baseline workbook (5 sheets, 956 formulas, 31/31 checks); freeze prediction; pick two interventions. | Baseline workbook + frozen NPR/hr prediction |
| **3** | Two interventions on the floor | Run two engine-verified interventions (e.g. coolant / heat-exchanger clean, load cap, scrap recalibration); log what, when, by whom, per shift. | Intervention log |
| **4** | Verified re-measure & handover | Re-measure the same metrics the same way; compare measured burn reduction vs the prediction; hand over workbook + Read Me + one-page brief. | Verified workbook + final readout |

## 2. Data needed

- **Electricity:** 15-min interval kWh preferred, else shift-level kWh meter readings for the line(s), baseline + post-intervention.
- **Downtime log:** start/stop, duration, cause per line per shift (paper register is fine).
- **Scrap counts:** good vs rejected units per line per shift (or scrap %).
- **Tariff bill:** last full month's NEA bill (kWh, demand kVA, total NPR) for the landed NPR/kWh; the model excludes the NPR 250/kVA/month demand charge — record it separately.
- **Also:** floor sketch, paper slips, the four parameters (downtime NPR/hr, tariff NPR/kWh, units/hr, margin NPR/unit) confirmed by the plant manager, and written data-use consent.

## 3. Success criteria

- **Prediction error ≤ 10% on burn NPR/hr** — baseline workbook prediction vs measured baseline burn on the same line and window (metered energy + scrap loss from counts + downtime cost from the log, using the plant's four parameters).
- **≥ 1 verified intervention** — at least one week-3 intervention shows a measured week-4 burn reduction matching the predicted direction and within the error bound.
- If a criterion is missed, the readout says so; no saving is claimed without the measurement. Secondary: plant staff edit `Data!T7` and read the workbook unaided.

## 4. Free vs paid

| Free (no commitment) | Paid (4-week pilot fee) |
| --- | --- |
| Week-1 intake visit; sketch digitised; one shift log read; sample workbook preview on the plant's own numbers (anonymised if preferred). | Week-2 baseline + workbook; week-3 on-floor support for two interventions; week-4 re-measure, handover, staff walkthrough and readout. |

**Pricing placeholder:** `NPR [amount]` for the 4-week pilot, agreed in writing before week 1; optional monthly subscription `NPR [amount]/month` afterwards only if the criteria are met. Not a quote — benchmark against a draftsperson's floor-plan fee. No revenue claimed today.

## 5. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| **Data quality** — missing readings, estimated bills, scrap gaps | Prefer 15-min kWh; fall back to shift-level readings and count-based scrap; log gaps, report coverage %; below 70% coverage, extend intake or report as inconclusive. |
| **Shift compliance** — fixes not followed on every shift, operators not briefed | One-page intervention card (Nepali + English); brief supervisors; log start time per shift; compare like-for-like shifts; if partial, report per shift and claim no plant-wide saving. |
| **Confounders** — power cuts, order mix, material batch change | Log outages/events; record product mix; compare intervention vs non-intervention shifts; report a range, not one number. |
| **Consent / privacy** | Written permission before any data enters the repo or a demo; default to an anonymous unit; no photos published without permission. Scope capped at 1 plant, 1–2 lines, 2 interventions. |
