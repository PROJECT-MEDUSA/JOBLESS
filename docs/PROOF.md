# PROOF — evidence sheet

**Current post-fix follow-up (19 Dec 2026, incl. P3.7 cinematic 3D build reveal — see §10):** `npx tsc --noEmit` = 0 · `npx tsc --noEmit -p tsconfig.functions.json` = 0 · `npx vitest run` → **461/461 passed in 26 files** · `npm run build` = OK · `node scripts/ai-perf.mjs` = **PASS** (entry `index-*.js` **63.49 kB** gzip / 180 limit, total initial JS+CSS **211.23 kB** gzip / 360 limit). `tests/twin-reveal.test.ts` adds 8 tests of the pure build-reveal timeline math (`buildRevealWeights`, `buildRevealStagger`, `resolveRevealTarget`). `tests/ai-agent.test.ts` is **47/47** (32 direct unit tests + 15 table scenarios), adding the plain-string EN/NE brief guard regression. `TURN2_SYSTEM_PROMPT` now includes the full six-section `{text, evidence_ids}` object-array skeleton; the single corrective turn-2 retry carries exact `turn2.failure`/`guardAgentFinal` reasons, the raw prior reply and shape guidance. The strict fail-closed guard, maximum 3 orchestrator model calls and public contract are unchanged. **Live agent verified 19 Dec 2026:** local Gemini `gemini-3.5-flash-lite`; 2 gateway calls, both HTTP 200; `#det-investigate-meta` = `live AI · 2 model calls · 8337 ms`, `data-fallback="false"`; all six sections are object arrays (claims 3, hypothesis 1, alternatives 1, brief_en 3, brief_ne 3, checks 2), citations use supplied evidence IDs, and model text contains 0 currency tokens. Raw output: `out/live-smoke/agent-full.json`. This is one successful live smoke, not the 15-scenario live eval. Post-fix browser E2E is also verified on the fresh 19 Dec 2026 build: **57/57** general checks (incl. the 3 P3.7 build-reveal checks) and **39/39** Detective checks passed.

**Historical target `7423ffe` evidence (pre-fix; 19 Dec 2026 evening build pass, P1–P4, original code HEAD `1293641`; hosted-proxy tests added in `a1a5863`):** `npx tsc --noEmit` = 0 · `npx tsc --noEmit -p tsconfig.functions.json` = 0 · `npx vitest run` → **433/433 passed in 24 files** · `npm run build` = OK · `node scripts/e2e.mjs` = **54/54** · `node scripts/e2e-detective.mjs` = **39/39** · `node scripts/ai-perf.mjs` = **PASS** (entry `index-*.js` **63.42 kB** gzip / 180 limit, total initial JS+CSS **210.66 kB** gzip / 360 limit; `three`, `twin` and AI discovery are lazy chunks) · `node scripts/check-ai-secrets.mjs` = PASS · Detective `.xlsx` live-formula recalc proof recorded in §9 (Excel 16.0 COM: 77 formula cells, 0 mismatches, edit→recalc verified, 0 error literals). Follow-up 19 Dec 2026: `src/ai/discovery.ts` retries a timed-out local probe once (fixes a cold-boot main-thread race that left the pill "offline" for a healthy local gateway; `ai-discovery` 12 → 15 tests). Live smoke with the local gateway (`AI_PROVIDER=gemini`, `gemini-3.5-flash-lite`, key as process env only, never written): 1 synthetic slip → `shiftloss` 200 in 6,825 ms, 24/24 fields exact; `secondlook` 5,151 ms; browser upload read "Live AI read — 4 machines · 98% overall confidence · 3756 ms"; live `agent` calls returned 200 but the guard rejected both replies (brief items were plain strings) → deterministic brief fallback, recorded in `docs/AI_EVAL.md` §1a. The 18 Dec / earlier-19-Dec numbers below are kept as the historical record.

Last verified **18 Dec 2026, ~14:25 local**; **19 Dec 2026 credibility & narrative pass (docs/demo-kit only, no code changes):** re-ran `npx vitest run` → **177/177 passed in 15 files** (adds `ai-logvision` 14, `ai-triage` 21, `twin-view` 10); rewrote the honesty wording ("Biratnagar Works" is an **illustrative sample composite** built from published Nepali industrial data and typical plastics-extrusion parameters — no customer, no signed pilot, figures modelled not measured); rewrote `demo-kit/one-pager.html`; added `demo-kit/PILOT_PLAN.md`; updated `demo-kit/demo-script.md` for the paper-slip → AI-triage flow. **Not regenerated:** `demo-kit/one-pager.pdf` (still the 18 Dec render — regenerate from the current HTML before printing). The 18 Dec verification results below stand unchanged. — the second wave has landed, the **Excel COM parity gate is closed**, a 4-agent asset pass + a 5-agent 'winnable' pass have landed (judge journey, 3D craft, UI legibility, workbook first impression, pitch assets), and the workbook now carries **3D model stills** on the Dashboard + an optional **Live Excel bridge** (`npm run excel`: open in desktop Excel, verify in place, pull edits back) (hand-drawn marker sketch photos, daylight industrial twin with neon floor rings removed, UI typography/hierarchy polish, redesigned A4 one-pager + isometric cube app icon): all four preset workbooks (PET, Cold Chain, Civic Campus, Biratnagar Works) and the browser-downloaded workbook were opened in desktop Excel 16.0, fully recalculated, and matched the JS twin cell by cell (including the new apply-fix mirror `Data!U:AE`, the Dashboard `O9:Q15` block and the Read Me sources appendix). Also landed: plant alerts + ±30% sensitivity, the in-browser **Recalc proof** (956 formulas re-evaluated from inputs, 0 errors, 7/7 cells agree), a full asset redesign, byte-deterministic workbook builds, and fresh offline workbook backups in `demo-kit/`. tsc clean, 177/177 unit tests (15 files), build OK, E2E 53/53 on the final build, COM parity re-verified on its browser download, Excel bridge self-tests 14/14 + 8/8, 3D-in-workbook probe 12/12.

> Rules of this file: a number only appears here if it came from a command, a test, or a file in `out/`. If a check is blocked, it says so.

---

## 1. Commands and what they prove

