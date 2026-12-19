# Cue card — Paper Twin (3 minutes, one page)

**Print this. Hold it. Do not read the README on stage.**

---

## The 15-second hook (verbatim)

> "In May 2025, more than **350 factories** in the Morang–Sunsari corridor were hit by power cuts — Biratnagar production fell by half. Small plastics units here price that loss on paper. In 15 seconds I'll walk their floor, find the line burning **NPR 3,289** an hour, show the engine-verified fix — and a live formula workbook, offline. Sample plant, modelled figures."

*Stat: The Kathmandu Post, 20 May 2025 (industry estimates, not audited); docs/SOURCES.md §5.*

If a judge asks what is real: **real** = Excel engine, 442/442 tests, deterministic workbook, offline-first PWA; **modelled** = sample plants, burn model, every NPR figure; **not yet** = no customer, no signed pilot; live AI needs a key via `?ai=1` + local proxy. Say it plainly — it buys more credit than hedging.

---

## 3-minute beat table

| Time | Beat | Exact clicks | Proof line |
| --- | --- | --- | --- |
| 0:00–0:20 | **Hook · grounded stat** | Stay on **02 Twin** (PET preset boots). Point at the plant burn badge, the paper sketch and the paper slip on the table. | "350+ factories hit by 2025 power cuts. Paper plan + paper slip → walkable twin + live workbook." |
| 0:20–0:50 | **Draw the plant / PET sample** | Top bar **01 Capture** (or `C`) → **Floor sketch → 3D twin** tab → chip **PET sketch** → show scan, 4 seeds, 100 % confidence, review strip / honesty line → **Build twin**. (Judge-drawn sheet: photograph it instead; fallback press `1`.) | "16×16 grid read locally, per-cell confidence shown. 4 machines, plant **NPR 7,671/hr**, worst **Blow Moulder 1 · NPR 3,289/hr**, risk 65.3 %." |
| 0:50–1:20 | **Thermal lens + bottleneck fix** | Press `1` if not on PET. Click **Burn** in the lens switch (`#lens-seg`) — thermal palette (`L` cycles). Click **Apply Fix** on the bottom dock (`#btn-hud-fix`). Toggle **Ghost** (`G` / `#tog-ghost`). | "Line **3,289 → 1,933/hr**; plant **7,671 → 6,315/hr**. **NPR 1,356/hr · NPR 3.38M/yr** at 2,496 h/yr. Deterministic." |
| 1:20–1:55 | **Paper slip → Shift Loss Detective → next shift** | `01 Capture` → **Shift loss check** tab (default) → **Use synthetic sample slip (night shift)** (`#det-slip-sample`) or drop a photo on `#det-slip-drop` → **Approve values for calculation** (`#det-approve`) → **Load example inputs (labelled)** (`#det-example-inputs`) → optional baseline `#det-baseline-src` = **Rolling median … (n=3)** + Approve → **Investigate with AI** (`#det-investigate`) → **Confirm shift & save as previous baseline** (`#det-save-baseline`) → **Load next shift → check recurrence** (`#det-next-shift`) → **Show in 3D Twin** (`#det-show-twin`) plays the ~6.5 s build reveal (tiles → machines → rail → camera dolly, halo pulse) → **Download confirmed shift (.xlsx)** (`#det-export`). | "Blow Moulder 1 reject **7.93 % vs 1.96 %** (+5.97 pp); extra cost **NPR +4,249.8**; claim n=3, crossing yes, material yes; brief cites evidence chips in EN + NE; next night **Recurred — 8.12 % vs 1.98 %, 4 priors, NPR +4,395.3**." |
| 1:55–2:30 | **Workbook proof** | Top bar **04 Workbook** → point at **31/31** → click `Data!I6` / `L6` (formula + precedents) → **Re-verify workbook** (`#btn-parity`) → 0 mismatches → **Recalculate formulas** (`#btn-recalc`) → 956 formulas, 0 errors → **Download .xlsx workbook** (`#btn-export-2` / `E`) → 31/31. Alt-Tab to Excel, open the file, `Ctrl+\`` formula view, edit `Data!T7` 12.5 → 15, recalc. **No Excel:** stay on the parity panel. | "5 sheets · **956 live formulas** · **31/31 checks** (12 pre-flight + 19 post-build) · 0 error literals · parity 0 mismatches. Same rupee in Excel." |
| 2:30–3:00 | **Pilot ask + close** | Alt-Tab back to browser. Point at **OFFLINE · LOCAL** badge (`#offline-badge`) if offline. Show stopwatch. Stop talking after the ask. | "**4-week paid pilot at 1 plant**: intake → baseline + workbook → 2 interventions → verified re-measure. Success: prediction error **≤ 10 % on burn NPR/hr**, **≥ 1 verified intervention**. Sample today — the pilot makes it measured." |

