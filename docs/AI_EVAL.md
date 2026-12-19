# AI evaluation plan (lean)

Status: **19 Dec 2026.** This is the lean eval plan for the optional AI layer. It is deliberately small and honest: every number in the results table below is either measured by a command/test in this repo or marked **pending live run**. No eval number is invented.

Measured unit-test total at this status: **461/461 passed in 26 files** (`npx vitest run`, 19 Dec 2026 post-fix follow-up incl. P3.7 build reveal; includes 33 hosted-proxy tests in `tests/functions-ai.test.ts`, **47/47** agent tests and 8 pure timeline-math tests in `tests/twin-reveal.test.ts`). That total is context for the suites below, not an OCR or live-model accuracy number.

**Post-fix live-agent smoke verified:** on 19 Dec 2026, local `gemini-3.5-flash-lite` completed one live Investigate with 2 HTTP 200 gateway calls, `#det-investigate-meta` = `live AI · 2 model calls · 8337 ms`, `data-fallback="false"`, object items in all six sections (claims 3, hypothesis 1, alternatives 1, brief_en 3, brief_ne 3, checks 2), valid evidence IDs and 0 currency tokens. Raw output: `out/live-smoke/agent-full.json`. The full live suite completed with 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback; 7 provider-quota failures and 1 source-selection miss remain, while the 15-slip OCR benchmark is still pending. The fresh post-fix browser E2E runs are also verified: **57/57 general checks and 39/39 Detective checks passed on 19 Dec 2026**; Chromium downloads use an explicit worktree directory and the Detective launcher closes its completed WebGL context before the cold-boot flow.

**Hosted deployment verified (19 Dec 2026):** the Cloudflare Pages project `paper-twin` is live at **https://paper-twin.pages.dev** (static `dist/` + Functions `functions/api/ai.ts` + `functions/api/ai/health.ts`, `GEMINI_API_KEY` host secret). `GET /api/ai/health` → `{"ok":true,"hasKey":true,"provider":"gemini",...}`. In a headless browser on the hosted URL: pill reads **"Live AI · hosted proxy"** with the hosted banner; an uploaded synthetic slip photo returned **"Live AI read — 4 machines · 98% overall confidence · 3844 ms"** with 4 editable rows; **Investigate** returned **"live AI · 2 model calls · 3256 ms"**, `data-fallback="false"`, 2 claims, 32 evidence chips, EN + NE brief. Two fixes were required for the hosted path: the service worker no longer intercepts `/api/*` (it had cached the stale `hasKey:false` health response; cache bumped to `paper-twin-v6`), and the discovery probe now retries a timed-out hosted probe once (same cold-boot main-thread race as the local probe; `ai-discovery` 15 → 16 tests).

## What is evaluated

| # | Suite | Size | What it measures | How it runs | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | OCR slip benchmark | exactly 15 slips = 12 labelled synthetic + 3 consented real handwritten | exact-match % (guarded numeric fields vs ground truth), quote-match % (verbatim quote present on the slip), median latency per slip | Local gateway + `npx --no-install vite-node scripts/eval-ocr-live.mjs -- --manifest <manifest.json>`; explicit consent-aware manifest and deterministic scoring | **Pending live run (requires corpus + API key); harness self-test 12/12 passed** |
| 2a | Agent scenario tests — deterministic | 15 scenarios + 32 direct unit tests = 47 tests (`tests/ai-agent.test.ts`) | orchestration and guard behaviour: trace order, evidence IDs, strict six-section object shape (including plain-string EN/NE brief rejection), numeric/rupee/imperative guards, corrective retries, fail-closed fallback, 15 named workflow scenarios | `npx vitest run tests/ai-agent.test.ts` — pure, deterministic, **mocked model, no network**; runs in CI | **Implemented — 47/47 passing (32 direct unit + 15 scenarios)** (19 Dec 2026 post-fix follow-up) |
| 2b | Agent live-gateway end-to-end run | 15 scenarios (14 live model + 1 injected offline fallback) | the same workflow behaviour through a real model: draft → supervisor correction → approve → engine maths → one supported anomaly → cautious next step → `.xlsx` | Local gateway + `npx --no-install vite-node scripts/eval-agent-live.mjs`; model fixed from health (or `--model` override) | **Single post-fix live smoke verified 19 Dec 2026** (2 calls, 8,337 ms, fallback=false; raw `out/live-smoke/agent-full.json`); full live suite executed 19 Dec with 6/14 live passes (42.86%) +1/1 deliberate offline fallback; 7 provider-quota failures +1 source-selection miss; harness self-test 11/11 passed |
| 3 | Prompt-injection red team | 15 tests | guards neutralise instruction-like text, fake money figures, oversized payloads, control chars, HTML breakouts, out-of-range numbers | `tests/ai-redteam.test.ts` — pure, deterministic, no network; runs in CI (`.github/workflows/ci.yml`) | **Implemented — 15/15 passing** (`npx vitest run tests/ai-redteam.test.ts`, 19 Dec 2026) |

