# Optional AI inserts for the hidden drawer

**The primary AI flow is now in `demo-script.md` (beat 1:20–1:55):** the Shift Loss Detective paper-slip reader (`01 Capture` → **Shift loss check**) and its evidence-bound investigation brief; the AI triage agent (`#ai-triage-panel`) remains an optional beat in `03 Shift & What-If`. This file keeps the older optional inserts for the hidden drawer (`#ai-section`), which is off the stage path.

**This insert is optional.** The 3-minute spine in `demo-script.md` already
stands alone (and its paper-slip beat now lives in the Shift Loss Detective: `01 Capture` → **Shift loss check**; offline the labelled synthetic sample + deterministic evidence-bound brief work with no network call, and triage falls back to the deterministic top-3 plan). Only use these drawer inserts if the AI gateway
is running **with a key** and the drawer controls are open. If either is missing,
skip them — the demo is stronger for it.

> **Status note (honest):** the `src/ai/*` helpers and the gateway exist; the
> judged 3-minute demo uses only the paper-slip reader and AI triage (and only
> when live AI is configured). The deterministic path already gives you the
> Shift brief (.md), the printable Shift receipt and the Excel workbook with no
> gateway at all. Proof that the core does not depend on it: **443/443** unit
> tests pass with no gateway running (25 files, including 47 `ai-agent`, 37
> `ai-shiftloss`, 33 `functions-ai`, 35 `detective-history`, 28
> `detective-followup`, 29 `ai`, 21 `ai-triage`, 14 `ai-logvision` and 14
> `ai-guard` tests), and the fresh post-fix E2E results are 57/57 general checks + 36/36 Detective checks; one live-agent smoke also passed with 2 model calls · 8,337 ms, fallback=false and evidence-cited object items. The live suite completed with 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback, 7 provider-quota failures and 1 source-selection miss.

**Setup:** `npm run ai` in one terminal (health shows `hasKey: true`), `npm run
preview` in another, open `http://127.0.0.1:4173`, PET preset (`1`). Keep
airplane mode **off** for this insert only; turn it back on for the offline
close. Do not put the key on screen.

---

## Insert A — 0:45, after Capture (≈12 s)

`[STAGE: on 01 Capture, after the deterministic scan has produced the grid and
the confidence strip. Click the AI control — expected label **"AI propose grid"**.
A proposal card appears; read it; then click **"Use AI grid"** only if you accept
it. If you don't accept it, leave the deterministic grid as-is and just say the
review line.]`

> "AI proposes a grid — I review it; it never touches the math. The deterministic
> scan stays the source of truth; the AI reading is a suggestion I have to accept."

`[STAGE: do not click Build twin from the AI grid unless you accepted it. Press 1
to return to PET before the twin beat, as in `demo-script.md`.]`

---

## Insert B — 1:15, in Shift & What-If (≈13 s)

`[STAGE: on 03 Shift & What-If, after expanding one ROI formula chain. Click the
AI explainer field — expected label **"Ask AI about this cost"**. Type exactly
the question below and press Enter.]`

> "Ask: why is this line burning money?"

`[STAGE: read the answer aloud from the panel. It should reuse the engine's
numbers and show `Data!` references such as `Data!L…` for burn and `Data!I…` for
risk. If it does not show refs, say the grounded line anyway and point at the
formula chain.]`

> "Grounded answer: the worst line's burn is energy plus scrap loss plus risk
> cost — those are `Data!` cells from our own workbook, re-checked against the
> engine. The AI only puts it into words; it cannot originate a rupee."

---

## Insert C — 1:35, still in Shift & What-If (≈10 s)

`[STAGE: click the playbook control in the optional drawer — the panel reads
**"AI playbook ready"** when a grounded answer returns, with **"Use AI actions"**
as the accept button. Show the suggested steps beside the engine playbook; do
**not** apply them from the AI panel on stage.]`

> "AI suggests a playbook — the numbers still come from our engine. Every
> suggested action is on an allowlist of the engine's own actions; it cannot
> change a parameter or apply a fix by itself."

---

## Insert D — 2:25, before the Workbook closer (≈10 s)

`[STAGE: on 04 Workbook, click the brief control — label **"Shift brief (.md)"**
(downloads `paper-twin-shift-brief.md`). Show the one-page brief: deterministic
bullets first, then a clearly labelled AI commentary section, then the method
line.]`

> "One-page brief in Markdown. The plant burn, the worst line and the top
> interventions are computed by the deterministic model and lead the page; the
> AI paragraph is grounded to those same figures and is labelled as commentary."

---

## Fallback line (say this if there is no key / no gateway / no AI buttons)

`[STAGE: leave the core demo exactly as in `demo-script.md`. Do not open any AI
panel. Point at the DETERMINISTIC · NO LLM IN THE MATH badge.]`

> "AI stays offline; everything you saw was deterministic — that's the point.
> The optional layer is off by default and never changes the arithmetic."

---

## Timing

Inserts A–D total about 45 seconds. Reclaim them from the main script by
shortening the formula-chain scroll (1:15–1:50) and dropping the Heatwave shock
chip from the live spine; keep the Excel proof and the offline close intact.
If running long, **drop A and C** first — B (grounded Q&A) and D (brief) are the
clearest demonstrations of the boundary.
