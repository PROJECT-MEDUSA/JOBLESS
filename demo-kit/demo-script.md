# 3-minute demo script (word for word)

**Setup on stage:** laptop on `http://127.0.0.1:4173` with the **PET preset** (`1`), desktop Excel open to a blank window (no file), stopwatch running, fresh backup `.xlsx` files (from `demo-kit/`) and the backup video on the Desktop, the paper sketch and a paper slip on the table.

**Two AI modes — pick one before you walk on:**
- **Live AI (preferred):** `npm run ai` running in a second terminal with a provider key (health shows `hasKey: true`), Wi-Fi on, open `http://127.0.0.1:4173/?ai=1`. The AI pill (`#det-ai-mode`) reads **"Live AI · local gateway"**. A paper-slip photo is photographed or on the Desktop to drop on `#det-slip-drop` in `01 Capture` → **Shift loss check**. (When the hosted proxy is deployed the pill reads **"Live AI · hosted proxy"**; no `?ai=1` is needed.)
- **Offline (fallback):** Wi-Fi off / airplane mode. Open the plain URL; the pill reads **"AI offline · deterministic mode"**. `#det-slip-sample` loads the labelled synthetic draft, **Investigate with AI** builds the deterministic evidence-bound brief with no network call, and AI triage falls back to the deterministic top-3 plan.

`[STAGE]` = what you do with your hands. **Bold** = the numbers to say out loud. Say them slowly; they are the proof. All figures are on the **PET sample** and are **modelled, not measured**.

---

## 0:00–0:20 — Hook (one grounded stat)

`[STAGE: stay on 02 Twin. Hand on the laptop, not the mouse. Point at the plant burn badge, then at the paper sketch and paper slip on the table.]`

> "In May 2025, more than **350 factories** in the Morang–Sunsari corridor were hit by power cuts — Biratnagar production fell by half. Small plastics units here still price that loss on paper. Paper Twin turns their paper into a live Excel workbook and a walkable 3D twin. In three minutes: a paper slip goes in, the engine verifies the fix, and a real workbook comes out. Sample plant today — modelled figures."

*Source: The Kathmandu Post, 20 May 2025 (industry estimates, not audited); docs/SOURCES.md §5. Say "sample plant" — there is no customer yet.*

---

## 0:20–0:50 — Draw the plant / load the PET sample

`[STAGE: click 01 Capture in the top bar (or press C). Click the Floor sketch → 3D twin tab, then the PET sketch chip. Let the scan sweep run. Point at the seed count, the confidence, and the per-cell review strip / honesty line. Click Build twin. (If a judge drew a sheet, photograph that instead; if the camera is weak, press 1 for the PET preset and say so.)]`

> "Step one: the plant. This is a photo of a 16×16 sketch — black is walls, red is the bottleneck, blue is machines. The corners snap, a homography flattens the page, and every cell gets a confidence score. Cells it isn't sure about are flagged here so I can fix them — it shows what it got wrong instead of hiding it. All of this runs locally: no server, no upload. Build twin: sixteen by sixteen in, a hundred-step walkthrough rail out. This is the PET sample: four machines, plant burning **NPR 7,671** an hour, worst line **Blow Moulder 1 at NPR 3,289** an hour, risk **65.3 percent**."

---

## 0:50–1:20 — Twin View thermal lens + bottleneck fix

`[STAGE: you are back on 02 Twin. Click Burn in the lens switch (#lens-seg) — the thermal-camera palette (L cycles lenses). Point at Blow Moulder 1 glowing. Click Apply Fix on the bottom dock (#btn-hud-fix). Toggle Ghost (G, or #tog-ghost).]`

> "Step two: the twin. Switch to the thermal lens — the hottest burner lights up. Blow Moulder 1: **NPR 3,289** an hour, risk **65.3 percent**. The playbook says: check coolant flow, clean the heat exchanger, verify the fan. Apply Fix: the line drops to **NPR 1,933** an hour. The plant drops from **7,671 to 6,315** an hour — that's **NPR 1,356 an hour, NPR 3.38 million a year** at 48 hours a week, 52 weeks a year. The ghost halo shows the before layout against the after. The fix is deterministic: load is capped, temperature and scrap are pulled into band, power drops 15 percent. Same inputs, same answer, every time."

---

## 1:20–1:55 — Paper slip → Shift Loss Detective → next-shift card