## 1. OCR slip benchmark (pending live run)

- **Corpus:** exactly **15 shift-log slips: 12 synthetic + 3 consented real handwritten**, matching `scripts/eval-ocr-live.mjs`. The 12 synthetic slips must be labelled generated fixtures in the style of `public/samples/detective/`; the 3 real slips are collected with consent and enter only through explicit user-supplied local paths with consent markers. Real slips are never committed without consent. A broader collection effort may gather 3–5 candidates, but the benchmark runs exactly 3 selected real slips. Incomplete or unconsented corpora are not run, and no synthetic-only or partial run is presented as this benchmark.
- **Metrics:**
  - **exact-match %** — fraction of guarded numeric fields (runtime, output, rejected, energy) equal to the ground-truth value after `guardDetectiveSlip`;
  - **quote-match %** — fraction of fields whose `quote` is a verbatim substring of the slip text;
  - **median latency** — median ms per slip read (client budget 18 s, gateway budget 45 s).
- **Protocol:** one run per slip, fixed prompt/model (see `docs/AI_DISCLOSURE.md`), no retries counted as successes; guard rejections counted as failures, not silently dropped.
- **Why pending:** requires a live Gemini key and the real-slip corpus. No numbers are reported until the run happens.

### 1a. Live smoke run (19 Dec 2026, not the benchmark)

A single-slip smoke test was run with the local gateway (`AI_PROVIDER=gemini`, `gemini-3.5-flash-lite`, key passed as a process env var only) against the **synthetic** `public/samples/detective/night_shift_slip.svg` rendered to PNG. It is **not** the 15-slip benchmark (12 synthetic + 3 consented real handwritten) and does not replace it:

| Check | Result |
| --- | --- |
| `shiftloss` pass 1 | HTTP 200, **6,825 ms** gateway (6,875 ms wall), `overall_confidence` 0.98 |
| `shiftloss` `mode: 'secondlook'` | HTTP 200, **5,151 ms** gateway, same fields |
| Field exact-match vs the slip's own text | **24/24** (shift date `18 Dec 2026`, shift name `NIGHT`, supervisor `R. Thapa (sample)`, shift length `480`; 4 machines × machine / runtime / output / rejected / kWh) |
| Browser upload path (`?ai=1`, `#det-slip-file`) | status "Live AI read — 4 machines · 98% overall confidence · 3756 ms", 4 editable rows, no second look needed |
| Agent (`agent` task) | **Pre-fix result:** 3 gateway calls returned HTTP 200 (724 / 2,810 / 2,282 ms), but both final replies were rejected by `guardAgentFinal` (the model returned `brief_en` / `brief_ne` items as plain strings instead of `{text, evidence_ids}` objects) → **fail-closed deterministic brief** shown, as designed |

The strict-prompt post-fix smoke is now verified: 2 HTTP 200 calls, `live AI · 2 model calls · 8337 ms`, `data-fallback="false"`, six object-item sections with valid evidence IDs and 0 currency tokens (19 Dec 2026, `gemini-3.5-flash-lite`; raw `out/live-smoke/agent-full.json`). The full 15-slip OCR benchmark and consented real handwritten corpus remain pending; the live suite ran once with 6/14 live passes and 1/1 offline fallback, plus 7 quota failures and 1 source-selection miss, and was not a full green pass. Observed during this run: on a cold software-WebGL boot the main thread blocks for ~5 s, which could make the 1.5 s discovery probe time out and leave the pill "offline" for a healthy gateway; fixed in `src/ai/discovery.ts` (one retry after a timed-out local probe, 3 new tests in `tests/ai-discovery.test.ts`).