| Command | What it proves | Last known result | Re-run after change |
| --- | --- | --- | --- |
| `npx tsc --noEmit` | Strict TypeScript (incl. `noUnusedLocals` / `noUnusedParameters`) compiles clean. | **Clean** (19 Dec 2026 post-fix follow-up). | `[x]` |
| `npx tsc --noEmit -p tsconfig.functions.json` | Type-checks the Cloudflare Pages Function (`functions/api/ai.ts`, `functions/api/ai/health.ts`). | **Clean** (19 Dec 2026 post-fix follow-up). | `[x]` |
| `npm test` | Vitest: risk/burn model, capture pipeline + real-photo robustness (incl. the Judge card), rail clearance, CSV merge (incl. `Load kW` bucket + Works log), paint tools, DDA raycaster, export pre-flight + XML round-trips + **byte-determinism** + **3D image embedding**, workbook parity + tamper detection + apply-fix mirror, printable receipt, plant alerts + sensitivity, **Excel-formula evaluator (Recalc proof)**, XLSX/TSV import, template integrity, **live Excel bridge helpers** (expected cells, diff, pull-merge), **paper-slip reader guards (`ai-logvision`)**, **AI triage + engine verification (`ai-triage`)**, **Twin View projection (`twin-view`)**, **twin build-reveal timeline math (`twin-reveal` 8)**. **Detective second look, agent orchestrator + guards (`ai-agent` 47), return-loop ledger + follow-up (`detective-history` 35, `detective-followup` 28), live-formula detective xlsx (21), AI discovery (15), hosted proxy Function `/api/ai` + `/api/ai/health` (`functions-ai` 33).** | **461/461 passed** in 26 files (`ai-agent` 47, `ai-shiftloss` 37, `detective-history` 35, `functions-ai` 33, `pipeline` 31, `ai` 29, `detective-followup` 28, `detective` 26, `detective-xlsx` 21, `ai-triage` 21, `ai-redteam` 15, `ai-guard` 14, `ai-logvision` 14, `ai-discovery` 16, `textparse` 18, `export` 12, `capture-robust` 10, `twin-view` 10, `excel-bridge` 9, `twin-reveal` 8, `import` 6, `parity` 6, `analysis` 5, `recalc` 4, `brief` 3, `card-numbers` 3) — 19 Dec 2026 post-fix follow-up incl. P3.7 build reveal. | `[x]` |
| `npm run build` | `tsc --noEmit` + Vite production bundle into `dist/`. | **OK** (19 Dec 2026 post-fix follow-up incl. P3.7 build reveal; `three` + `twin` + AI discovery are lazy chunks, entry `index-*.js` 63.49 kB gzip). | `[x]` |
| `npm run e2e` | Playwright (system Chrome, built app on `:4173`): 57 browser checks across twin, shift, workbook, capture, export, story, laptop + mobile viewports, console/page errors. Writes `out/e2e/report.json`, logs, screenshots and the downloaded `.xlsx`. | **57/57 passed** on the fresh post-fix build (`out/e2e/report.json`, 19 Dec 2026), including the Recalc proof check, valid workbook download and the 3 P3.7 build-reveal checks (`#det-show-twin` lands on Twin, plays the reveal and finishes within ~10 s; Replay build restarts the reveal and Esc skips it back to the focused orbit; reduced motion jumps straight to the final focused state). The E2E launcher now uses an explicit `downloadsPath` under `out/e2e`, which resolved Chrome 156's host-specific cancellation without weakening any checks. | `[x]` |
| `npm run verify:xlsx` | Builds one workbook per preset (`scripts/make_samples.ts`, 4 presets incl. Biratnagar Works, same `sourcesFor()` appendix as a real export), then opens each in desktop Excel via COM, forces `CalculateFullRebuild`, and compares every value against `out/expected-*.json` (`scripts/verify_xlsx.ps1`): rows `H/I/L/M/N/O/P`, **apply-fix mirror `AA`/`AE`**, summary `T11:T21`, Dashboard KPIs + **`P10:P15` fix block** + 3 charts, Read Me headlines + **sources appendix / tariff-basis line**, all 324 Map cells, all 100 Path rows, error-literal scan incl. `Data!U:AE` and `Dashboard!O9:Q15`. | **4/4 VERIFY PASSED in Excel 16.0** (`out/com-parity.txt`, 18 Dec ~12:10): PET, Cold Chain, Civic Campus, Biratnagar Works — each 0 mismatches, 0 error literals. | `[x]` |
| `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify_e2e_xlsx.ps1` | Opens the browser-downloaded `out/e2e/paper-twin-*.xlsx` via COM, recalculates, scans for error literals (incl. the new `Data!U:AE` and `Dashboard!O9:Q15` ranges), prints sheets / headline values / fix block for comparison with `out/e2e/export-state.json`. | **PASSED in Excel 16.0** (`out/com-parity-e2e.txt`, `out/e2e/excel-verify.json`, 18 Dec): `Read Me\|Dashboard\|Data\|Map\|Path`, worst `Bottleneck 1` NPR 4,292/hr, total NPR 17,325/hr, 6 active rows, fix block 17,325 → 12,358/hr (saved 4,967/hr = 12,397,632/yr, peak risk 66 → 41.6), no error literals; the ~1.54 MB browser download also carries the three 3D stills — `Dashboard.Shapes.Count = 6` (Chart 1–3 + `3D twin — whole plant`, `3D bottleneck close-up`, `3D machines — every model`). | `[x]` |
| `npm run demo` | One command from clone to running demo (`npm run build && npm run preview`, serves `http://127.0.0.1:4173`). | Script present in `package.json`; build + preview verified separately (`npm run ci` + preview on `:4173`). | `[x]` |
| `npm run ci` | `scripts/ci.mjs`: `tsc --noEmit` + `vitest run` + `npm run build`, with a PASS/FAIL summary. | **PASS 3/3** (18 Dec, final gate). | `[x]` |
| `node scripts/ai-perf.mjs` | AI-layer bundle budget against a completed build. | **PASS** — entry `index-*.js` **63.49 kB** gzip (limit 180), total initial JS+CSS **211.23 kB** gzip (limit 360), no static `src/ai` import in `main.ts` (19 Dec 2026 post-fix follow-up incl. P3.7 build reveal; `three` 136.11 kB + `twin` 68.19 kB are lazy chunks; limits unchanged). Historical: 18 Dec PASS entry 175.33 kB / total 357.34 kB. | `[x]` |
| `node scripts/e2e-detective.mjs` | Playwright browser checks for the Shift Loss Detective flow (sample → review → approve → anomaly/formulas → stops → bill tariff → audit → rolling claim rule → save → next shift recurrence card → export → manual → honest offline upload → Investigate offline → mobile 390). | **39/39 passed** on the fresh 19 Dec 2026 post-fix build. The launcher also closes the completed desktop WebGL context before the fresh cold-boot context to prevent headless render starvation. | `[x]` |
| `node scripts/check-ai-secrets.mjs` | Scans the repo for committed key literals / `.env` files. | **PASS** (19 Dec 2026 evening build pass). | `[x]` |
| `npm run excel` + `node scripts/excel_bridge_selftest.mjs` | Optional local Excel bridge (127.0.0.1:8788 → `scripts/excel_bridge.ps1` COM): health, open visible in Excel, verify, read inputs, close, CORS + input validation. | **14/14 passed** (`out/excel-bridge-selftest.txt`, Excel 16.0). | `[x]` |
| `node scripts/excel_ui_probe.mjs` (preview + bridge) | Browser flow: Check bridge → Open in Excel → Verify in Excel (116/116 cells agree) → edit `Data!T7 = 9.5` in the open workbook → Pull edits → twin re-priced NPR 7,671 → 7,230/hr → Close. | **8/8 passed**, 0 console errors (`out/excel-bridge-selftest-ui.txt`, `out/excel-bridge/ui-*.png`). | `[x]` |
| `node scripts/excel_3d_probe.mjs` (preview) | Browser export embeds the 3D stills on the Dashboard: 3 valid JPEGs, 6 anchors (3 charts + 3 pictures), media rels, jpeg content type, caption row, 956 formulas unchanged. | **12/12 passed** — 1,219.4 KB workbook, hero 560.5 KB / bottleneck 272.0 KB / contact sheet 355.6 KB (`out/twin-in-excel-selftest.txt`). | `[x]` |
| `npm run test:robust` | Targeted robustness/parity/import test files (`tests/capture-robust.test.ts`, `tests/parity.test.ts`, `tests/import.test.ts`). | Covered by `npm test` (22 of the 461 tests pass across these 3 files). | `[x]` |

