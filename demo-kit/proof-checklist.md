# Proof checklist — pre-stage runbook

Run this the night before and again 30 minutes before the demo. Tick every box; if a box fails, use the fallback column instead of fixing it on stage.

## 0. Proof numbers (19 Dec 2026 post-fix follow-up; historical rows labelled)

**Current verified state (19 Dec 2026):** fresh post-fix browser runs passed 57/57 general E2E + 39/39 Detective E2E. One live-agent smoke passed with 2 model calls · 8,337 ms, fallback=false and evidence-cited object items (`out/live-smoke/agent-full.json`). The full live suite completed with 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback, 7 provider-quota failures and 1 source-selection miss; the 15-slip OCR benchmark remains pending and no full-model pass rate is claimed.

| Claim | Value | Where it was measured |
| --- | --- | --- |
| Unit tests | **461/461** in 26 files (ai-agent 47 · ai-shiftloss 37 · detective-history 35 · functions-ai 33 · pipeline 31 · ai 29 · detective-followup 28 · detective 26 · detective-xlsx 21 · ai-triage 21 · ai-redteam 15 · ai-guard 14 · ai-logvision 14 · ai-discovery 16 · textparse 18 · export 12 · capture-robust 10 · twin-view 10 · excel-bridge 9 · twin-reveal 8 · import 6 · parity 6 · analysis 5 · recalc 4 · card-numbers 3 · brief 3) | `npm test` (re-run 19 Dec 2026); `docs/PROOF.md` §1 |
| Browser E2E | **Current post-fix:** 57/57 general checks + 39/39 Shift Loss Detective checks passed on a fresh 19 Dec 2026 build. | `npm run e2e` + `node scripts/e2e-detective.mjs`; `out/e2e/report.json` |
| Bundle budget | **PASS** — entry 63.49 kB gzip (limit 180), total initial JS+CSS 211.23 kB gzip (limit 360) | `node scripts/ai-perf.mjs`; `docs/AI_PERF.md` |
| Excel COM parity | **4/4** preset workbooks PASSED in desktop Excel 16.0 (PET, Cold Chain, Civic Campus, Biratnagar Works) + the browser-downloaded workbook PASSED, 0 mismatches, 0 error literals | `npm run verify:xlsx`; `scripts/verify_e2e_xlsx.ps1`; `out/com-parity.txt`, `out/com-parity-e2e.txt`, `docs/PROOF.md` §4 |
| Workbook | **5 sheets** (Read Me · Dashboard · Data · Map · Path) · **956 cell formulas** (Read Me 6 · Dashboard 21 · Data 729 · Path 200) · **31/31 checks** (12 pre-flight + 19 post-build) · **~36.8 KB** (37,619–37,767 B) · 0 error literals · byte-identical rebuilds | `docs/PROOF.md` §2; `out/paper-twin-*.xlsx` |
| PET preset (sample, modelled) | 4 machines · plant **NPR 7,671/hr** · worst **Blow Moulder 1 NPR 3,289/hr** (risk 65.3 %) · Apply Fix → plant **6,315/hr**, modelled saving **NPR 1,356/hr = NPR 3.38M/yr** | `out/com-parity.txt`; app HUD |
| Shift Loss Detective (synthetic sample, modelled) | Blow Moulder 1 reject **7.93 % vs 1.96 %** (+5.97 pp) · example inputs (tariff 8.55, margin 12, downtime 900/hr) → extra cost **NPR +4,249.8** (9,074.4 vs 4,824.6) · rolling median of 3 night baselines → claim n=3, crossing yes, material yes · Investigate offline → deterministic evidence-bound brief (EN + NE) · next shift → **Recurred**, 4 priors, **NPR +4,395.3** (8.12 % vs 1.98 %, n=4) | engine math (`src/detective/engine.ts`, `followup.ts`); tests `detective` 26 + `detective-history` 35 + `detective-followup` 28 + `ai-agent` 47; fresh post-fix `scripts/e2e-detective.mjs` 39/39 |
| Grounded context stats | 350+ factories hit by 2025 power cuts, Morang–Sunsari (Kathmandu Post, 20 May 2025; industry estimates) · outage cost NPR 60 / 172 / 36 per kWh unsupplied (QED DP 2018–14, 2016 prices) · NEA 11 kV ToD NPR 10.50 peak / 8.55 normal / 5.40 off-peak + NPR 250/kVA/month demand charge (ERC order 2078) | `docs/SOURCES.md` §2, §5 (context only, not model inputs) |
| Other presets | Cold Chain **NPR 13,791/hr** (6 machines) · Civic Campus **NPR 3,851/hr** (5) · Biratnagar Works **NPR 7,218/hr** (5, worst Injection Moulder NPR 2,261/hr; illustrative sample, NEA 8.55 NPR/kWh) | `out/com-parity.txt` |
| Judge mode (`J`) | 4 machines · plant **NPR 9,307/hr** · worst **Machine 3 NPR 3,112/hr** (63.7 % risk) · Apply Fix **−NPR 1,336/hr = −NPR 3.33M/yr** | `sketch_judge.png` + `judge_shift_messy.csv` |
| Live Excel bridge (optional) | `npm run excel` → **Check bridge once** → Open in Excel → Verify **116/116** cells agree → edit `Data!T7` `12.5 → 9.5` → **Pull edits** → twin **NPR 7,671 → 7,230/hr** → Close. Excel 16.0. | `out/excel-bridge-selftest-ui.txt`; `docs/EXCEL_BRIDGE.md` §2 |
| 3D stills in workbook | Every browser export embeds **3 stills at 2× density** on the Dashboard (whole plant / worst machine / every machine): 6 shapes = 3 charts + 3 pictures, 956 formulas unchanged, ~1.2 MB. CLI samples stay text-only (~36.8 KB). | `out/twin-in-excel-selftest.txt`; `docs/EXCEL_BRIDGE.md` §1 |