**Numbers to say (PET preset — sample data, modelled; verified 18 Dec 2026 against `out/com-parity.txt` + `docs/PROOF.md`):**
baseline: worst line **Blow Moulder 1 — NPR 3,289/hr**, risk **65.3 %**, playbook *"Forming: Check coolant flow, clean heat exchanger, verify fan"*, rail pointer **step 96 (T 97.0)**; plant **NPR 7,671/hr**; after Apply Fix **NPR 6,315/hr**; saved **NPR 1,356/hr** = **NPR 3.38M/yr** (× 2,496 h/yr = 48 h/wk × 52 wks).
Shift Loss Detective (synthetic sample, modelled): Blow Moulder 1 428 min · 4,320 good · 372 rejected → **7.93 %** vs baseline **1.96 %** (**+5.97 pp**); example inputs (tariff 8.55, margin 12, downtime 900/hr) → **extra cost NPR +4,249.8** (9,074.4 vs 4,824.6); rolling median of 3 night baselines → claim **n=3**, crossing yes, material yes. Stops: controllable (breakdown / material wait / changeover) priced; external (power cut / planned) shown, never priced; unclassified blocks approval. Next shift 425 min · 4,300 · 380 → **8.12 %** vs **1.98 %** (n=4) → **Recurred**, extra **NPR +4,395.3**, EN/NE card with copy + print.
AI triage (optional, `03 Shift & What-If`): proposals are priced by the deterministic engine; a patch that does not strictly cut burn is rejected and Apply is disabled. Offline = deterministic top-3 plan — read the number on the card.
Workbook: **5 sheets** (Read Me · Dashboard · Data · Map · Path) · **956 live formulas** (6 / 21 / 729 / 0 / 200) · **31/31 checks** (12 pre-flight + 19 post-build) · ~36.8 KB CLI sample · 0 error literals · **4/4 preset workbooks + browser download passed Excel 16.0 COM parity**, 0 mismatches · **442/442 unit tests** (25 files).
Other presets (if asked): Cold Chain **NPR 13,791/hr** (6 machines) · Civic Campus **NPR 3,851/hr** (5) · Biratnagar Works **NPR 7,218/hr** (5, worst Injection Moulder NPR 2,261/hr, NEA 8.55 NPR/kWh — illustrative sample).
**Judge mode (`J`, `#btn-judge`, `#judge-steps`):** reads the printed judge card + `judge_shift_messy.csv` → 4 machines · plant **NPR 9,307/hr** · worst **Machine 3 at NPR 3,112/hr (63.7 % risk)** · Apply Fix **−NPR 1,336/hr = −NPR 3.33M/yr**.

**AI fallback line (if live AI is unavailable — say it while the deterministic brief is on screen):**
> "Offline — the sample slip is labelled synthetic, and the brief is the deterministic one built from engine facts with no network call. Live AI is optional; the engine is not."

**Judge participation beat (pick ONE, after 0:50)** — let a judge change the answer, not just watch it:
- **Live sheet route (strongest, ~35 s):** hand over the blank **Judge Sheet** (`judge-sheet.pdf`) + blue and red markers. The judge draws 2–3 blue boxes and one red box, then writes the 5-row numbers table and 4 cost lines. `01 Capture` → **Use camera** or **Upload photo** of the sheet → **Build twin** → `03 Shift & What-If`: type their 4 cost lines in **Cost model parameters** and their machine rows in **Judge sheet numbers** → **Apply card numbers** (the app jumps to Twin and re-prices) → **Apply Fix** → `04 Workbook` → **Download .xlsx** → hand the file to the judge. Say: *"You drew it and wrote the numbers. The twin, the saving and the Excel file are yours."*
- **Card route (fallback, ~15 s):** hand over the printed judge card → press `J` → 4 machines, NPR 9,307/hr, Machine 3 at 3,112/hr → Apply Fix −NPR 1,336/hr. Say: *"Same pipeline, no sample chip — the card was read live."*
- **Bridge route:** `npm run excel` → **Check bridge once** → **Open in Excel** → edit `Data!T7` `12.5 → 9.5` → **Pull edits** → twin **NPR 7,671 → 7,230/hr** (116/116 cells agree). Say: *"You change the answer, not just watch it."*

**3D stills:** every browser export embeds three 2×-density stills on the **Dashboard** (whole plant / worst machine / every machine) — ~1.2 MB; the CLI sample workbooks stay ~36.8 KB. Six Dashboard shapes = 3 charts + 3 pictures.

---

## What to do if X breaks