---

## 2. Exported workbook facts

Measured by unzipping the freshly built `out/paper-twin-*.xlsx` (4 presets) and the browser E2E download `out/e2e/paper-twin-campus-block-captured-live.xlsx`, 18 Dec. The Read Me sheet now carries the sources appendix (text rows, no extra formulas).

| Fact | Value | How it was measured |
| --- | --- | --- |
| File size | **37,619–37,767 B** per preset CLI sample workbook (text-only); browser export **~1.2–1.5 MB** (4–6 machines) with the three 2×-density 3D stills (hero 1920×1080, bottleneck 1280×720, contact sheet 1300×820; JPEG q0.92) | `stat` on `out/paper-twin-*.xlsx` / `out/twin-in-excel/paper-twin-export.xlsx`; `excel_3d_probe.mjs` |
| Package parts | 22 text-only; 26 with the three 3D stills (`xl/media/image1..3.jpeg` + media folder) | `JSZip.loadAsync(...).files` |
| Sheets, fixed order | **Read Me · Dashboard · Data · Map · Path** (5) | `xl/workbook.xml` `<sheet name=…>`; `excel-verify.json` |
| Cell formulas (`<f>` in worksheets) | **956** — Read Me 6, Dashboard 21, Data 729 (incl. apply-fix mirror `U:AE`), Map 0, Path 200 | regex count per `xl/worksheets/sheet*.xml` |
| Chart series references | 14 (3 native charts: 9 + 2 + 3) | `xl/charts/chart1..3.xml` |
| Error literals (`#REF!`, `#NAME?`, `#VALUE!`, `#DIV/0!`) | **0** | `formulaScan()` in `src/export.ts`; E2E `formula-audit` check; COM error-literal scan |
| Validation checks | **31/31** — 12 pre-flight + 19 post-build | `preflightCartridge()` (12 pushes) + `buildXlsx()` post checks (10 + 6 XML parts + 3 charts = 19) in `src/export.ts`; E2E *workbook panel flips to 31/31 exported state* |
| Data rows | 40 (rows 6–45; empty slots written as `Open slot`, active 0, fix burn 0) | `DATA_ROWS = 40` in `src/export.ts`; test asserts 40 `<row>` elements |
| Apply-fix mirror | `Data!U:AE` rows 6–45 (formula copy of the playbook) → Dashboard `O9:Q15` block | template `scripts/generate_template.py`; verified in COM (`AA`/`AE` per row, `P10:P15`) |
| 3D model stills | Dashboard drawing part gains 3 `<pic>` anchors (`B48` hero 960×540, `B77` bottleneck 640×360, `B97` machines 960×~610) + caption `B47`; `Dashboard.Shapes.Count = 6` in Excel (Chart 1–3 + the 3 named pictures) | `excel_3d_probe.mjs`; Excel COM shape inspection |
| Map | 18×18 = 324 numeric cells, border 99, interior 16×16 | `gridToMap18()`; COM script reads all 324 |
| Path | 100 rail rows × (x, y, yaw) + Path_T / heading degrees | `src/export.ts` writes rows 2–101 |
| Recalculation | `xl/calcChain.xml` stripped; `<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>` | post-build checks `calcchain`, `content-types`, `calcpr` |
| Formulas allowed | Excel-2007-safe only; `FORBIDDEN_FORMULA` rejects `_xlfn`, `OFFSET`, `INDIRECT`, `NOW`, `TODAY`, `RAND`, `XLOOKUP`, `LET`, `LAMBDA`, etc. | `src/export.ts`; `tests/export.test.ts` |
| Byte-determinism | Same inputs → **byte-identical** `.xlsx` (zip entry dates pinned to 2026-01-01 UTC; the only varying export field is the measured compile-time note and the local audit trail) | two `make_samples.ts` runs → identical SHA-256; `tests/export.test.ts` *is byte-deterministic* |

**31 checks in detail**

- **Pre-flight (12):** `schema`, `grid-values`, `grid-floor`, `asset-ids`, `grid-asset-match`, `asset-fields`, `asset-text`, `params`, `rail-length` (exactly 100), `rail-bounds` (inside 1.35–16.65), `rail-floor` (on walkable tile), `rail-clearance` (≥ 0.35).
- **Post-build (19):** `zip`, `calcchain`, `content-types`, `calcpr`, `charts` (≥ 3 native charts bound to live cells + Dashboard KPI formulas intact), `formula-audit` (formulas > 0, 0 forbidden, 0 error literals), `roundtrip:playbook` (Data!Q6), `roundtrip:railt` (Data!M6), `roundtrip:path` (Path!A2:C2), `roundtrip:map` (Map!A1 = 99, Map!B2 = grid[0,0]), XML well-formedness on `workbook.xml`, `sheet:Read Me`, `sheet:Dashboard`, `sheet:Data`, `sheet:Map`, `sheet:Path`, `chart:1`, `chart:2`, `chart:3`.

Any failed check throws `ExportValidationError`; the UI lists the failing checks instead of downloading.

**Read Me additions (verified in code and in desktop Excel):** `buildXlsx()` takes `opts.sources` and `opts.audit` and appends them below the template's existing Read Me content via `patchReadmeAppendix()` (`src/export.ts`); `src/main.ts` passes `sourcesFor(cart)` (from `src/sources.ts`) and `auditList()` (from `src/audit.ts`). Sources also live in `public/samples/factory/sources.json` (NEA tariff citation, accessed 2026-12-17; field-sample note; annualisation; playbook note). The COM run asserts the appendix contains `Assumptions & sources` and a tariff-basis line matching the rate actually written to `Data!T7`.

---

## 3. Screenshot inventory (`out/e2e/`)

From the final full E2E run on the current build (18 Dec, `report.json` / `run-latest.log`).