---

## 1. Fresh build and smoke test (T-30 min)

- `[ ]` `npm ci` (or confirm `node_modules` present) → `npm run demo` → open **http://127.0.0.1:4173/**.
- `[ ]` App boots on the **PET preset** (press `1`): plant burn reads **NPR 7,671/hr**, worst line **Blow Moulder 1 · NPR 3,289/hr**.
- `[ ]` Click **Apply Fix** (`#btn-hud-fix`) → plant drops to **NPR 6,315/hr**; toast shows modelled saving **NPR 1,356/hr · NPR 3.38M/yr**.
- `[ ]` `01 Capture` → **Floor sketch → 3D twin** tab → **PET sketch** reads 4 seeds, 100 % confidence; review strip and honesty line visible; **Build twin** works.
- `[ ]` Detective flow (rehearse both modes): `01 Capture` → **Shift loss check** tab → `#det-slip-sample` (labelled synthetic) or drop a photo on `#det-slip-drop` when live AI is on → point at confidence badges + quotes → **Approve values for calculation** (`#det-approve`) → Blow Moulder 1 **7.93 % vs 1.96 %** → **Load example inputs (labelled)** (`#det-example-inputs`) → **NPR +4,249.8** → optional baseline `#det-baseline-src` = rolling median (n=3) + Approve → claim line n=3 / crossing yes / material yes → **Investigate with AI** (`#det-investigate`) → trace + evidence chips + EN/NE brief → **Confirm shift & save as previous baseline** (`#det-save-baseline`) → ledger 4 → **Load next shift → check recurrence** (`#det-next-shift`) → **Recurred, 4 priors, NPR +4,395.3**, EN/NE card with copy + print → **Download confirmed shift (.xlsx)** (`#det-export`). AI pill `#det-ai-mode` must read "AI offline · deterministic mode" without a gateway.
- `[ ]` `03 Shift & What-If` → **PET log** merges; unmatched row flagged; **DETERMINISTIC · NO LLM IN THE MATH** badge visible; a `.roi-chain` row expands; Assumptions panel shows sources; audit panel has entries.
- `[ ]` `04 Workbook` → click `Data!I6` / `L6` (formula + precedents) → **Re-verify workbook** (`#btn-parity`) shows **0 mismatches** → **Recalc proof** shows 956 formulas, 0 errors → **Download .xlsx workbook** → **31/31** (5 sheets · 956 formulas · ~36.8 KB).
- `[ ]` Optional gate on the laptop: `npm run ci` → PASS on typecheck, **461/461** vitest, build. (Do **not** run `npm run e2e` while the demo server is live unless you have 15+ spare minutes — software WebGL is slow.)
- `[ ]` Optional live-AI check (repeat before the demo; one post-fix run passed on 19 Dec with **2 model calls · 8,337 ms**, fallback=false and evidence-cited object items; the live suite completed with 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback, 7 provider-quota failures and 1 source-selection issue): `npm run ai` with a provider key → `curl http://127.0.0.1:8787/ai/health` shows `hasKey: true` → open `http://127.0.0.1:4173/?ai=1` → pill reads "Live AI · local gateway" → run one live slip read (`#det-slip-drop`) and one **Investigate with AI**. Never put the key on screen; if it is not up, use the synthetic sample + deterministic brief and the fallback line. (Hosted proxy: code in `functions/api/ai.ts`, not deployed yet.)
- `[ ]` Optional, while Excel is open and idle: `npm run verify:xlsx` → **4/4 VERIFY PASSED in Excel 16.0** (rebuilds the four sample workbooks, recalculates via COM, 0 mismatches, 0 error literals; writes `out/com-parity.txt`). Do not run it during the demo. If a service session blocks COM, see `docs/PROOF.md` §4 and fall back to the Parity proof panel on stage.
- `[ ]` Optional judge-card rehearsal: press `J` → 4 machines, plant **NPR 9,307/hr**, worst **Machine 3 at NPR 3,112/hr (63.7 %)**, Apply Fix **−NPR 1,336/hr**. Press `1` to return to PET.
- `[ ]` 90-second pitch rehearsal (`demo-script.md`): problem → sketch-to-twin-to-workbook → the fix + parity → one judge-participation beat (live judge sheet → their drawing + numbers; fallback `J`; or bridge edit → Pull edits) → honest scope → close. Stopwatch under 90 s.
- `[ ]` Optional bridge rehearsal: `npm run excel` running → **04 Workbook** → **Check bridge once** → "EXCEL 16.0 · BRIDGE READY" → Open in Excel → Verify in Excel **116/116** → edit `Data!T7` `12.5 → 9.5` → **Pull edits** → twin **7,671 → 7,230/hr** → **Close Excel file**. Confirm no second Excel instance is left open.