`[STAGE: click 01 Capture → the Shift loss check tab (default). Click "Use synthetic sample slip (night shift)" (#det-slip-sample) — or drop the paper-slip photo on #det-slip-drop when live AI is on. Point at the four editable rows, the confidence badges and the quote from the slip. Click "Approve values for calculation" (#det-approve). Point at the anomaly: Blow Moulder 1 reject rate 7.93% vs 1.96%. Click "Load example inputs (labelled)" (#det-example-inputs) → extra cost NPR +4,249.8. Optional: set #det-baseline-src to "Rolling median of last 3 synthetic night baselines (n=3 claim rule)" and Approve again → claim line n=3, crossing yes, material yes. Click "Investigate with AI" (#det-investigate) → trace + evidence chips + English and Nepali brief. Click "Confirm shift & save as previous baseline" (#det-save-baseline) → ledger 4 confirmed shifts. Click "Load next shift → check recurrence" (#det-next-shift) → card Recurred, 4 priors, NPR +4,395.3. Click "Download confirmed shift (.xlsx)" (#det-export).]`

> "Step three: the paper slip. The AI turns the shift log into a draft — every field with a confidence score and the quote from the page. I correct it and approve it; only then does the engine run. Blow Moulder 1: **372 rejected out of 4,692** — **7.93 percent** against a **1.96 percent** baseline, plus **5.97 points**. With the labelled example inputs, extra cost **NPR 4,249.8**. The claim line shows the rule: three priors, a crossing, materiality. Investigate: every claim cites an evidence chip, in English and Nepali. Confirm the shift, load the next night: **it recurred — 8.12 percent against 1.98, 4 priors, NPR 4,395.3 extra**. Every rupee is the deterministic engine; the workbook writes it as live formulas."

**Fallback line if live AI is unavailable** `[say it while the deterministic brief is on screen]`:

> "Offline — the sample slip is labelled synthetic, and the brief is the deterministic one built from engine facts with no network call. Live AI is optional; the engine is not."

---

## 1:55–2:30 — Workbook: 31/31 checks, parity, Recalc proof, download, Excel

`[STAGE: click 04 Workbook in the top bar. Point at 31/31. Click Data!I6, then L6 — show the exact Excel formula and precedent cells. Click Re-verify workbook (#btn-parity) → 0 mismatches. Click Recalculate formulas (#btn-recalc) → 956 formulas, 0 errors. Click Download .xlsx workbook (#btn-export-2 or E) → 31/31. Alt-Tab to Excel and open the downloaded paper-twin-pet-plant.xlsx.]`

> "Step four: the workbook. Five sheets — Read Me, Dashboard, Data, Map, Path. Nine hundred and fifty-six live formulas, zero error literals, thirty-one checks passed before it downloaded: twelve pre-flight, nineteen post-build. Parity re-parses the real `.xlsx` in memory and diffs every numeric cell against the model — zero mismatches. Recalc proof re-evaluates all **956** Excel formulas from the inputs — zero errors. Download — and here it is in Excel."

`[STAGE: in Excel press Ctrl+\` to show formulas. Click Data!T7 (tariff 12.5), type 15, press Enter. Press Ctrl+\` again to return to values; leave the workbook open.]`

> "Ctrl-backtick shows the formulas. I change the tariff cell — 12.5 rupees per kilowatt-hour — to 15. Excel recalculates every burn figure and the Dashboard follows, because these are real formulas, not a screenshot. Same rupee as the twin on screen. If Excel is missing or broken, the parity panel is the proof: it re-parses the real file, zero mismatches."

---

## 2:30–3:00 — Pilot ask + close

`[STAGE: Alt-Tab back to the browser. Point at the OFFLINE · LOCAL badge (#offline-badge) if you are offline. Show the stopwatch. Stop talking after the ask.]`

> "We are asking for one thing: a **4-week paid pilot at one plant** — a Biratnagar plastics or extrusion SME, 20 to 200 workers. Week one, intake: sketch, meter and log collection, tariff bill. Week two: baseline and workbook build from the plant's own numbers. Week three: two interventions on the floor. Week four: verified re-measure and handover. Success is measured, not asserted: **prediction error within 10 percent on burn NPR per hour, and at least one verified intervention**. Today the plant is a sample and every rupee is modelled — the pilot is how that becomes measured. The core runs offline; AI is optional and only proposes. Paper in, twin out, every rupee a formula. Thank you — questions?"

---