| File | Shows |
| --- | --- |
| `01-boot.png` | Boot: PET preset, diorama, plant burn NPR 7,671/hr, worst offender Blow Moulder 1 |
| `02-diorama.png` | Diorama hero orbit |
| `02b-xray-drawer.png` | Studio inspector drawer + X-Ray probe |
| `03-burn-lens.png` | Burn lens + rail tour |
| `04-shift-lab.png` | Shift & What-If: CSV merge, params, shocks, ROI panel |
| `04b-fix-compare.png` | Fix & Compare before/after |
| `05-workbook-live.png` | Workbook stage: Data grid + 31/31 checks + formula tracer |
| `05b-workbook-dashboard.png` | In-app Dashboard preview |
| `05c-workbook-map.png` | In-app Map preview (324 cells) |
| `05d-workbook-path.png` | In-app Path preview (100 rows) |
| `06-capture.png` | Capture: PET hand-drawn sketch, 4 seeds, 100 % confidence |
| `07-capture-campus.png` | Capture: Campus sketch |
| `08-built-from-sketch.png` | Twin built from the campus sketch (5 machines) |
| `08b-wipe.png` | Paper ↔ twin wipe |
| `09-painted.png` | Painted bottleneck added to the twin |
| `10-inspector.png` | Machine inspector |
| `11-exported.png` | Export complete: 31/31, downloaded file |
| `11b-story-auto.png` | Guided story demo |
| `12-help.png` | Help dialog |
| `13-laptop-twin.png` | 1366×768 laptop: Twin |
| `13b-laptop-workbook.png` | 1366×768 laptop: Workbook |
| `14-mobile-twin.png` | 390×844 mobile: Twin |
| `14b-mobile-capture.png` | 390×844 mobile: Capture |
| `14c-mobile-shift.png` | 390×844 mobile: Shift & What-If |
| `14d-mobile-workbook.png` | 390×844 mobile: Workbook |
| `15-ai-offline.png` | AI panel offline / deterministic mode |
| `15b-ai-shift.png` | Shift stage with AI section |
| `wave-receipt.png`, `wave2-shift.png`, `wave2-recalc.png` | Additional captures: printable receipt, Shift alerts/sensitivity, Recalc proof panel |

**Machine-readable artifacts:** `report.json` (53 results), `run-latest.log`, `export-state.json`, `excel-verify.json`, `paper-twin-campus-block-captured-live.xlsx` (the browser download verified via COM).

**Docs screenshots (`docs/`):** `screenshot.png`, `capture.png`, `exported.png`, `built-from-sketch.png` (copies of the canonical `out/e2e/` shots for the README).

---

## 4. Excel COM parity

**Status: PASSED on all 4 preset workbooks + the browser-downloaded workbook (18 Dec 2026, desktop Excel 16.0).** Raw outputs: `out/com-parity.txt` and `out/com-parity-e2e.txt`.

**What it checks.** `scripts/verify_xlsx.ps1` opens each `out/paper-twin-*.xlsx` in desktop Excel via COM, runs `CalculateFullRebuild`, and compares against `out/expected-*.json` produced by the same JS twin:

- sheet names and order: `Read Me | Dashboard | Data | Map | Path`;
- per row (6–45): Risk (`I`), Burn (`L`), Energy (`N`), Scrap loss (`O`), Risk cost (`P`), Rail T (`M`), Active (`H`) — tolerance 0.11 on risk, exact rupee on burn components;
- **apply-fix mirror**: Fix risk (`AA`) and Fix burn (`AE`) per row against `applyFixToAsset()`; placeholder rows must be 0;
- summary block `Data!T11:T22` (worst offender name/id/burn, total burn, peak risk, active count, playbook), Read Me headline links, **sources appendix + tariff-basis line matching `Data!T7`**;
- Dashboard KPI (`B5` = `Data!T17`, `F5`, `H5`, `J5`, `L5`, `P7`), **`P10:P15` "IF EVERY ROW GETS ITS FIX" block**, 3 chart objects;
- all 324 Map cells, all 100 Path rows, formula error-literal scan (incl. `Data!U:AE` and `Dashboard!O9:Q15`).

`scripts/verify_e2e_xlsx.ps1` does the same for the browser-downloaded workbook in `out/e2e/`, prints the headline values + fix block for comparison with `out/e2e/export-state.json`, and writes `out/e2e/excel-verify.json`.

**Result — `npm run verify:xlsx` (`out/com-parity.txt`):**

```
PASS paper-twin-civic-campus.xlsx | 5 rows | worst 'Lab Server Rack' NPR 1100/hr | total NPR 3851/hr | peak risk 55.6 | 5 active | fix all NPR 3434/hr | saved NPR 417/hr = NPR 1040832/yr | peak risk 55.6 -> 41.2
PASS paper-twin-cold-chain.xlsx | 6 rows | worst 'Blast Freezer 1' NPR 3058/hr | total NPR 13791/hr | peak risk 50.6 | 6 active | fix all NPR 12173/hr | saved NPR 1618/hr = NPR 4038528/yr | peak risk 50.6 -> 42.4
PASS paper-twin-pet-plant.xlsx | 4 rows | worst 'Blow Moulder 1' NPR 3289/hr | total NPR 7671/hr | peak risk 65.3 | 4 active | fix all NPR 5789/hr | saved NPR 1882/hr = NPR 4697472/yr | peak risk 65.3 -> 42.4
PASS paper-twin-works.xlsx | 5 rows | worst 'Injection Moulder' NPR 2261/hr | total NPR 7218/hr | peak risk 61.6 | 5 active | fix all NPR 5638/hr | saved NPR 1580/hr = NPR 3943680/yr | peak risk 61.6 -> 43.2

VERIFY PASSED: 4 workbook(s) opened clean in Excel 16.0 and recalculated to match the JS twin.
```

**Result — browser-downloaded workbook (`scripts/verify_e2e_xlsx.ps1`, `out/com-parity-e2e.txt`):**

```
FILE      : paper-twin-campus-block-captured-live.xlsx (1544843 bytes — incl. 3 embedded 3D stills)
SHEETS    : Read Me|Dashboard|Data|Map|Path
WORST     : Bottleneck 1 (#1) NPR 4292/hr
TOTAL     : NPR 17325/hr | peak risk 66 | active 6
FIX BLOCK : now 17325/hr -> after 12358/hr | saved 4967/hr = 12397632/yr | peak risk 66 -> 41.6
EXCEL     : 16.0 - opened clean, recalculated, no error literals
```

`out/e2e/excel-verify.json` matches `out/e2e/export-state.json` (worst `Bottleneck 1`, burn 4,292, total 17,325, 6 active rows; the browser download is 1,544,843 bytes with the three embedded 3D stills — the text-only CLI samples stay 37,619–37,767 bytes).

**Workbook fingerprints (SHA-256, byte-deterministic rebuilds — `demo-kit/workbooks.sha256`):**

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `paper-twin-pet-plant.xlsx` | 37,619 | `c5d1979dac6b1970229ae96f538d84e7683988ab0fac886ad66463fc7643321e` |
| `paper-twin-cold-chain.xlsx` | 37,767 | `f88c2edcff93f3d90ad54469ff3333f9ca60e65b47d510aadb844c2236c78056` |
| `paper-twin-civic-campus.xlsx` | 37,651 | `67c5aba3276881fa582b024d5c8f9e6f09dd85b23fead81491458ce79d148a23` |
| `paper-twin-works.xlsx` | 37,709 | `7742ddee286ef662c7b826d9c08f4658cdff793f01badef3279f6a004048990f` |

Fresh copies of these four workbooks are in `demo-kit/` as offline backups (produced by the current build, verified in Excel).

**Troubleshooting (non-interactive / service sessions only).** In a non-interactive automation session Excel may refuse to open files: *"Microsoft Excel cannot access the file"*. Excel needs a `Desktop` folder under the service profile; if it is missing, create it once in an elevated PowerShell:

```powershell
New-Item -ItemType Directory -Force -Path "C:\Windows\System32\config\systemprofile\Desktop"
New-Item -ItemType Directory -Force -Path "C:\Windows\SysWOW64\config\systemprofile\Desktop"
```

