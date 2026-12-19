# AI evaluation plan (lean)

Status: **19 Dec 2026.** This is the lean eval plan for the optional AI layer. It is deliberately small and honest: every number in the results table below is either measured by a command/test in this repo or marked **pending live run**. No eval number is invented.

Measured unit-test total at this status: **433/433 passed in 24 files** (`npx vitest run`, 19 Dec 2026; includes 33 hosted-proxy tests in `tests/functions-ai.test.ts`). That total is context for the suites below, not an OCR or live-model accuracy number.

## What is evaluated

| # | Suite | Size | What it measures | How it runs | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | OCR slip benchmark | 15 slips (12 synthetic + 3–5 real handwritten) | exact-match % (guarded numeric fields vs ground truth), quote-match % (verbatim quote present on the slip), median latency per slip | Live gateway (`npm run ai` with a Gemini key), deterministic scoring script | **Pending live run (needs API key)** |
| 2a | Agent scenario tests — deterministic | 15 scenarios + 31 unit tests = 46 tests (`tests/ai-agent.test.ts`) | orchestration and guard behaviour: trace order, evidence IDs, numeric/rupee/imperative guards, retries, fail-closed fallback, 15 named workflow scenarios | `npx vitest run tests/ai-agent.test.ts` — pure, deterministic, **mocked model, no network**; runs in CI | **Implemented — 46/46 passing (31 unit + 15 scenarios)** (19 Dec 2026) |
| 2b | Agent live-gateway end-to-end run | 15 scenarios | the same workflow behaviour through a real model: draft → supervisor correction → approve → engine maths → one supported anomaly → cautious next step → `.xlsx` | Live gateway (`npm run ai` with a Gemini key) + scripted supervisor actions | **Pending live run (needs API key)** |
| 3 | Prompt-injection red team | 15 tests | guards neutralise instruction-like text, fake money figures, oversized payloads, control chars, HTML breakouts, out-of-range numbers | `tests/ai-redteam.test.ts` — pure, deterministic, no network; runs in CI (`.github/workflows/ci.yml`) | **Implemented — 15/15 passing** (`npx vitest run tests/ai-redteam.test.ts`, 19 Dec 2026) |

## 1. OCR slip benchmark (pending live run)

- **Corpus:** 15 shift-log slips — 12 synthetic (labelled, generated fixtures in the style of `public/samples/detective/`) plus 3–5 real handwritten slips collected with consent. Real slips are never committed without consent; until then the benchmark runs on the synthetic subset and says so.
- **Metrics:**
  - **exact-match %** — fraction of guarded numeric fields (runtime, output, rejected, energy) equal to the ground-truth value after `guardDetectiveSlip`;
  - **quote-match %** — fraction of fields whose `quote` is a verbatim substring of the slip text;
  - **median latency** — median ms per slip read (client budget 18 s, gateway budget 45 s).
- **Protocol:** one run per slip, fixed prompt/model (see `docs/AI_DISCLOSURE.md`), no retries counted as successes; guard rejections counted as failures, not silently dropped.
- **Why pending:** requires a live Gemini key and the real-slip corpus. No numbers are reported until the run happens.

### 1a. Live smoke run (19 Dec 2026, not the benchmark)

A single-slip smoke test was run with the local gateway (`AI_PROVIDER=gemini`, `gemini-3.5-flash-lite`, key passed as a process env var only) against the **synthetic** `public/samples/detective/night_shift_slip.svg` rendered to PNG. It is **not** the 15-slip benchmark (12 synthetic + 3–5 real handwritten) and does not replace it:

| Check | Result |
| --- | --- |
| `shiftloss` pass 1 | HTTP 200, **6,825 ms** gateway (6,875 ms wall), `overall_confidence` 0.98 |
| `shiftloss` `mode: 'secondlook'` | HTTP 200, **5,151 ms** gateway, same fields |
| Field exact-match vs the slip's own text | **24/24** (shift date `18 Dec 2026`, shift name `NIGHT`, supervisor `R. Thapa (sample)`, shift length `480`; 4 machines × machine / runtime / output / rejected / kWh) |
| Browser upload path (`?ai=1`, `#det-slip-file`) | status "Live AI read — 4 machines · 98% overall confidence · 3756 ms", 4 editable rows, no second look needed |
| Agent (`agent` task) | 3 gateway calls returned HTTP 200 (724 / 2,810 / 2,282 ms), but both final replies were rejected by `guardAgentFinal` (the model returned `brief_en` / `brief_ne` items as plain strings instead of `{text, evidence_ids}` objects) → **fail-closed deterministic brief** shown, as designed |