# 90-second judged pitch (word for word)

**Use this when a judge says "you have 90 seconds."** It is a different run from the 3-minute spine: same facts, tighter beats, one participation moment. Setup: **PET preset (`1`) on 02 Twin**, stopwatch visible, the printed **judge card** on the desk; for the optional Excel route have desktop Excel open and `npm run excel` already running. `Criterion` labels are for you — **do not say them**. **Bold** = say slowly; those are the proof numbers. All figures are modelled on the PET sample.

The arc, in one line: *paper problem → sketch-to-twin-to-workbook → the one-click saving and its Excel proof → a judge changes the answer → honest scope → close.*

| Time | Criterion | Beat |
| --- | --- | --- |
| 0:00–0:10 | Real problem | Paper-priced downtime; 350+ factories hit by 2025 power cuts |
| 0:10–0:22 | Solution | Sketch → twin → workbook; AI proposes, engine verifies |
| 0:22–0:42 | Validation | The fix + the Excel parity |
| 0:42–1:02 | Design/UX + participation | Judge card (`J`) **or** edit `Data!T7` → Pull edits |
| 1:02–1:15 | Technical depth | Deterministic pipeline, no LLM in the math |
| 1:15–1:30 | Honesty + close | Sample plant, modelled figures, 4-week pilot ask, questions |

---

### 0:00–0:10 — Real problem

`[STAGE: stay on 02 Twin. Paper sketch and paper slip on the table. Do not touch the mouse.]`

> "In May 2025, more than **350 factories** in the Morang–Sunsari corridor were hit by power cuts. Small factories here price downtime on paper — a hand-drawn floor plan and a shift register. They feel the loss every shift but can't price it per line."

### 0:10–0:22 — Solution

`[STAGE: 01 Capture → Floor sketch → 3D twin tab → PET sketch chip → Build twin → back to 02 Twin. Point at the twin, then the 04 Workbook tab.]`

> "Paper Twin turns that paper into two things they can use: a walkable 3D twin and a live Excel workbook. Capture snaps the corners, flattens the sketch and flags cells it isn't sure about; the twin extrudes the 16×16 grid into a hundred-step inspection rail. AI can read a paper slip and propose fixes — the deterministic engine verifies and prices every one."

### 0:22–0:42 — Validation

`[STAGE: point at the plant burn badge. Click Apply Fix on the bottom dock. Toggle Ghost (G). Click 04 Workbook → Re-verify workbook → Download .xlsx. Point at 31/31.]`

> "The plant burns **NPR 7,671 an hour**; the worst line, Blow Moulder 1, **NPR 3,289**. One click drops it to **1,933** — the plant to **6,315** — saving **NPR 1,356 an hour, NPR 3.38 million a year**. The proof: **956 live formulas, 31/31 checks**, and **4/4 workbooks matched cell by cell** after a full recalculation in desktop Excel — zero mismatches."

### 0:42–1:02 — Design / UX + judge participation

`[STAGE: hand a judge the printed judge card and press J. If they prefer Excel, take the bridge route below instead — do both only if time allows.]`

> "This is a participation tool. Take this card: press **J** — the app reads it live, four machines, **NPR 9,307 an hour**, worst Machine 3 at **3,112**. Apply Fix cuts **NPR 1,336 an hour**."

*Live sheet route (the strongest beat, ~35 s — use instead of the `J` beat):* hand a judge the blank **Judge Sheet** (`judge-sheet.pdf`) and blue + red markers. They draw 2–3 blue boxes and one red box, then write the 5-row numbers table (load %, temp °C, scrap %, kW, on 1/0) and the 4 cost lines. Photograph the sheet: `01 Capture` → **Use camera** or **Upload photo** → **Build twin** → `03 Shift & What-If`: type their 4 cost lines in **Cost model parameters**, type their machine rows in **Judge sheet numbers** → **Apply card numbers** (the app jumps to Twin and re-prices from their numbers) → **Apply Fix** → `04 Workbook` → **Download .xlsx** → hand the file to the judge. Say: *"You drew it and wrote the numbers. The twin, the saving and the Excel file are yours."* If the photo read is rough, fix cells in Paint 16×16 or fall back to the prepared card.

*Bridge route (use instead of, not on top of, the `J` beat):* in **04 Workbook**, click **Check bridge** once, then **Open in Excel**; in Excel change `Data!T7` from `12.5` to `9.5` and click **Pull edits**. The twin re-prices from the judge's number: **NPR 7,671 → 7,230/hr**. Verified 116/116 cells agree; the bridge is optional and off the main stage path.