On a normal interactive desktop session (like the one used for the recorded pass) no fix is needed — just run:

```powershell
npm run verify:xlsx
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify_e2e_xlsx.ps1
```

**Always-on fallback proof (no Excel needed):** the in-app **Parity proof** panel (`#parity-panel`, button `#btn-parity`, `verifyWorkbookParity`) re-parses the generated `.xlsx` in the browser and diffs numeric cells against the JS twin, showing a mismatch count; the **Recalc proof** panel re-evaluates the workbook's own formulas after an edit. Use these on stage if Excel is unavailable.

---

## 5. Determinism & audit notes

- **One source of truth.** `capture.ts` → `types.ts` → `twin.ts` + `export.ts`. The same 16×16 grid, asset list, rail and params feed the 3D twin, the in-app workbook preview and the exported `.xlsx`.
- **Same rounding on both sides.** `riskOf()` rounds risk to 1 decimal; `metricsOf()` rounds energy, scrap loss and risk cost to whole rupees *before* summing to burn, so Excel's `ROUND(...,0)` per component matches the JS twin to the rupee (`tests/pipeline.test.ts` *risk and burn follow the transparent formula*).
- **Byte-identical rebuilds.** ZIP entry dates are pinned to a fixed instant before `generateAsync`, and the sample generator pins the compile-time note to 0 ms — two consecutive builds produce identical SHA-256 hashes (`tests/export.test.ts` *is byte-deterministic*). In the browser the only varying fields are the measured compile time in `Read Me!B4` and the user's local audit trail.
- **No volatile functions.** The workbook never uses `NOW`, `TODAY`, `RAND`, `OFFSET`, `INDIRECT` or `_xlfn` functions — `FORBIDDEN_FORMULA` in `src/export.ts` rejects them and the formula-audit check fails the export.
- **Recalc on open.** `calcChain.xml` is removed and `fullCalcOnLoad="1"` is forced, so Excel recalculates everything instead of trusting stale cached values.
- **Stress preview ≠ workbook.** The stress slider re-derives the twin for what-if only; exported `Data!T10` is always 100 (baseline).
- **Deterministic cost model.** Risk = `ROUND(100 × (0.4·load + 0.3·scrap + 0.3·thermal), 1)`; Burn = `Energy + Scrap loss + Risk cost` = `ROUND(kW × tariff) + ROUND(scrap% × units/hr × margin) + ROUND(risk% × downtime)`. No LLM, no sampling, no network: same inputs → same outputs every run.
- **Audit trail (verified in code and in the exported file).** `src/audit.ts` keeps a local append-only list of actions (capture, cells corrected, params changed, playbook applied, export time), shown in `#audit-panel` and passed to `buildXlsx({ sources, audit })` so it lands in the exported workbook's Read Me appendix. Sources with citations live in `#assumptions`, `src/sources.ts`, `public/samples/factory/sources.json` and `docs/SOURCES.md`.
- **No network at runtime.** No API keys, no analytics, no CDN, no remote fonts; fonts bundled via Fontsource. PWA service worker precaches the app shell for offline use.

---

## 6. 60-second judge walkthrough (checklist)

Run on the demo laptop with Wi-Fi **off** (airplane mode), stopwatch running:

- `[ ]` **0:00** App opens on the PET preset. Read the HUD aloud: *Blow Moulder 1, NPR 3,289/hr; plant NPR 7,671/hr.*
- `[ ]` **0:08** Click **Apply Fix** on the bottom dock (`#btn-hud-fix`). Plant burn drops to **NPR 6,315/hr**; toast shows the modelled saving **NPR 1,356/hr · NPR 3.38M/yr** (sample data). Toggle ghost halo (`#tog-ghost`) to show before/after.
- `[ ]` **0:20** Stage **01 Capture** (`C`): sample sketch reads 16×16 grid; show confidence / honesty strip; point at a low-confidence cell and correct it.
- `[ ]` **0:32** Stage **03 Shift & What-If**: drop the PET messy log (or the `works` log); point at Devanagari digits, amp→kW, matched/unmatched rows; point at the **DETERMINISTIC · NO LLM IN THE MATH** badge and expand a `.roi-chain` row.
- `[ ]` **0:44** Stage **04 Workbook**: click a cell, read the exact Excel formula; click **Parity proof** (`#btn-parity`) → 0 mismatches; click **Download .xlsx** → 31/31 checks.
- `[ ]` **0:54** Open the downloaded workbook in Excel (if available): `Ctrl+\`` formula view, edit `Data!T7` tariff → recalculates; otherwise stay on the parity panel.
- `[ ]` **1:00** Point at `#offline-badge` / airplane mode: "No internet, no cloud, no LLM in the math."

---

## 7. 3D models in the workbook + live Excel bridge (18 Dec 2026)

**3D stills.** Every browser export renders the 3D twin off-screen (`twin.snapshot()` — hero 1920×1080, bottleneck 1280×720, per-machine 640×400 cards composed into a 1300×820 contact sheet; JPEG q0.92) and embeds them on the **Dashboard** below the charts: `B48` hero 960×540, `B77` captioned bottleneck 640×360, `B97` captioned machine contact sheet 960×~610, caption row `B47`. Pictures are appended to the Dashboard's existing drawing part (`xl/drawings/drawing1.xml`) with `xl/media/image1..3.jpeg`, image rels and a `jpeg` content type — no new sheet, no formula change (still **956**), same **31/31** checks, parity unchanged. Without WebGL the export is text-only as before.

- Evidence: `node scripts/excel_3d_probe.mjs` → **12/12** (`out/twin-in-excel-selftest.txt`): 1,219.4 KB workbook, 3 valid JPEGs (560.5 / 272.0 / 355.6 KB), 6 anchors, 956 formulas, 0 console errors. Extracted stills in `out/twin-in-excel/image1..3.jpeg`.
- Real Excel: COM opened `out/twin-in-excel/paper-twin-export.xlsx` clean in Excel 16.0 — sheets `Read Me|Dashboard|Data|Map|Path`, `Dashboard.Shapes.Count = 6` (`Chart 1, Chart 2, Chart 3, 3D twin — whole plant, 3D bottleneck close-up, 3D machines — every model`), `B47` caption present, `Data!T17 = 7671`, `Dashboard!P11 = 5789`.
- Unit test: `tests/export.test.ts` *embeds 3D model stills on the Dashboard drawing part without changing checks or parity* (31 checks, parity 0 mismatches, media part + rels + content type + anchor cell).

**Live Excel bridge** (`npm run excel`, optional, local-only — full docs: [EXCEL_BRIDGE.md](EXCEL_BRIDGE.md)).

