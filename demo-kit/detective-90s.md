# Shift Loss Detective — 90-second live demo

**Setup:** `npm run build && npm run preview` (or `npm run demo`) → `http://127.0.0.1:4173`, **PET preset** (key `1`). Optional live AI: `npm run ai` in a second terminal with a key, then open `http://127.0.0.1:4173/?ai=1`. Stopwatch running. All numbers are **synthetic** night shift vs **synthetic** morning baseline — say "synthetic sample, modelled" once, out loud.

`[STAGE]` = hands. **Bold** = say slowly.

### 0:00–0:08 — Open
`[STAGE: top bar 01 Capture → scroll to Shift Loss Detective (#detective-root).]`
> "Shift Loss Detective: a shift-log photo in, a supervisor-approved loss calculation out. Synthetic sample today — modelled figures."

### 0:08–0:22 — Load the sample
`[STAGE: click #det-slip-sample (Use synthetic sample slip (night shift)). Point at #det-status and #det-honesty-chip.]`
> "One click loads the synthetic night-shift slip: four machines, **87%** overall confidence, supervisor R. Thapa. Labelled synthetic — not a real factory log — and it works offline."

### 0:22–0:38 — Point at preview, quotes, confidence
`[STAGE: point at #det-preview, then row 1 of #det-review-wrap: Blow Moulder 1 — runtime 428, output 4,320, rejected 372 (Medium 62%, quote "372?"), energy 448.]`
> "Every value sits next to its confidence and the exact paper text. Rejected count for Blow Moulder 1 is only **62%** — the slip has a red circle and a question mark, and the reader warns me. Nothing is calculated yet."

### 0:38–0:48 — Approve
`[STAGE: click #det-approve (Approve values for calculation). Optional detour: edit 372 to 500 — panel flips to "STEP 2 NEEDED · APPROVE VALUES" — then put 372 back and approve again.]`
> "The supervisor checks it and approves. Only approved numbers enter the maths — and any edit un-approves."

### 0:48–1:02 — Read the anomaly
`[STAGE: point at the #det-anomaly headline, the formula list (.det-formula-list), then the cost metric reading "unknown".]`
> "One supported anomaly: **Blow Moulder 1 — reject rate 7.93% versus 1.96% baseline, plus 5.97 percentage points**. The working is printed: **372 divided by 4,320 plus 372 equals 7.93%**; baseline 96 divided by 4,896 equals 1.96%. Cost change: **unknown** — unit margin, downtime cost and tariff are missing, and missing inputs are never estimated. Confidence **medium, 53%** — a heuristic, not a statistical probability."

### 1:02–1:14 — Example inputs
`[STAGE: click #det-example-inputs (Load example inputs (labelled)). Point at the cost metric NPR +4,249.8 and the line under it.]`
> "Example inputs — labelled: tariff **8.55**, the published NEA 11 kV normal rate; margin **12 rupees**; downtime **900 an hour**. Cost change: **NPR plus 4,249.8** — shift loss now **9,074.4** versus baseline **4,824.6**. Rejected loss alone: 372 times 12 is 4,464, against 1,152. Modelled illustration, not a measured saving."

### 1:14–1:28 — Decision
`[STAGE: point at #det-suggestion and the safety note (.det-safety), then the orange cells on #det-map and #det-map-caption; #det-show-twin if time allows.]`
> "One cautious step: recount the reject bin and watch the next three cycles. Safety note: do not change machine settings or perform maintenance on this output. Blow Moulder 1 is highlighted on the 16 by 16 factory map."

### 1:28–1:30 — Export, then save baseline
`[STAGE: click #det-export first → paper-twin-shift-loss-night-18-dec-2026.xlsx (2 sheets: Shift Loss + Formulas & Notes). Then click #det-save-baseline → toast "Saved… as the previous confirmed shift".]`
> "Export the confirmed shift as a two-sheet workbook, then save it as the previous baseline."

**Order matters:** saving the baseline compares the shift with itself, so the panel flips to "No supported anomaly against this baseline". Export first; save second.

### Fallbacks — one line each

| Hiccup | Do this | Say this |
| --- | --- | --- |
| Sample won't load | `#det-manual` (Enter values by hand) → Blow Moulder 1 row: 428, 4,320, 372, 448 → `#det-approve` → `#det-example-inputs` | "Sample didn't load — I'll type the four numbers by hand; the maths is identical." |
| Live AI off / no key | Don't upload a photo; click `#det-slip-sample` | "Live photo reading needs the optional gateway. This is the labelled synthetic read — same deterministic maths." |
| Typo while editing | Fix it, click `#det-approve`. (500 rejected → 10.37% vs 1.96%, +8.41 pp; put 372 back to return to 7.93% and NPR +4,249.8) | "Typo — editing locks the result until the supervisor re-approves; it recomputes from the corrected number." |
| Cost still "unknown" | Click `#det-example-inputs` | "Unknown is the honest state — missing inputs are never estimated. With labelled examples: NPR plus 4,249.8." |
| Exported after saving | Reload `#det-slip-sample`, approve, export before saving | "Saving the baseline made this shift the reference, so nothing is left to compare it with." |

**Numbers on the card:** Blow Moulder 1 night 428 min / 4,320 out / 372 rejected / 448 kWh vs baseline 470 / 4,800 / 96 / 412. 7.93% vs 1.96% (+5.97 pp); confidence 53% (no cost inputs), 62% (with). Example inputs (8.55, 12, 900/hr, 480 min): NPR 9,074.4 vs 4,824.6 → **+4,249.8**. Thresholds: +1.0 pp, +15 min, −5%.