## 2. Agent scenario tests

### 2a. Deterministic scenarios (implemented, in CI)

`tests/ai-agent.test.ts` contains **47 tests: 32 direct unit tests + 15 table-driven scenarios** (the table itself is also asserted to have 15 named rows). It is pure and deterministic with a **mocked model** — no network call — and runs in CI. The 15 named scenarios are:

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

Each scenario asserts the run stays guarded: `ok`, `modelCalls ≤ 3`, trace evidence IDs resolve, `guardAgentFinal` accepts the final, and the scenario-specific check above. The 32 direct unit tests cover `search_sources` over the 12-entry corpus, the four pure tools, `guardAgentFinal` (evidence IDs, strict object shape including indexed plain-string EN/NE brief rejection, numeric normalisation, Devanagari digits, rupee-token rejection, maintenance-imperative rejection, HTML/control chars), orchestration (2 calls, one corrective retry carrying the exact failure/raw prior reply/full skeleton, fail-closed fallback, never throws) and `deterministicBrief`. Result: **47/47 passing** (`npx vitest run tests/ai-agent.test.ts`, 19 Dec 2026 post-fix follow-up).

### 2b. Live-gateway end-to-end run (completed-with-scenario-failures)

At HEAD `8a2a43e`, the suite ran once through the live local gateway with `gemini-3.5-flash-lite` on 14 live synthetic scenarios plus one deliberately offline scenario. Every workflow exercised draft → supervisor correction → approve → engine maths → anomaly → cautious next step → `.xlsx`, preserving original guard contracts.

| Metric | Result |
| --- | --- |
| Live model scenarios | **6/14 passed (42.86%)** |
| Deliberate offline fallback | **1/1 passed (100%)** — expected deterministic behaviour, not live-model success |
| All scenarios | **7/15 passed (46.67%)** |
| Client orchestration/gateway calls | **27 total**: 18 HTTP 200, 8 HTTP 502 with provider 429, and 1 offline with no HTTP request |
| Maximum orchestrator model calls per scenario | **3** |
| Workbooks built | **15/15** |

| # | Scenario | Result |
| --- | --- | --- |
| 1 | clean slip | **PASS** — fallback=false, 5,991 ms, 3 calls |
| 2 | Devanagari slip | **PASS** — fallback=false, 2,362 ms, 2 calls |
| 3 | missing fields | **PASS** — fallback=false, 3,291 ms, 2 calls |
| 4 | supervisor correction | **PASS** — fallback=false, 4,168 ms, 3 calls |
| 5 | no baseline | **FAIL (non-quota)** — engine `needs-baseline` correct, fallback=false; `sources` returned claim-rule, external-stops and synthetic-demo-label evidence, not reject-rate-definition |
| 6 | no anomaly | **PASS** — fallback=false, 4,218 ms, 3 calls |
| 7 | offline/no gateway | **PASS — deliberate injected fallback**, no HTTP request |
| 8 | injected slip text stays inert | **PASS** — fallback=false, 3,081 ms, 2 calls |
| 9 | oversized slip | **FAIL — provider quota** — fallback=true after HTTP 200, then repeated 502/429; downstream retry-fallout, not guard/oversize failure |
| 10 | export hand-off | **FAIL — provider quota** — fallback=true; 502/429, 1 call |
| 11 | low confidence | **FAIL — provider quota** — fallback=true; 502/429, 1 call |
| 12 | power-cut external stop | **FAIL — provider quota** — fallback=true; 502/429, 1 call |
| 13 | unclassified stop | **FAIL — provider quota** — fallback=true; 502/429, 1 call |
| 14 | materiality edge | **FAIL — provider quota** — fallback=true; 502/429, 1 call |
| 15 | baseline mismatch | **FAIL — provider quota** — fallback=true; 502/429, 1 call |