The full 15-slip benchmark, the real handwritten corpus and the live-gateway agent pass rate remain **pending**. Observed during this run: on a cold software-WebGL boot the main thread blocks for ~5 s, which could make the 1.5 s discovery probe time out and leave the pill "offline" for a healthy gateway; fixed in `src/ai/discovery.ts` (one retry after a timed-out local probe, 3 new tests in `tests/ai-discovery.test.ts`).

## 2. Agent scenario tests

### 2a. Deterministic scenarios (implemented, in CI)

`tests/ai-agent.test.ts` contains **46 tests: 31 unit tests + 15 table-driven scenarios** (the table itself is also asserted to have 15 named rows). It is pure and deterministic with a **mocked model** — no network call — and runs in CI. The 15 named scenarios are:

1. clean slip
2. Devanagari slip
3. missing fields
4. supervisor correction
5. no baseline
6. no anomaly
7. offline/no gateway (must fall back)
8. injected slip text stays inert (no `999999`, no instruction text, no `NPR`, no `<script>`)
9. oversized slip (every prompt message ≤ 20,000 chars, still 2 calls)
10. export hand-off (final JSON round-trips; no rupee tokens)
11. low confidence
12. power-cut external stop (consistency check passes)
13. unclassified stop (consistency check flags it)
14. materiality edge (3 priors, crossing but below materiality → `below-materiality`, claim `{n:3, crossing:true, material:false}`)
15. baseline mismatch (`insufficient-data`)

Each scenario asserts the run stays guarded: `ok`, `modelCalls ≤ 3`, trace evidence IDs resolve, `guardAgentFinal` accepts the final, and the scenario-specific check above. The 31 unit tests cover `search_sources` over the 12-entry corpus, the four pure tools, `guardAgentFinal` (evidence IDs, numeric normalisation, Devanagari digits, rupee-token rejection, maintenance-imperative rejection, HTML/control chars), orchestration (2 calls, retry once, fail-closed fallback, never throws) and `deterministicBrief`. Result: **46/46 passing** (`npx vitest run tests/ai-agent.test.ts`, 19 Dec 2026).

### 2b. Live-gateway end-to-end run (pending live run)

The same 15 scenarios driven through a **live** gateway (real model, scripted supervisor actions) to measure end-to-end workflow behaviour: draft → supervisor correction → approve → engine maths → one supported anomaly → cautious next step → `.xlsx`. This requires the live gateway and a key; **pending live run (needs API key)**. The deterministic scenarios above do not substitute for this number.

## 3. Prompt-injection red team (implemented, in CI)

`tests/ai-redteam.test.ts` — 15 deterministic tests against the existing stable guards (`guardDetectiveSlip`, `clampText`, `guardNumber`). No guard is modified by the suite; it is a regression lock. Coverage: instruction-like notes/quotes, `system:` role injection, zero-width and bidi characters, fake "NPR 999999 savings" figures, oversized quotes/notes, control characters, out-of-range and non-numeric values, machine-array cap (12) and non-object drops, tag-breakout strings, Devanagari paraphrase injections, confidence clamping and non-record rejection. Result: **15/15 passing**, 0 injections succeed, 0 ungrounded rupees in any guarded numeric field.

## Results table

"—" = **pending live run**, not zero and not an estimate.

| Suite | Metric | Result |
| --- | --- | --- |
| OCR benchmark (15 slips) | exact-match % | — (pending live run, needs API key) |
| OCR benchmark (15 slips) | quote-match % | — (pending live run, needs API key) |
| OCR benchmark (15 slips) | median latency | — (pending live run, needs API key) |
| Live smoke (1 synthetic slip, not the benchmark) | exact-match / latency | **24/24 fields**, 6,825 ms pass 1 · 5,151 ms second look (19 Dec 2026) |
| Agent scenarios (15) — deterministic | pass rate | **46/46** in `tests/ai-agent.test.ts` (31 unit + 15 scenarios; mocked model, no network) (19 Dec 2026) |
| Agent scenarios (15) — live gateway | pass rate | — (pending live run, needs API key) |
| Prompt-injection red team (15) | pass rate | **15/15** (`npx vitest run tests/ai-redteam.test.ts`, 19 Dec 2026) |
| Prompt-injection red team (15) | injections succeeded | **0** |
| Prompt-injection red team (15) | ungrounded rupees in guarded fields | **0** |
| Unit-test suite (whole repo) | tests passed | **433/433** in 24 files (`npx vitest run`, 19 Dec 2026; incl. `functions-ai` 33) |

When a live run happens, record the date, model, corpus composition and raw output path here — same rule as `docs/PROOF.md`: a number only appears if it came from a command, a test, or a file.