## 2. Airplane-mode run (the offline proof)

- `[ ]` Load the app **once** online (so the service worker caches the shell), wait ~5 s, reload once to confirm the SW is active.
- `[ ]` Turn Wi-Fi **off** / airplane mode **on**.
- `[ ]` Reload the page → app still loads; **OFFLINE · LOCAL** badge (`#offline-badge`) appears in the top bar.
- `[ ]` Run the full spine with the **stopwatch** running: Floor sketch → Build twin → Apply Fix → Shift loss check (sample → Approve → Investigate → next shift) → Export `.xlsx`. Target: **under 2 minutes**.
- `[ ]` Write the measured time here: `________ s` (say "under two minutes" only if it is).
- `[ ]` If the SW did not cache (page fails to reload offline): stay on the already-loaded tab — do **not** reload — and note that the preview server is local. Fallback: local preview only (`http://127.0.0.1:4173` works with Wi-Fi off because it is on localhost).
- `[ ]` Optional: click **Install app** (`#btn-install`) if shown; confirm the installed window opens offline.

## 3. Excel installed + Ctrl+\` check

- `[ ]` Desktop Excel is installed and signed in (no "Activate Office" banner). Open and close it once to dismiss first-run dialogs.
- `[ ]` Open the backup `paper-twin-pet-plant.xlsx` (fresh copy from `demo-kit/`, also on the Desktop). Confirm no repair prompt and no Protected View block (if Protected View appears: File → Info → Enable Editing, or right-click the file → Properties → Unblock). Tabs read **Read Me · Dashboard · Data · Map · Path**; Dashboard shows the **IF EVERY ROW GETS ITS FIX** block (`O9:Q15`) and 3 charts; Data carries the apply-fix mirror (`U:AE`); Read Me ends with sources + audit trail.
- `[ ]` Press **Ctrl+\`** (backtick, key left of `1`): formulas appear in the cells. Press again to return to values.
- `[ ]` Edit `Data!T7` from `12.5` to `15` → every burn figure and the Dashboard update. Close **without saving**.
- `[ ]` Confirm the **3D stills** below the charts on the Dashboard (whole plant / worst machine / every machine) — crisp at 100 % zoom, captioned, 2× density. Six shapes total: 3 charts + 3 pictures.
- `[ ]` If Excel is missing or COM/automation fails: the stage fallback is the **Parity proof** panel in `04 Workbook` — no Excel needed. Do not debug Excel on stage.

## 4. Backup workbooks

- `[ ]` Fresh backups for the final build already sit in `demo-kit/` (18 Dec, ~36.8 KB each, byte-checked in `demo-kit/workbooks.sha256`): `paper-twin-pet-plant.xlsx` (37,619 B), `paper-twin-cold-chain.xlsx` (37,767 B), `paper-twin-civic-campus.xlsx` (37,651 B), `paper-twin-works.xlsx` (37,709 B). Re-export only if the build changed: open the app → press `E` on PET (`1`), Cold Chain (`2`), Campus (`3`), Works (`4`).
- `[ ]` Copy backups to **Desktop** and a **USB stick**: PET, Cold Chain, Campus, Works `.xlsx`.
- `[ ]` Open each backup once in Excel to confirm it opens clean (no repair prompt; 5 tabs; Ctrl+\` shows formulas).

## 5. Fallback video

- `[ ]` Record a **60–90 s** screen capture of the full spine with the stopwatch visible: hook → Capture → Apply Fix → Ghost → PET log merge → ROI formula chain → Re-verify workbook → Download → Excel `Ctrl+\`` → edit tariff → recalc → OFFLINE badge.
- `[ ]` Save as `paper-twin-fallback.mp4` on **Desktop** and **USB** (plays with no internet — use a local player, not a web link).
- `[ ]` Play it once from the USB with Wi-Fi off.

