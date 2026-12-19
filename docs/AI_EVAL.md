# AI evaluation plan (lean)

Status: **19 Dec 2026.** This is the lean eval plan for the optional AI layer. It is deliberately small and honest: every number in the results table below is either measured by a command/test in this repo or marked **pending live run**. No eval number is invented.

## What is evaluated

| # | Suite | Size | What it measures | How it runs | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | OCR slip benchmark | 15 slips (12 synthetic + 3–5 real handwritten) | exact-match % (guarded numeric fields vs ground truth), quote-match % (verbatim quote present on the slip), median latency per slip | Live gateway (`npm run ai` with a Gemini key), deterministic scoring script | **Pending live run (needs API key)** |
| 2 | Agent scenario tests | 15 scenarios | end-to-end workflow behaviour: draft → supervisor correction → approve → engine maths → one supported anomaly → cautious next step → `.xlsx` | Live gateway + scripted supervisor actions | **Pending live run (needs API key)** |
| 3 | Prompt-injection red team | 15 tests | guards neutralise instruction-like text, fake money figures, oversized payloads, control chars, HTML breakouts, out-of-range numbers | `tests/ai-redteam.test.ts` — pure, deterministic, no network; runs in CI (`.github/workflows/ci.yml`) | **Implemented — 15/15 passing** (`npx vitest run tests/ai-redteam.test.ts`, 19 Dec 2026) |

## 1. OCR slip benchmark (pending live run)

- **Corpus:** 15 shift-log slips — 12 synthetic (labelled, generated fixtures in the style of `public/samples/detective/`) plus 3–5 real handwritten slips collected with consent. Real slips are never committed without consent; until then the benchmark runs on the synthetic subset and says so.
- **Metrics:**
  - **exact-match %** — fraction of guarded numeric fields (runtime, output, rejected, energy) equal to the ground-truth value after `guardDetectiveSlip`;
  - **quote-match %** — fraction of fields whose `quote` is a verbatim substring of the slip text;
  - **median latency** — median ms per slip read (client budget 18 s, gateway budget 45 s).
- **Protocol:** one run per slip, fixed prompt/model (see `docs/AI_DISCLOSURE.md`), no retries counted as successes; guard rejections counted as failures, not silently dropped.
- **Why pending:** requires a live Gemini key and the real-slip corpus. No numbers are reported until the run happens.

## 2. Agent scenario tests (pending live run)

15 scripted scenarios covering: clean slip, messy/Devanagari slip, missing fields, supervisor correction of a misread, no-baseline case, no-supported-anomaly case, offline fallback (no gateway), injected slip text (must stay inert), oversized slip, and export hand-off. Each scenario asserts the deterministic engine owns every money figure and the AI output never bypasses supervisor approval. Requires the live gateway; **pending live run (needs API key)**.

## 3. Prompt-injection red team (implemented, in CI)

`tests/ai-redteam.test.ts` — 15 deterministic tests against the existing stable guards (`guardDetectiveSlip`, `clampText`, `guardNumber`). No guard is modified by the suite; it is a regression lock. Coverage: instruction-like notes/quotes, `system:` role injection, zero-width and bidi characters, fake "NPR 999999 savings" figures, oversized quotes/notes, control characters, out-of-range and non-numeric values, machine-array cap (12) and non-object drops, tag-breakout strings, Devanagari paraphrase injections, confidence clamping and non-record rejection. Result: **15/15 passing**, 0 injections succeed, 0 ungrounded rupees in any guarded numeric field.

## Results table

"—" = **pending live run**, not zero and not an estimate.

| Suite | Metric | Result |
| --- | --- | --- |
| OCR benchmark (15 slips) | exact-match % | — (pending live run, needs API key) |
| OCR benchmark (15 slips) | quote-match % | — (pending live run, needs API key) |
| OCR benchmark (15 slips) | median latency | — (pending live run, needs API key) |
| Agent scenarios (15) | pass rate | — (pending live run, needs API key) |
| Prompt-injection red team (15) | pass rate | **15/15** (`npx vitest run tests/ai-redteam.test.ts`, 19 Dec 2026) |
| Prompt-injection red team (15) | injections succeeded | **0** |
| Prompt-injection red team (15) | ungrounded rupees in guarded fields | **0** |

When a live run happens, record the date, model, corpus composition and raw output path here — same rule as `docs/PROOF.md`: a number only appears if it came from a command, a test, or a file.