> "Or in Excel, edit one tariff cell and Pull edits — the twin re-prices from your number. You change the answer, not just watch it."

### 1:02–1:15 — Technical depth

`[STAGE: point at the DETERMINISTIC · NO LLM IN THE MATH badge; keep moving.]`

> "No LLM in the arithmetic: local homography, an A* rail planner, an OOXML patcher that writes real formulas — byte-for-byte deterministic. AI proposes patches; the engine verifies and prices every one, or rejects it. Same inputs, same workbook, every time."

### 1:15–1:30 — Honesty + close

`[STAGE: point at the OFFLINE · LOCAL badge, then stop talking.]`

> "These are sample numbers, not a named factory — the tariff is a placeholder except Biratnagar Works. Replace four figures and the whole chain recalculates. We're asking for a 4-week paid pilot at one Biratnagar plant: measured burn reduction against the workbook prediction, within 10 percent, and one verified intervention. Paper to twin to workbook, offline, in under two minutes. Questions?"

---

# 60-second short version (elevator / hallway)

`[STAGE: PET preset on screen, airplane mode on, stopwatch visible.]`

> "This is a factory floor sketch, drawn on paper — the way small units in Biratnagar plan their floor. Paper Twin turns a hand-drawn floor plan and a messy shift log into a walkable 3D twin and a live Excel workbook — offline, deterministic, auditable."

`[STAGE: click Apply Fix.]`

> "The plant burns **7,671 rupees an hour**. Blow Moulder 1 is **3,289**. One click on its playbook: **1,933** — the plant drops to **6,315**, a modelled saving of **1,356 rupees an hour, 3.38 million a year**."

`[STAGE: click 04 Workbook, click Re-verify workbook, click Download .xlsx.]`

> "Every number is a formula: energy plus scrap loss plus risk cost, 40-30-30 risk. The export is a real five-sheet Excel file — 956 live formulas, thirty-one checks, zero mismatches when re-parsed. Here it is in Excel — edit the tariff, it recalculates. No internet, no cloud, no LLM in the math. Sample plant today; a 4-week paid pilot is how we make the numbers measured."

---

## Stage directions quick reference

| Action | How |
| --- | --- |
| Switch stage | Top bar `01 Capture` / `02 Twin` / `03 Shift & What-If` / `04 Workbook` |
| Load preset | Chips above the title, or keys `1` PET · `2` Cold Chain · `3` Campus · `4` Biratnagar Works |
| Colour lens (Twin) | `#lens-seg` buttons Natural / Risk / Burn (Burn = thermal-camera palette), or key `L` |
| Apply the playbook to the worst line | **Apply Fix** button on the bottom dock (`#btn-hud-fix`) |
| Ghost before/after halo | **Ghost** toggle top-right (`#tog-ghost`) or `G` |
| 3D build reveal (P3.7) | **Show in 3D Twin** (`#det-show-twin`) plays a ~6.5 s build-up on the existing twin (tiles sweep in → machines rise → rail draws → camera dollies to the affected machine, halo pulse). **Replay build** (`#btn-replay-build`) replays it; `Esc` / click skips; reduced-motion jumps to the final state |
| Capture sample | `01 Capture` → **Floor sketch → 3D twin** tab (`.cap-tab[data-cap-tab="sketch"]`) → chip **PET sketch** → **Build twin** |
| Shift Loss Detective | `01 Capture` → **Shift loss check** tab (default): `#det-slip-sample` (labelled synthetic) or drop a photo on `#det-slip-drop` → edit → **Approve values for calculation** (`#det-approve`) → **Load example inputs (labelled)** (`#det-example-inputs`) → baseline `#det-baseline-src` = rolling median (n=3) → **Investigate with AI** (`#det-investigate`) → **Confirm shift & save as previous baseline** (`#det-save-baseline`) → **Load next shift → check recurrence** (`#det-next-shift`) → **Download confirmed shift (.xlsx)** (`#det-export`) |
| AI mode pill | `#det-ai-mode`: "AI offline · deterministic mode" / "Live AI · local gateway" / "Live AI · hosted proxy" (hosted banner `#det-hosted-banner` appears only in hosted mode) |
| Live AI gateway | `npm run ai` in a second terminal (provider key set; health `hasKey: true`) → open `http://127.0.0.1:4173/?ai=1`. Off: synthetic sample + deterministic brief + deterministic triage fallback. Hosted proxy (`functions/api/ai.ts`) is code-complete but **not deployed yet** |
| AI triage | `03 Shift & What-If` → **AI triage agent** (`#ai-triage-panel`) → **Run AI triage** (`#btn-ai-triage-run`) → cards `#ai-triage-card-0`… → **Apply patch** (`#btn-ai-apply-top`, only on engine-verified cards) |
| Messy log | `03 Shift & What-If` → chip **PET log** (or drop a CSV / paste from Excel / `.xlsx`) |
| Parity proof | `04 Workbook` → **Re-verify workbook** (`#btn-parity`) |
| Recalc proof | `04 Workbook` → **Recalculate formulas** (`#btn-recalc`) → 956 formulas, 0 errors |
| Export | **Download .xlsx workbook** (`#btn-export-2`) or `E` |
| Judge mode | `J` or topbar **Judge mode** (`#btn-judge`) → guided checklist (`#judge-steps`); reads the judge card + `judge_shift_messy.csv`: plant **NPR 9,307/hr**, worst **Machine 3 at NPR 3,112/hr (63.7 %)**, Apply Fix **−NPR 1,336/hr = −NPR 3.33M/yr** |
| Live Excel bridge (optional) | `npm run excel` → **04 Workbook** → **Check bridge** once → **Open in Excel** → edit `Data!T7` `12.5 → 9.5` → **Pull edits** (twin `7,671 → 7,230/hr`) → **Close Excel file**. Verified 116/116 cells agree. |
| Excel formula view | `Ctrl+\`` (backtick) in desktop Excel |