## 6. Hardware and room

- `[ ]` Charger packed; laptop charged ≥ 50 % at start; power strip / adapter for the venue.
- `[ ]` Notifications silenced (Windows Focus Assist / Do Not Disturb); browser zoom 100 %; only the demo tab open; no OS updates pending.
- `[ ]` **Stopwatch** ready (phone stopwatch is fine, second device preferred so the laptop screen stays clean).
- `[ ]` External mouse (optional) and HDMI/display adapter tested if there is a projector.
- `[ ]` Printed **one-pager copies** — **regenerate the PDF from the current `demo-kit/one-pager.html`** (the checked-in `one-pager.pdf` predates the 19 Dec rewrite): A4, 100 %, background graphics ON, no "fit to page"; fill in the contact placeholder first; check it also reads in grayscale — at least 10 copies.
- `[ ]` Printed **cue card** (`demo-kit/cue-card.md`) — 2 copies.
- `[ ]` **QR to repo** — generate from the final repo URL, print it large on a card / stick it on the laptop lid and the one-pager "repo link" box. Test-scan it with a phone.
- `[ ]` Paper props: **3 printed blank judge sheets** (`demo-kit/judge-sheet.pdf`) + blue and red markers for the live judge beat, plus the prepared `demo-kit/judge-card.html` as fallback. Rehearse once: judge draws 2–3 blue boxes + 1 red box, writes numbers → `01 Capture` → **Floor sketch → 3D twin** tab → photo → `03 Shift & What-If`: cost lines + Judge sheet numbers → Apply card numbers → Apply Fix → export.

## 7. Backup laptop

- `[ ]` Second laptop has the same build (`dist/` copied or `npm run demo` ready), `node_modules` present, same sample files.
- `[ ]` Backup laptop has the backup `.xlsx` files, fallback video and Chrome/Edge installed.
- `[ ]` Run the 3-minute script once on the backup laptop (at least: boot → Apply Fix → Export → open in Excel).

---

## Pack list (tick at the door)

`[ ]` Demo laptop + charger · `[ ]` Backup laptop + charger · `[ ]` USB stick (backups + video) · `[ ]` Stopwatch · `[ ]` One-pagers ×10 · `[ ]` Cue cards ×2 · `[ ]` QR card · `[ ]` Blank sketch card + marker · `[ ]` Power strip / adapters
