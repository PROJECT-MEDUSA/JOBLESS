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
- **Pending:** live OCR/agent eval numbers (`docs/AI_EVAL.md`), the hosted demo URL, and the Detective `.xlsx` live-formula recalc proof (`docs/PROOF.md` §9) are explicitly marked pending — never filled with estimates.

## The deterministic engine owns the money

All money calculations are done by `src/detective/engine.ts` (and the twin-side cost model), never by a model. The AI layer reads the draft and proposes investigation prose only; every rupee figure on screen comes from the engine, and the workbook carries live formulas, not model-written numbers. This is enforced structurally: guarded AI output (`guardDetectiveSlip`) carries no money fields at all, and the 15-test red-team suite (`tests/ai-redteam.test.ts`) locks that 0 ungrounded rupees reach any guarded field.

## Synthetic-demo labelling

- Detective fixtures in `public/samples/detective/` are synthetic and carry `source: 'synthetic-sample'` with a disclaimer (`src/detective/types.ts`).
- The UI shows a persistent origin badge — `SYNTHETIC SAMPLE`, `LIVE AI READ` or `MANUAL ENTRY` (`src/ui/detective.ts`) — and the exported `.xlsx` carries a Provenance section plus the synthetic-sample disclaimer (`src/detective/xlsx.ts`).
- Demo plants are samples; no customer, no signed pilot is claimed.

## User-upload read-through

A user-uploaded slip photo is read **through** the local AI gateway into a draft (`live-ai` origin) — it is never silently trusted: per-field confidence and verbatim quotes are shown, the supervisor must approve, and the guard rejects malformed responses outright. Uploaded images are not committed to the repo; real handwritten slips enter the eval corpus only with consent (`docs/AI_EVAL.md`).

## Provenance lock

Draft origin (`synthetic-sample` / `live-ai` / `manual`) and baseline origin (`saved-confirmed` / `synthetic-sample` / `manual`) travel with the data into the comparison, the anomaly's provenance line ("which slip vs which baseline") and the exported workbook. Synthetic baselines are labelled as such in the UI. Repo-level provenance (prototype import vs hackathon work) is locked in `docs/PROVENANCE.md`.

## The claim rule (n≥3 + crossing + materiality)

The assistant is conservative about what it will assert:

- **Crossing:** a single-shift anomaly is only surfaced when a metric crosses an explicit threshold against the supplied baseline — reject rate ≥ 1.0 pp worse, downtime ≥ 15 min worse, or output ≥ 5% short (`THRESHOLDS` in `src/detective/engine.ts`).
- **Materiality:** among crossing candidates the engine prefers the one with a supported **positive cost change**; without cost inputs it falls back to severity and says the cost change is unknown.
- **n≥3:** repeated/trend claims require at least **3 supervisor-confirmed shifts**. With fewer, the engine reports "no supported anomaly — keep collecting confirmed shifts" rather than asserting a pattern. This is a product claim policy, not a statistical guarantee.
- No baseline → `needs-baseline`; nothing comparable → `insufficient-data`. The engine never fabricates an anomaly to fill the slot.

## What is NOT claimed

- **No diagnostic accuracy claim.** The OCR/AI read is a draft aid; exact-match and quote-match rates are **pending live run** (`docs/AI_EVAL.md`), not published accuracies.
- **No measured savings.** Every NPR figure in demos is modelled on labelled inputs; no customer-measured saving is claimed anywhere.
- **No fixed confidence.** Per-field confidence is a heuristic shown for review, clamped to 0..1 by the guard; it is not a calibrated probability and must not be quoted as one.
- **No autonomous action.** Investigation suggestions carry the safety line: supervisor review required; do not change machine settings or perform maintenance based on the output (`SUGGESTION_SAFETY`).
- **No cloud dependency.** No keys in the repo, no analytics, no CDN; the AI gateway is local and optional.

## Import boundary

The 16 December prototype was imported as commits `2f81152..f82f642`, tagged **`pre-kickoff-import-2026-12-16`**. Hackathon work = commits after that tag. The organiser ruling on the import is **pending** (`docs/PROVENANCE.md`); if it requires a fresh rebuild, a clean post-ruling repository will be started with no imported code. No claim in this register depends on pre-kickoff history being hackathon work.