---

## Numbers on the card (PET sample, modelled)

- **Baseline:** 4 machines · plant **NPR 7,671/hr** · worst **Blow Moulder 1 NPR 3,289/hr** (risk 65.3 %, burn = energy 900 + scrap 756 + risk 1,633). Apply Fix → line **1,933/hr**, plant **6,315/hr**, saved **NPR 1,356/hr = NPR 3.38M/yr** (× 2,496 h/yr = 48 h/wk × 52 wks).
- **Shift Loss Detective (synthetic sample, modelled):** night shift Blow Moulder 1 428 min · 4,320 good · 372 rejected → **7.93 %** reject rate vs synthetic morning baseline **1.96 %** (**+5.97 pp**). Example inputs (tariff 8.55, margin 12, downtime 900/hr) → **extra cost NPR +4,249.8** (9,074.4 vs 4,824.6). Rolling median of 3 night baselines → claim rule **n=3**, crossing yes, material yes (7.93 % vs 1.96 %). Stops: controllable (breakdown / material wait / changeover) priced; external (power cut / planned) shown, never priced; unclassified blocks approval. Next shift 425 min · 4,300 · 380 → **8.12 %** vs **1.98 %** (n=4), verdict **Recurred**, extra **NPR +4,395.3**, bilingual EN/NE card with copy + print.
- **AI triage (optional, `03 Shift & What-If`):** proposals are priced by the deterministic engine; a patch that does not strictly cut burn is rejected and Apply is disabled. Offline shows the deterministic top-3 plan — always read the number on the card.
- **Workbook:** 5 sheets (Read Me · Dashboard · Data · Map · Path) · 956 live formulas (6 / 21 / 729 / 0 / 200) · 31/31 checks (12 pre-flight + 19 post-build) · 0 error literals · 442/442 unit tests (25 files) · fresh post-fix **57/57 general E2E + 36/36 Shift Loss Detective checks** · Excel 16.0 COM parity 4/4 presets + browser download; one live-agent smoke passed with 2 model calls · 8,337 ms, fallback=false and evidence-cited object items; the live suite completed with 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback, 7 provider-quota failures and 1 source-selection miss.
- **Other presets:** Cold Chain **NPR 13,791/hr** (6 machines) · Civic Campus **NPR 3,851/hr** (5) · Biratnagar Works **NPR 7,218/hr** (5, worst Injection Moulder NPR 2,261/hr, NEA 8.55 NPR/kWh — illustrative sample).
- **Say this if asked what is real:** the Excel engine, tests, deterministic workbook and offline PWA are real; the plant and all NPR figures are modelled sample data; there is no customer and no signed pilot yet; live AI needs a key via the local proxy (or the hosted proxy once deployed).