| If… | Do this | Say this |
| --- | --- | --- |
| **Live AI unavailable / no key / no internet** | Keep going in `01 Capture` → **Shift loss check**: click `#det-slip-sample` (labelled synthetic draft). **Investigate with AI** builds the deterministic brief with no network call. In `03 Shift & What-If`, **Run AI triage** falls back to "Deterministic engine plan — AI offline". | "Offline — synthetic sample, deterministic brief built from engine facts, no network call. Live AI is optional; the engine is not." |
| **No internet / Wi-Fi off (core)** | Nothing — the core has no runtime network calls. If the page is not loaded, run `npm run demo` (or `npm run preview`) and open `http://127.0.0.1:4173`. | "The whole pipeline is local — image, rail, 3D, OOXML writer." |
| **Excel missing / won't open / COM error** | Stay in **04 Workbook**. Click **Re-verify workbook** (`#btn-parity`): it rebuilds the `.xlsx` in memory, re-parses it and diffs every numeric cell against the JS twin. Show **Recalculate formulas** (`#btn-recalc`) too. | "We don't need Excel to prove Excel — the parity panel re-parses the real file: 0 mismatches." |
| **CV capture is flaky** (glare, shadow, angle) | Click a sample chip (**PET sketch** / **Cold chain** / **Campus** / Works) — instant read. Or press `1` and skip Capture; the story still works from the PET preset. | "On a clean card it locks at 100 %. On a messy photo it flags low-confidence cells so you fix them, instead of pretending." |
| **Slip photo read is rough** | Edit any value in the editable draft rows before approving; if a second look disagrees, confirm the flagged values (`#det-confirm-supervisor`). No live AI: use the labelled synthetic sample `#det-slip-sample`. | "Every field is an editable draft with a quote; a disputed value is blanked and flagged for the supervisor." |
| **Reveal didn't play / want it again** | Click **Replay build** (`#btn-replay-build`) in the twin rail bar; `Esc` or a canvas click skips a running reveal. If the machine has reduced-motion on, the reveal jumps straight to the final state by design. | "The twin builds itself from the floor grid — tiles, machines, rail, then the camera lands on the affected line." |
| **Laptop is slow** (software WebGL) | Stay in **Diorama**; don't run Walk tour; turn off **Explode** and **Labels**; close other tabs. The app already detects software GL and drops to a low-power renderer. | "It detects software GL and drops quality automatically — still fully usable." |
| **Wrong preset on screen** | Press `1` (PET), `2` (Cold Chain), `3` (Campus), `4` (Biratnagar Works). | — |
| **A judge hands you the judge card** | Press `J` (or click **Judge mode** in the top bar). It reads `sketch_judge.png` and merges `judge_shift_messy.csv`: 4 machines, plant **NPR 9,307/hr**, worst **Machine 3 at NPR 3,112/hr (63.7 %)**, Apply Fix **−NPR 1,336/hr = −NPR 3.33M/yr**. | "Same pipeline, no sample chip — the card was read live." |
| **A number on screen disagrees with this card** | Trust the screen, not the card. Say the on-screen number. | — |

---

## Pre-stage 5-minute checklist (short form — full runbook in `proof-checklist.md`)

- `[ ]` `npm run demo` running → `http://127.0.0.1:4173` open, **PET preset** booted (press `1`), plant burn reads **NPR 7,671/hr**; final build verified: **442/442 unit tests** (25 files), fresh post-fix **57/57 E2E + 36/36 Shift Loss Detective checks**, bundle budget PASS, 4/4 Excel COM parity; one live-agent smoke passed with 2 model calls · 8,337 ms, fallback=false and evidence-cited object items; the live suite completed with 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback, 7 provider-quota failures and 1 source-selection miss.
- `[ ]` **AI mode chosen:** live = `npm run ai` with key running, Wi-Fi on, open `http://127.0.0.1:4173/?ai=1`, rehearse one live slip read + **Run AI triage**; offline = Wi-Fi off, rehearse `#det-slip-sample` → **Approve values for calculation** → **Investigate with AI** (deterministic brief) → **Load next shift** (Recurred card). Either way, know the fallback line.
- `[ ]` Desktop Excel installed and signed in; one backup `.xlsx` already open once to dismiss first-run dialogs. `Ctrl+\`` works.
- `[ ]` Optional bridge: `npm run excel` running (127.0.0.1:8788). In **04 Workbook** click **Check bridge once** → "EXCEL 16.0 · BRIDGE READY"; rehearse Open in Excel → Verify (116/116) → edit `Data!T7` → Pull edits → Close Excel file. Skip if not needed.
- `[ ]` Fresh backup workbooks on Desktop + USB from `demo-kit/` (18 Dec, byte-checked in `demo-kit/workbooks.sha256`): `paper-twin-pet-plant.xlsx`, `paper-twin-cold-chain.xlsx`, `paper-twin-civic-campus.xlsx`, `paper-twin-works.xlsx`.
- `[ ]` Backup video (60–90 s screen recording of the full spine) on Desktop + USB — plays with no internet.
- `[ ]` Charger plugged in, battery ≥ 50 %, notifications silenced, browser zoom 100 %, only the demo tab open.
- `[ ]` Printed: cue card (this file), one-pagers **regenerated from the current `one-pager.html`** with the contact placeholder filled in, **3 blank judge sheets** (`judge-sheet.pdf`), blue + red markers, a printed night-shift paper slip, QR to repo.
- `[ ]` Backup laptop with the same build + USB stick, tested once.
