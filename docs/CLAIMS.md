# Claims register

What Paper Twin claims, what it does not claim, and where each claim comes from. Same rule as `docs/PROOF.md`: a number only appears in our materials if it came from a command, a test, or a file in this repo. Everything else is labelled modelled, synthetic, or pending.

## What the product does

Paper Twin is a **shift-loss review assistant** for paper-run factories:

1. Photograph a paper shift log (or load the labelled synthetic sample).
2. The optional AI layer reads it into an **editable draft** with per-field confidence and verbatim quotes from the paper.
3. A supervisor **corrects and approves** the numbers. Nothing is auto-approved.
4. The **deterministic engine** (`src/detective/engine.ts`) computes reject rate, downtime and losses, prints the formulas line by line, and surfaces **one supported anomaly** against an explicitly supplied baseline, plus one cautious investigation step.
5. Export a confirmed-shift `.xlsx` packet (and, on the twin side, the 5-sheet formula-driven workbook).

Without the AI gateway the app is fully offline and deterministic; an uploaded photo is then **not** read (the UI says so) and the labelled sample or hand entry works.

## Modelled vs measured

- **Modelled:** all cost figures in demos and presets (e.g. the "Biratnagar Works" composite and figures such as NPR +4,249.8) are computed from labelled example inputs and published/assumed parameters (tariff, margin, downtime rate — see `docs/SOURCES.md`). They are **not measured savings** at any customer site.
- **Measured:** test counts, parity results, bundle sizes and workbook facts in `docs/PROOF.md` come from actual command runs on the dates stated there.
- **Measured separately:** one post-fix live-agent smoke passed on 19 Dec 2026 with 2 model calls, 8,337 ms, fallback=false, six evidence-cited object sections and 0 currency tokens (raw `out/live-smoke/agent-full.json`). The full live-agent suite ran once with **6/14 live passes (42.86%)** and **1/1 deliberate offline fallback**, plus 7 provider-quota failures and 1 source-selection miss; further provider-backed reruns still require approval/quota. The 15-slip OCR benchmark and key-rotation times remain explicitly pending — never filled with estimates. The hosted demo is deployed at https://paper-twin.pages.dev and its live workflow was verified 19 Dec 2026 (`docs/AI_EVAL.md`). The Detective `.xlsx` live-formula recalc proof is recorded separately in `docs/PROOF.md` §9.

## The deterministic engine owns the money

All money calculations are done by `src/detective/engine.ts` (and the twin-side cost model), never by a model. The AI layer reads the draft and proposes investigation prose only; every rupee figure on screen comes from the engine, and the workbook carries live formulas, not model-written numbers. This is enforced structurally:

- Guarded AI slip output (`guardDetectiveSlip`) carries no money fields at all; the 15-test red-team suite (`tests/ai-redteam.test.ts`) locks that 0 ungrounded rupees reach any guarded field.
- The investigation agent (`src/ai/agent.ts`) is evidence-bound and fail-closed. Its four tools are pure functions over engine results (`compare_baseline`, `check_consistency`, `search_sources`, `what_if`); turn 2 requires all six sections—including `brief_en` and `brief_ne`—as arrays of `{text, evidence_ids}` objects, never plain-string items, and every item must cite ≥1 valid evidence ID. The numeric guard (`guardAgentFinal`) normalises Devanagari digits, commas, `%`, `NPR`, `रु` and `Rs`, rejects **any rupee/currency token** in model-written text, rejects any number not grounded in tool evidence, and rejects maintenance/settings imperatives. The single corrective turn-2 retry carries the exact `turn2.failure` (including exact guard reasons), raw prior reply and full JSON skeleton; the strict guard and public contract are unchanged, with at most 3 orchestrator model calls. On any remaining failure (offline, malformed reply, guard rejection, timeout) it fails closed to a deterministic brief built from engine facts. Money figures appear only in the engine evidence blocks rendered beside the brief, never as model-authored rupees.
- The 47-test agent suite (`tests/ai-agent.test.ts`: 32 direct unit + 15 scenarios, mocked model, no network) covers evidence-ID enforcement, indexed plain-string EN/NE brief rejection, numeric normalisation, rupee-token rejection, imperative rejection, corrective-retry content and fail-closed fallback.

## Synthetic-demo labelling

- Detective fixtures in `public/samples/detective/` are synthetic and carry `source: 'synthetic-sample'` with a disclaimer (`src/detective/types.ts`).
- The UI shows a persistent origin badge — `SYNTHETIC SAMPLE`, `LIVE AI READ` or `MANUAL ENTRY` (`src/ui/detective.ts`) — and the exported `.xlsx` carries a Provenance section plus the synthetic-sample disclaimer (`src/detective/xlsx.ts`).
- Demo plants are samples; no customer, no signed pilot is claimed.

## User-upload read-through