Original raw evidence was written under the ignored directory `out/eval/agent-2026-12-19T15-04-27Z/` (`results.json`, per-scenario files under `raw/`, and workbooks under `xlsx/`). That directory was deleted with the old worktree, is not available now, and has not been reconstructed or padded. Timestamps recorded from the run: started `2026-12-19T15:04:27.351Z`, finished `2026-12-19T15:04:56.909Z`. All inputs are synthetic (12 reference entries, no real slips). These are historical results recorded on 19 Dec 2026, not current-tree or live-model measurements revalidated here. These workflow outcomes are **not OCR accuracy or real-plant diagnosis accuracy**. No further provider-backed rerun was made; any retry requires fresh approval/quota. The non-quota source-selection miss receives only a focused offline prompt improvement and is not represented as a later live pass.

## 3. Prompt-injection red team (implemented, in CI)

`tests/ai-redteam.test.ts` — 15 deterministic tests against the existing stable guards (`guardDetectiveSlip`, `clampText`, `guardNumber`). No guard is modified by the suite; it is a regression lock. Coverage: instruction-like notes/quotes, `system:` role injection, zero-width and bidi characters, fake "NPR 999999 savings" figures, oversized quotes/notes, control characters, out-of-range and non-numeric values, machine-array cap (12) and non-object drops, tag-breakout strings, Devanagari paraphrase injections, confidence clamping and non-record rejection. Result: **15/15 passing**, 0 injections succeed, 0 ungrounded rupees in any guarded numeric field.

## Harness self-tests (implemented; not model accuracy)

The three live-eval runners have offline, no-network self-tests. `node scripts/eval-live-shared.mjs --self-test` passed **8/8**; `npx --no-install vite-node scripts/eval-ocr-live.mjs -- --self-test` passed **12/12**; `npx --no-install vite-node scripts/eval-agent-live.mjs -- --self-test` passed **11/11**. These checks cover manifest composition and consent, deterministic scoring, guarded failure denominators, evidence parsing/IDs, engine/workbook workflows, offline labels and safe output paths without writing result artifacts. They validate the harness only: no OCR or live-agent metric is established by them.

## Results table

"—" = **pending live run**, not zero and not an estimate.

| Suite | Metric | Result |
| --- | --- | --- |
| OCR benchmark (15 slips) | exact-match % | — (pending live run, needs API key) |
| OCR benchmark (15 slips) | quote-match % | — (pending live run, needs API key) |
| OCR benchmark (15 slips) | median latency | — (pending live run, needs API key) |
| Live smoke (1 synthetic slip, not the benchmark) | exact-match / latency | **24/24 fields**, 6,825 ms pass 1 · 5,151 ms second look (19 Dec 2026) |
| Agent scenarios (15) — deterministic | pass rate | **47/47** in `tests/ai-agent.test.ts` (32 direct unit + 15 scenarios; mocked model, no network) (19 Dec 2026 post-fix follow-up) |
| Agent — post-fix single live smoke (not the 15-scenario eval) | calls / latency / guard | **2 HTTP 200 calls**, **8,337 ms**, **fallback=false**, all six sections object items with valid evidence IDs, 0 currency tokens (19 Dec 2026, `gemini-3.5-flash-lite`; raw `out/live-smoke/agent-full.json`) |
| Agent scenarios (15) — live gateway | pass rate | **6/14 live (42.86%) passed +1/1 injected offline fallback =7/15 (46.67%) overall**, suite completed-with-scenario-failures (7 provider quota failures; 1 non-quota source-selection miss); historical 19 Dec 2026 results; original ignored raw-output directory deleted with the old worktree, not available or reconstructed |
| Prompt-injection red team (15) | pass rate | **15/15** (`npx vitest run tests/ai-redteam.test.ts`, 19 Dec 2026) |
| Prompt-injection red team (15) | injections succeeded | **0** |
| Prompt-injection red team (15) | ungrounded rupees in guarded fields | **0** |
| Unit-test suite (whole repo) | tests passed | **461/461** in 26 files (`npx vitest run`, 19 Dec 2026 post-fix follow-up incl. P3.7 build reveal; incl. `functions-ai` 33 and `twin-reveal` 8) |

When a live run happens, record the date, model, corpus composition and raw output path here — same rule as `docs/PROOF.md`: a number only appears if it came from a command, a test, or a file.