- `node scripts/excel_bridge_selftest.mjs` → **14/14** (`out/excel-bridge-selftest.txt`): health (`excel: 16.0`), open visible in Excel + headline cells read back, verify, read inputs (4 rows, tariff 12.5), close, CORS + invalid refs / path-like fileName / non-xlsx payload / invalid JSON rejected.
- `node scripts/excel_ui_probe.mjs` → **8/8** (`out/excel-bridge-selftest-ui.txt`): Check bridge → EXCEL 16.0 · BRIDGE READY; Open in Excel (values read back: worst Blow Moulder 1, plant NPR 7,671/hr, after fix 5,789, saved 1,882/hr = 4,697,472/yr, peak risk 65.3 → 42.4); Verify in Excel **116/116 cells agree, 0 mismatches** (attached to the open workbook); edited `Data!T7 = 9.5` in the open Excel → Pull edits → twin tariff 9.5, burn 7,671 → **7,230/hr**; Close → BRIDGE READY; 0 console errors.
- Probing is opt-in: no fetch at boot, so an idle app logs nothing when the bridge is off. After one successful **Check bridge** the app remembers the bridge (localStorage) and auto-probes on later loads; `window.__PT_EXCEL_ENDPOINT__` forces auto-probing.
- Safety: loopback bind only, allowed local origins only, plain `.xlsx` basename required, ZIP payload ≤ 2 MB, refs validated + capped at 400, files written under `out/live/`, `close` never saves the workbook.

---

## 8. Final "winnable" pass (five agents, 18 Dec 2026 ~14:20–14:30)

- **Judge journey (`src/main.ts`):** `J` now shows an honest live provenance ribbon — `JUDGE FLOOR · BUILT LIVE HH:MM · 4 MACHINES · FROM sketch_judge.png · PREPARED CARD` — a one-click **Export judge workbook** button (`#btn-judge-export`, `paper-twin-judge-floor-catalyst-2026.xlsx`, 1,073,510 B with 3 stills), and clear NEXT cues ("Apply Fix to the worst line" → "Open Workbook / Excel bridge"). Story acts 2–5 use runtime numbers; act 1 caption + act count unchanged. Judge floor: 9,307/hr, worst Machine 3 3,112/hr, Apply Fix −1,336/hr.
- **3D craft (`src/twin.ts`, `src/scene/{materials,machines,architecture}.ts`):** lower/closer hero pose (theta .82, elev .38, radius 17.2, cx 7.2, cz 7.6, target Y 1.0), tighter bottleneck framing, instanced gauge clusters / pipe flanges / motor fins / guard mesh / cable trays / pallets, wall service cabinets + conduit; snapshot framing unchanged.
- **UI legibility (`src/styles.css` final cascade):** 11/12/13/14/15/18/24/34 type scale, brighter AA-compliant muted/faint, dominant Apply Fix (40 px; 44 px in Stage Mode), Stage Mode captions ≥12 px, 28 px ROI verdict, 46 px Download, 1000 px Help, 44 px mobile tap targets; no id/class/string changes.
- **Workbook first impression (`scripts/generate_template.py`, `templates/golden-template.xlsx`):** opens on **Dashboard** (activeTab 1 + tabSelected), named ranges `Downtime_NPR_hr`, `Tariff_NPR_kWh`, `Units_per_hr`, `Margin_NPR_unit`, `Stress_pct` (`Data!T6:T10`), Data freeze `C6` / Dashboard freeze `A3`, print setup, honest Read Me cover; template rebuilds byte-deterministic. COM structure check 4/4 (ActiveSheet=Dashboard, all 5 names resolve, freezes (2,0)/(5,2)). Invariants held: 5 sheets, 31 checks, 956 formulas, 3 charts, 3D stills, parity.
- **Pitch assets (`demo-kit/*`, `docs/EXCEL_BRIDGE.md`):** 90-second criteria-mapped pitch with exact words + judge-participation beat, 10 hard Q&As with honest answers, updated cue card / proof checklist, A4 one-pager still fits (`out/swarm-pitch/final.png`, ~6.5 mm bottom clearance; PDF regenerated).
- **Gate:** tsc clean, **177/177** unit tests (15 files, re-run 19 Dec 2026), build OK, ai-perf PASS (entry 175.33/180 kB, total 357.34/360 kB), `npm run verify:xlsx` **4/4** in Excel 16.0, sample hashes in `demo-kit/workbooks.sha256` refreshed (37,619–37,767 B).

**Final gate after the five-agent pass:** `tsc` clean · **177/177** unit tests (15 files; re-run 19 Dec 2026) · build OK · ai-perf PASS (entry 175.33/180 kB, total 357.34/360 kB) · `npm run e2e` **53/53** · `npm run verify:xlsx` **4/4** in Excel 16.0 · `verify_e2e_xlsx.ps1` PASSED on the final browser workbook (opened clean, 0 error literals; `ActiveSheet = Dashboard`, 11 named ranges incl. the 5 editable inputs, 6 Dashboard shapes) · bridge selftest **14/14** + UI probe **8/8** · 3D-workbook probe **12/12**. `out/e2e/` screenshots and `docs/*.png` refreshed.

---

## 9. Detective `.xlsx` live-formula recalc proof — PASSED (19 Dec 2026, Excel 16.0)

**Status: PASSED — recorded edit→recalc run in desktop Excel 16.0 via COM on 19 Dec 2026, 18:44 local (NST).** Raw output: `out/detective-recalc.txt`; workbook `out/detective-proof.xlsx` (7,704 bytes) + expected-value files `out/detective-proof-expected.json` and `out/detective-proof-edit-expected.json`.

**What was run.** `npx vite-node scripts/detective_xlsx_proof.ts` builds a confirmed-shift Detective workbook from the synthetic sample slip (`public/samples/detective/night_shift.json`, labelled synthetic) against the `morning_baseline.json` snapshot, with example inputs tariff 8.55 NPR/kWh, unit margin 12 NPR/unit, downtime 900 NPR/hr, shift length 480 min and fixed `approvedAt` / `generatedAt`. Blow Moulder 1 carries stop segments `breakdown 20 min` + `power_cut 15 min` so the stop columns are exercised. `scripts/verify_detective_xlsx.ps1` opens the workbook in Excel via COM (`Workbooks.Open`), calls `CalculateFullRebuild`, compares every formula cell on `Shift Loss` against the deterministic engine (`src/detective/engine.ts`), scans both sheets' used ranges for error literals, edits the two input cells, rebuilds and compares again, then closes without saving.

| Check | Result |
| --- | --- |
| Opens clean in Excel / LibreOffice (version recorded) | **Excel 16.0 (COM)** — opened clean; sheets `Shift Loss`, `Formulas & Notes`; pass 1 after `CalculateFullRebuild`: **77 formula cells compared, 0 mismatches** (tolerance 0.01) against `out/detective-proof-expected.json` (4 current machine rows 20–23, shift total row 24, 4 baseline rows 29–32, baseline total row 33, anomaly deltas B36:B40). |
| Edit → full recalc matches engine for edited inputs | **PASS** — edited `B14` (Unit margin, located by column-A label) **12 → 15** and `B13` (Tariff) **8.55 → 9.00**, then `CalculateFullRebuild`: **77 formula cells compared, 0 mismatches** against `out/detective-proof-edit-expected.json`; **31/31** dependent cells changed, **20/20** input-independent cells unchanged. Examples (before → after, Excel values): `J20` 4464 → 5580, `L20` 3830.4 → 4032, `M20` 8594.4 → 9912, shift total `M24` 14023.5 → 15840, baseline `M29` 4824.6 → 5298, baseline total `M33` 10125.6 → 11088, extra cost vs baseline `B36` 3769.8 → 4614; `B37` reject-rate delta stays 5.97 pp, `B38` downtime delta stays 25 min. |
| Error literals after recalc | **0** — 1,034 cells scanned across both sheets after the first rebuild and again after the edit rebuild (`#REF!`, `#NAME?`, `#VALUE!`, `#DIV/0!`, `#N/A`, `#NUM!`, `#NULL!`). |
| Date / tool / file path of the run | 19 Dec 2026, 18:44 local (NST) · desktop Excel 16.0 COM via `scripts/verify_detective_xlsx.ps1` · `out/detective-proof.xlsx` → log `out/detective-recalc.txt` · closed without saving (file SHA-256 unchanged, `0806f74d…e0b4039`). |