A user-uploaded slip photo is read **through** the optional AI transport (local gateway or the hosted proxy at https://paper-twin.pages.dev) into a draft (`live-ai` origin) — it is never silently trusted: per-field confidence and verbatim quotes are shown, the supervisor must approve, and the guard rejects malformed responses outright. In the return-loop ledger, `user-upload` shifts are **permanently read-through**: they are never stored as baselines and never compared against another dataset. Uploaded images are not committed to the repo; real handwritten slips enter the eval corpus only with consent (`docs/AI_EVAL.md`).

## Provenance lock

Draft origin (`synthetic-sample` / `live-ai` / `manual`) and baseline origin (`saved-confirmed` / `synthetic-sample` / `manual`) travel with the data into the comparison, the anomaly's provenance line ("which slip vs which baseline") and the exported workbook. Synthetic baselines are labelled as such in the UI. Repo-level provenance (prototype import vs hackathon work) is locked in `docs/PROVENANCE.md`.

The return-loop ledger (`src/detective/history.ts`, `localStorage` key `pt.detective.history.v1`, on this device only, max 200 entries) keeps the same lock: a shift only compares to its own key (same sku + line + dataset + shift type). `synthetic-demo` shifts are always baseline-eligible; `plant-a` shifts become baselines only with explicit `consent: true`; `user-upload` is permanently read-through (never stored, never a baseline). Importing a history JSON drops non-eligible entries, and invalid entries reject the whole import.

## The claim rule (n≥3 + crossing + materiality)

The assistant is conservative about what it will assert (`CLAIM_RULE` in `src/detective/followup.ts`, `THRESHOLDS`/`materialityMet` in `src/detective/engine.ts`):

- **n≥3 and rolling median:** a claim needs at least **3 prior supervisor-confirmed shifts** with the same sku + line + dataset + shift type. The baseline is the **rolling median of the last ≤7** matching confirmed shifts (per-machine per-field median; unknown stays unknown), with the flagged shift excluded. With fewer than 3 priors the verdict is `Not enough data` (single-shift engine: no supported anomaly — keep collecting confirmed shifts). This is a product claim policy, not a statistical guarantee.
- **Crossing:** a metric must cross an explicit threshold against that baseline — reject rate Δ ≥ **+1.0 pp AND** current ≥ **1.5×** baseline; or downtime Δ ≥ **+15 min**; or output shortfall ≤ **−5%**.
- **Materiality:** when cost inputs are complete, extra cost must be ≥ **NPR 1,000 or ≥ 10%** of baseline cost. Crossing without materiality is reported as `below-materiality` (next-shift verdict `Crossed — below materiality`), not as a supported claim. When cost inputs are incomplete the verdict is `metric recheck — cost unknown` — the metric is shown, the rupee impact is unknown.
- **Verdicts (`src/detective/followup.ts`):** `Recurred` (n≥3, crossing, material), `Improved` (n≥3, no crossing), `Not enough data`, `metric recheck — cost unknown`, `Crossed — below materiality`.
- No baseline → `needs-baseline`; nothing comparable → `insufficient-data`. The engine never fabricates an anomaly to fill the slot.

## Stops, energy and the average-tariff label

- **Stops:** each machine row can carry stop segments with a reason. Controllable stops (`breakdown`, `material_wait`, `changeover`) are priced as downtime loss. External stops (`power_cut`, `planned`) are shown but **never priced**. `unclassified` stop minutes are unpriced and **block approval** until a supervisor classifies them.
- **Energy is optional:** a missing meter reading stays unknown (`null` in the engine, blank + status text in `.xlsx`, never 0 and never estimated).
- **Average tariff:** the NEA bill helper computes an average tariff from the last bill and labels it **"average tariff from last NEA bill (not marginal; excludes ToD bands + demand charge)"**. The 8.55 NPR/kWh figure is a labelled prefill only, not a measured plant tariff.

## Second look on risky slips

When the first read looks risky (`needsSecondLook`: handwritten or degraded `slip_meta`, non-Latin script, or printed confidence below 0.85), `aiReadShiftSlipWithSecondLook` re-reads the same image (`mode: 'secondlook'`) and reconciles the two passes (`reconcileSecondLook`):

- **Agree → accept** (value kept, quote tier `two-pass agreed` or `verified` when the quote is a whole-token match in the crop transcript).
- **Disagree → value `null`**, `needs_supervisor: true`, and one Nepali question for the supervisor.
- **Quote tiers:** `verified` (whole-token crop match) / `two-pass agreed` / `pass-1 only` / `unverified`.
- Stops are preserved by the guard; `slip_meta.handwritten` / `slip_meta.degraded` are kept as booleans only.

## What is NOT claimed

- **No diagnostic accuracy claim.** The OCR/AI read is a draft aid; exact-match and quote-match rates are **pending live run** (`docs/AI_EVAL.md`), not published accuracies.
- **No measured savings.** Every NPR figure in demos is modelled on labelled inputs; no customer-measured saving is claimed anywhere.
- **No fixed confidence.** Per-field confidence is a heuristic shown for review, clamped to 0..1 by the guard; it is not a calibrated probability and must not be quoted as one.
- **No autonomous action.** Investigation suggestions carry the safety line: supervisor review required; do not change machine settings or perform maintenance based on the output (`SUGGESTION_SAFETY`; the agent guard rejects maintenance imperatives, and the next-shift card carries the same observation-only safety line in EN + NE).
- **No required cloud dependency.** No keys in the repo, no analytics, no CDN. The AI layer is optional and off unless an endpoint is reachable: a local gateway (`server/ai-proxy.mjs`, loopback only) or a same-origin Cloudflare Pages Function (`functions/api/ai.ts`, deployed at **https://paper-twin.pages.dev**) that holds `GEMINI_API_KEY` as a host secret. With neither endpoint the app is fully offline and deterministic.

## Import boundary

The 16 December prototype was imported as commits `2f81152..f82f642`, tagged **`pre-kickoff-import-2026-12-16`**. Hackathon work = commits after that tag. The organiser ruling on the import is **pending** (`docs/PROVENANCE.md`); if it requires a fresh rebuild, a clean post-ruling repository will be started with no imported code. No claim in this register depends on pre-kickoff history being hackathon work.