# Sources & assumptions

Every number the cost model multiplies is listed here with its value, unit, source, and how to change it. Nothing in the model is hidden: if a judge asks "where does this figure come from?", this is the answer sheet.

Machine-readable copy (also embedded into the exported workbook's Read Me): `public/samples/factory/sources.json` and `src/sources.ts`.

---

## 1. Assumption register

| Assumption | Default value | Unit | Source | How to change |
| --- | --- | --- | --- | --- |
| Downtime cost | **2,100** (Biratnagar Works) · 2,500 (PET) · 4,200 (Cold Chain) · 900 (Civic Campus) | NPR / hr | Works: **illustrative sample value** (`field-sample` in `sources.json`), a typical small-extrusion lost-contribution figure — modelled, not measured. PET / Cold / Campus: sample-preset defaults, **not measured**. | Shift & What-If → **Cost model parameters** → *Downtime NPR/hr* (`#p-downtime`), or `Data!T6`. |
| Electricity tariff | **8.55** (Biratnagar Works) · 12.5 (PET / Cold / Campus sample default) | NPR / kWh | Works: NEA 11 kV industrial normal-hour ToD rate, wet season — see §2. PET / Cold / Campus 12.5 is an **unverified sample default**, not the cited NEA rate. | Shift & What-If → *Tariff NPR/kWh* (`#p-tariff`), or `Data!T7`. |
| Units per hour | **420** (Works) · 600 (PET) · 400 (Cold Chain) · 0 (Campus) | units / hr | Works: **illustrative sample value**, typical for a small plastics-extrusion line (`field-sample`) — modelled, not measured. PET / Cold / Campus: sample defaults. | Shift & What-If → *Units / hr* (`#p-units`), or `Data!T8`. |
| Margin per unit | **16** (Works) · 18 (PET) · 26 (Cold Chain) · 0 (Campus) | NPR / unit | Works: **illustrative sample value**, contribution margin (not sale price) (`field-sample`) — modelled, not measured. PET / Cold / Campus: sample defaults. | Shift & What-If → *Margin NPR/unit* (`#p-margin`), or `Data!T9`. |
| Operating hours per year | **2,496** = 48 h/wk × 52 wks | h / yr | `annualisation` in `sources.json`: single 8-hour shift, 6 days a week, no holiday allowance. Used by `savedWeek = savedHr × 48` and `savedYear = savedHr × 2,496` (`src/ui/shift-lab.ts`, `src/sources.ts`). | Code constant `ANNUAL_HOURS` in `src/sources.ts` (and `2496` in `src/ui/shift-lab.ts`). |
| Risk weights | 0.40 load · 0.30 scrap · 0.30 thermal | share of risk index | Transparent heuristic, **not** an empirical or learned model. Chosen so a hot, overloaded, high-scrap machine ranks worst. | Code: `riskOf()` in `src/types.ts` and the Risk column formula in the golden template (`Data!I6:I45`). Not a UI parameter. |
| Stress temperature slope | 0.55 | °C per stress point above 100 | Preview-only stress model. | `riskOf()` in `src/types.ts`; the exported workbook always records stress = 100. |
| Baseline stress index | 100 | index | The workbook always records the baseline. The stress slider re-derives the twin for what-if only. | `Data!T10` (kept at 100 on export). |
| Playbook actions | deterministic lookup by `topMetric()` (offline / temp / load / scrap / power) | text + expected effect | In-repo engineering heuristics (`src/types.ts` `playbookFor()`; effect from `previewPlaybook()` in `src/ui/shift-lab.ts`: load capped at 68 %, temp 58–62 °C, scrap 1.0–1.4 %, kW × 0.85 above 20 kW). Generic practice, not a cited external source, not LLM output. | Code: `PLAYBOOKS` in `src/types.ts`, `previewPlaybook()` / `applyPlaybook()`. |

**What is not an assumption:** machine load, temperature, scrap %, power kW and running status come from the sketch + shift log (presets ship with fixed sample values; the messy CSV / paste / `.xlsx` import overwrites them from the log).

---

## 2. Tariff citation (NEA)

From `public/samples/factory/sources.json` (accessed **2026-12-17**):

- **Order:** NEA industrial time-of-day tariff — ERC consumer tariff order 2078. Set by the Electricity Regulatory Commission (Nepal) at its 140th meeting on 2078/07/08 BS (25 Oct 2021), effective for consumption from 1 Mangsir 2078 (17 Nov 2021). The ERC charge-order page listed no later NEA consumer tariff order as of 25 Nov 2026.
- **Primary URL:** `https://erc.gov.np/erc-notice-file/Notices-202602151535381532.pdf`
- **Cross-check:** NEA Annual Report FY 2025/26, Appendix 4 (transcription at `https://transparentgov.ai/wiki/data-erc-retail-tariffs/`) and the NEA FY 2024/25 tariff schedule (`https://nea.org.np/uploads/shares/publication/77022320.pdf`) reproduce the same rates. Official NEA page `https://www.nea.org.np/pages/consumer-tariff-rates` was not directly retrievable from this network on 2026-12-17. The order also carries a **demand charge of NPR 250/kVA/month**, which this model does not include.
- **Schedule used:** industrial **11 kV** time-of-day energy charge, wet season (Baishakh–Mangsir): peak **NPR 10.50/kWh** (17:00–23:00), normal **NPR 8.55/kWh** (05:00–17:00), off-peak **NPR 5.40/kWh** (23:00–05:00); demand charge NPR 250/kVA/month. Dry season (Paush–Chaitra) drops the off-peak band (23:00–05:00 billed at normal).
- **How the model uses it:** the **Biratnagar Works** preset uses the **normal-hour rate NPR 8.55/kWh** as a flat tariff (`worksPreset.tariffBasis` in `sources.json`). This is a flat-rate approximation of a time-of-day schedule — replace it with the plant's own bill average if you have one. The peak (10.50) and off-peak (5.40) bands and the NPR 250/kVA/month demand charge are cited here but are **not** in the model.
- **Sample presets:** PET, Cold Chain and Civic Campus keep **12.5 NPR/kWh**, an unverified sample default. Do not present 12.5 as the NEA rate.
- **Verify before presenting as current:** open the primary URL and confirm no newer NEA tariff order exists; update `public/samples/factory/sources.json`, `src/sources.ts` and `src/presets.ts` in the same change.

---

## 3. Sample-plant disclaimer

- The **`works` preset ("Biratnagar Works")** is an **illustrative sample composite** for a small Biratnagar plastics/extrusion unit (Dec 2026): a 5-machine floor plan and messy shift register built from **published Nepali industrial data** (the NEA / ERC tariff in §2; the §5 outage reporting as problem context only) and **typical plastics-extrusion parameters**. It is **not a named company, not a real customer, and no plant visit or signed pilot exists**. No figure in it is audited plant data, and every NPR/hr or NPR/yr output is a **modelled estimate, not a measured saving**.
- **Runtime wording to update in code:** `public/samples/factory/sources.json` and `src/sources.ts` still carry the older `fieldSampleNote` text ("figures rounded at the owner's request") and the older `field-sample` parameter note ("owner estimate"). Those are runtime data/code files outside this docs pass; update them in code to match this section. Until then, the app's Read Me appendix shows the older string — do not repeat it on stage.
- The **PET / Cold Chain / Civic Campus** presets are sample data (fictional plants with fixed sample numbers).
- No real factory's name, photo or shift register is included in this repository without permission. When a real plant is added later, record consent and attribution here and in `public/samples/factory/sources.json`, and replace the sample values with the plant's own figures (process: `docs/REAL_DATA_INTAKE.md`, `demo-kit/PILOT_PLAN.md`).

---

## 4. How to replace with your plant's numbers

1. **Draw the floor** on a 16×16 grid (black = walls, red = bottleneck machine, blue = machine). Photograph it, or paint it directly in Twin → Inspect → *Paint 16×16*.
2. **Shift log:** export one shift as CSV/XLSX from your existing register and drop it on Shift & What-If, paste it from Excel, or import `.xlsx`. Headers in Nepali or English are fine; Devanagari digits, `%`, amps and blank cells are normalised, and unmatched rows are reported, not hidden.
3. **Four numbers** on the Shift & What-If screen: downtime NPR/hr, tariff NPR/kWh, units/hr, margin NPR/unit. Update `docs/SOURCES.md` (this file) and `public/samples/factory/sources.json` with where each figure came from and the date.
4. **Export** the workbook. `Data!S6:T10` carries the assumptions; edit the amber cells there and Excel recalculates everything. `Read Me` records the sources and audit trail of the export.
5. **Check the arithmetic** with the in-app **Parity proof** (re-parses the generated `.xlsx` and diffs it against the JS twin) and, if Excel is installed, `npm run verify:xlsx`.

---

## 5. Real-world context (external sources, not model inputs)

These facts explain why the problem matters. They are **not** fed into the cost model and do **not** change any screen number.

- **Power cuts hit the Morang–Sunsari corridor.** *The Kathmandu Post*, 20 May 2025: more than **350 factories** were affected, production in Biratnagar **fell by half**, and a chamber representative said outages raised production costs by **nearly 30%** (industry estimates, not audited). [URL](https://kathmandupost.com/money/2025/05/20/power-cuts-slash-production-by-half-in-morang-sunsari-industrial-corridor)
- **Outages cost more than the lost kWh.** *Evaluating the Cost to Industry of Electricity Outages* (QED Development Discussion Paper 2018–14) studied three Nepali manufacturers and found outage losses of **NPR 60, 172 and 36 per kWh unsupplied** (2016 prices); one hour of outage cost **2.1, 1.94 and 3.39 hours** of production time. [PDF](https://cri-world.com/publications/qed_dp_4523.pdf)
- **Unpaid bills close plants.** *The Kathmandu Post*, 26 March 2018: Biratnagar Jute Mills owed **NPR 7 million** in electricity charges when it restarted (historical case, not a current SME bill). [URL](https://kathmandupost.com/money/2018/03/26/biratnagar-jute-mills-down-shutters-again)

How to use this honestly: cite these as context for the problem, then say plainly that the model's plant numbers are illustrative sample values and its NPR figures are modelled, not measured, until a real plant's log and bill replace them. See `docs/REAL_DATA_INTAKE.md` and `demo-kit/PILOT_PLAN.md`.