**Stop columns (same run).** Blow Moulder 1 row 20: `F20` controllable stop = **20** min, `G20` external (`power_cut`) = **15** min, `H20` unclassified = **0**; `K20` downtime loss = **NPR 300** = 20 ÷ 60 × 900, i.e. only the 20 controllable minutes are priced — the 15 external `power_cut` minutes are shown but never priced (the live formulas never reference G/H for pricing).

Note: the 5-sheet twin workbook's equivalent proof is already closed (§4, Excel COM parity, 18 Dec 2026); this section covers the **Detective** packet specifically. CI deliberately does not run Excel/LibreOffice steps — this check is a local, recorded one.

---

## 10. P3.7 cinematic 3D build reveal — built and verified (19 Dec 2026)

**Status: built and verified on branch `feat/3d-build-reveal` (based on `origin/main` `b7b54ae`; fast-forward merged to `main` as `feat(twin): P3.7 cinematic 3D build reveal (tiles/machines/rail/camera timeline, skip, replay, reduced-motion); tests + e2e`; final merged HEAD `8797333`).** No new dependencies, no new assets, no AI calls.

**What was built.** A 6.5 s wall-clock rAF build-reveal timeline on the **existing** Three.js twin (not Blender GLBs): floor tiles sweep in staggered by grid distance (0–40 %), machines rise/drop with stagger (30–70 %), the AGV rail draws itself via tube `drawRange` + instanced counts (60–80 %), the camera eases from the hero pose to the bottleneck orbit of the affected machine with an orange halo pulse (70–100 %), and tiles cross-fade to the real slab/heatmap (82–100 %). It ends in the normal bottleneck orbit with the HUD showing the machine.

**Motion polish + lag fixes (same night, `d0fe5ac`).** No hard cut: the camera eases out of the pre-reveal pose over the first 8 % into a high build view; floor tiles land from a small height; machines rise with a soft ~5 % overshoot that settles to exactly 1 while dropping into place; a glowing orange head leads the rail while it draws; the dolly keeps a low arc and aims at the machine first so the target stays centred and no roof truss crosses the view; tiles cross-fade to the real slab + heatmap over the last 18 % of the dolly; the halo pulse also breathes the affected machine's status strip and the beacon cone. **Lag fixes:** the reveal tiles + draw head are created and shader-compiled once at twin boot (no first-reveal compile hitch); the 16-sample GTAO pass is skipped while the reveal dolly is moving (`PostPipeline.setFast`, restored on finish/cancel); once every tile has landed (40 % of the timeline) the 256 instance matrices are no longer re-uploaded each frame. Measured in headless Chrome on the D3D11 GPU (RTX 5050, 1440×900, before vs after the lag fixes): reveal frame rate **41.6 → 58.3 fps**, p95 frame time **34.7 → 27.7 ms**. Software WebGL (SwiftShader) stays slow by nature (~1–8 fps) and is the low-power path; the timeline is wall-clock driven so it still completes in ~6.5 s.

**API on `TwinHandle`.** `playBuildReveal(opts?: { assetId?, durationMs?, onDone? })` and `stopBuildReveal()`.

**Wiring.** Triggered from `focusAsset()`, so `#det-show-twin` / **Show in 3D Twin** plays it. Replayable via the new `#btn-replay-build` (**Replay build**) button in the twin bottom railbar. Skippable by canvas click or Esc (existing Esc shortcuts untouched). `prefers-reduced-motion` jumps straight to the final focused state (`data-build-reveal="done"`). No-op without cartridge/assets.

**Tests and gates (19 Dec 2026).**

| Check | Result |
| --- | --- |
| `npx vitest run` | **461/461 passed in 26 files** (up from 434 in 24). New `tests/twin-reveal.test.ts`: 8 tests of pure timeline math (`buildRevealWeights`, `buildRevealStagger`, `resolveRevealTarget`). |
| `node scripts/e2e.mjs` | **57/57** browser checks (up from 54/54). +3 checks: `#det-show-twin` lands on Twin, plays the reveal and finishes within ~10 s; Replay build restarts the reveal and Esc skips it back to the focused orbit; reduced motion jumps straight to the final focused state. Observed reveal wall-clock in E2E: ~7.0–7.6 s on software WebGL (SwiftShader). |
| `node scripts/e2e-detective.mjs` | **39/39** (unchanged). |
| `npx tsc --noEmit` / `npx tsc --noEmit -p tsconfig.functions.json` | Clean / clean. `npm run build` = OK. |
| `node scripts/ai-perf.mjs` | **PASS** — entry `index-*.js` **63.49 kB** gzip (limit 180 kB), total initial JS+CSS **211.23 kB** gzip (limit 360 kB); `three` 136.11 kB gzip; lazy `twin` chunk **68.77 kB** gzip (was 65.41; ~+3.4 kB gzip in the lazy chunk only). Limits unchanged (never raised). |
| `node scripts/check-ai-secrets.mjs` | **PASS**. |

**Screenshots.** `out/e2e/16-reveal-mid.png`, `out/e2e/16-reveal-final.png`; frame capture in `out/verify-reveal5/` (`ts-2000ms.jpg` machines + conveyors landing, `ts-5600ms.jpg` dolly with the machine centred, `final-bottleneck.png` end state).

**Scene fix — overhead pipe terminations (19 Dec 2026, `fix(twin)`).** The overhead copper + steel service pipes (`src/scene/rail.ts`) are one open Catmull-Rom run following the conveyor route from the first to the last machine; the copper pipe previously ended as a raw open tube in mid-air above the end stations and the copper riser drops stopped 0.11 m short of the run. Fixed: flanged end collars + caps on both pipe ends, and a copper elbow stub + joint sphere connecting every station's copper riser into the overhead copper run. Verified on the rebuilt twin (`out/audit/reveal-final.png` vs `out/reveal-live/t-final.png`); gate re-run: 461/461 tests, 57/57 + 39/39 e2e, build OK, ai-perf PASS (entry 63.48 kB / total 210.80 kB gzip, lazy `twin` 68.95 kB), secrets PASS.

**UI polish pass (20 Dec 2026, `style(ui)`).** Design-skill audit of the live app (design-audit, design-critique, design-taste, emil-design-eng, better-typography): added a last-loaded polish layer `src/styles/12-polish.css` — serif display face (Georgia stack) for page titles over the sans body; raised the micro-label floor across all stylesheets (173 declarations: 9/9.5/10/10.5 px → 10/10.5/11 px, `--fs-2xs` 10 → 10.5 px); body measure capped at 62ch with 1.6 leading; quieter monospace `#cap-back`; `:active` press scale (0.975) and hover lift gated to fine pointers, disabled under `prefers-reduced-motion`; tabular numerals on readouts. Verified with before/after screenshots (`out/ui-audit/` vs `out/ui-audit/after/`), 461/461 tests, 57/57 + 39/39 e2e, build OK, ai-perf PASS (entry 63.49 kB / total 211.23 kB gzip), secrets PASS.

**Honest note.** The reveal runs on the real twin from the live cartridge — no Blender GLBs, no new assets, no new dependencies, no AI calls.


---

## 11. Hosted deployment — Cloudflare Pages (19 Dec 2026)

- **URL:** https://paper-twin.pages.dev (Cloudflare Pages project `paper-twin`; deployed with `npx wrangler pages deploy dist --project-name paper-twin --branch main`; Functions `functions/api/ai.ts` + `functions/api/ai/health.ts` bundled; `GEMINI_API_KEY` set as a Pages secret for production, then redeployed so the secret is bound).
- **Health:** `GET https://paper-twin.pages.dev/api/ai/health` → `{"ok":true,"hasKey":true,"provider":"gemini","models":{"text":"gemini-3.5-flash-lite","vision":"gemini-3.5-flash-lite"}}` (checked 19 Dec 2026, ~22:35 local).
- **Hosted browser verification** (headless Chrome, fresh context): boot lands on `01 Capture`; pill `#det-ai-mode` = **"Live AI · hosted proxy"** with `#det-hosted-banner` visible; uploaded synthetic slip photo → "Live AI read — 4 machines · 98% overall confidence · 3844 ms", 4 editable rows; `#det-example-inputs` → `#det-approve` → Blow Moulder 1 reject rate 7.93 % vs 1.96 %, NPR +4,249.8; `#det-investigate` → **"live AI · 2 model calls · 3256 ms"**, `data-fallback="false"`, 2 claims, 32 evidence chips, EN + NE brief.
- **Fixes shipped for the hosted path:** (1) `public/sw.js` no longer intercepts `/api/*` (the service worker's cache-first handler had cached the first deploy's `hasKey:false` health response; cache version bumped `paper-twin-v5` → `paper-twin-v6`); (2) `src/ai/discovery.ts` retries a timed-out **hosted** probe once after 250 ms (the same cold-boot main-thread race already fixed for the local probe) — `tests/ai-discovery.test.ts` 15 → 16 tests, total **461/461 in 26 files**.
- **Gate on the deployed tree:** tsc 0, functions tsc 0, vitest 461/461 in 26 files, build OK, ai-perf PASS (entry 63.48 kB / total 211.23 kB gzip), check-ai-secrets PASS, e2e 57/57, e2e-detective 39/39.

---

## 12. P3.5 typed slip intake — built and verified (20 Dec 2026)

**Status: built and merged to `main`; deterministic and offline — no model call, no new dependency.**

**What it is.** A judge or supervisor types / pastes shift figures in plain text (`#det-text-input` → `#det-text-read`) — labelled lines, CSV-ish rows, Devanagari digits, several machines in one messy paragraph — and the app turns them into the same unapproved `DetectiveSlipWire` draft the photo reader produces, so guard → review → approve → engine → anomaly → brief → card → xlsx are reused unchanged.

**Honesty rules (no hallucination).**
- A field not in the text stays `null` = unknown; nothing is invented, filled in or extrapolated.
- Unlabelled numbers are mapped only when a row carries exactly four in-range numbers (runtime, output, rejected, energy); partial, extra or impossible columns are refused, never guessed.
- An ambiguous label ("power output") is dropped; a row with fewer than two readable numbers is dropped with a warning; `parseTypedSlip` returns `null` when nothing usable was parsed and the UI then loads nothing and says so.
- Confidence is capped at 0.9; the draft is never auto-approved (the supervisor still clicks Approve).

**Files.** `src/detective/textparse.ts` (parser), `src/ui/detective.ts` (`#det-text-input` / `#det-text-read` + handler), `src/styles/11-detective.css` ("13 TYPED INTAKE"), `tests/textparse.test.ts` (18 tests), `scripts/e2e-detective.mjs` (+3 checks: unparseable text loads nothing; labelled lines become the same unapproved draft; approving runs the deterministic anomaly path).

**Gate on the merged tree.** tsc 0 · functions tsc 0 · **461/461 tests in 26 files** · build OK · ai-perf PASS (entry 63.49 kB / total 211.23 kB gzip) · check-ai-secrets PASS · **57/57** e2e · **39/39** e2e-detective.

---

## 13. One-pager PDF regenerated (20 Dec 2026)

`demo-kit/one-pager.pdf` re-rendered from the current `demo-kit/one-pager.html` (Chrome headless, A4, print backgrounds, 1 page, 194,037 bytes, SHA-256 `efe023f7f64b9ec9a10cad2ce38d20fbf9ced1cb805a014931d88655e978b879`). Text diff vs the 18 Dec render: `434/434 tests` → `461/461 tests`; the hosted-proxy sentence now cites `paper-twin.pages.dev` instead of "when deployed". No other changes.

---

## 14. Hosted triage skip (20 Dec 2026)

`src/ui/triage-card.ts`: when the AI endpoint is the hosted proxy (`/api`, which serves `shiftloss` + `agent` only), **Run AI triage** renders the deterministic top-3 plan with no network call — removes the stray HTTP 400 console error when a judge clicks the button on the hosted demo. Local-gateway behaviour is unchanged. Gate: tsc 0 · functions tsc 0 · **461/461 tests** · build OK · ai-perf PASS · secrets PASS · **57/57** e2e · **39/39** e2e-detective.

---

## 15. Demo print kit regenerated (20 Dec 2026, ~02:40 NPT)

`demo-kit/cue-card.pdf` (3 pp) and `demo-kit/detective-90s.pdf` (2 pp) re-rendered from the current markdown sources with headless Chrome (A4, print backgrounds, page footers); `demo-kit/judge-sheet.pdf` (1 p) re-rendered from its HTML. The stale cue-card render (pre-typed-intake, no `461`/`39/39`) is replaced. A share/print folder was assembled at `Downloads/Paper-Twin-Print-Kit/`: one-pager, cue card, detective 90 s, judge sheet, judge card, 3-minute demo script, judge Q&A (12 questions), AI-layer Q&A (8 questions), optional AI inserts, proof checklist, plus `00-Print-Pack-ALL.pdf` (24 pp, A4). No code changes; repo tree otherwise unchanged.


---

## 16. Compile-time measurement (20 Dec 2026, ~04:10 NPT)

`node out/preflight/measure-compile.mjs` (headless Chrome, SwiftShader, 1440×900, hosted build): five cold page loads → click **Floor sketch → 3D twin** → **Build twin** → twin stage visible: **1,733 / 1,357 / 1,318 / 1,403 / 1,701 ms** → **median 1,403 ms, max 1,733 ms**. This is the local deterministic capture/compile path (Canvas2D + Three.js) — no AI endpoint, no API key, no agent call. The AI layer is optional and, if anything, adds latency. "Under 15 seconds" is therefore a safe upper bound, not a claim that depends on a model.
