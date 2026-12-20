# Paper Twin

**Shift-loss review assistant for paper-run factories.** Photograph a paper shift log → AI reads it into a draft with confidence and quoted paper text (second look when handwritten or degraded) → supervisor corrects and approves → deterministic cost maths, one supported anomaly and a cautious next step → evidence-bound investigation brief (English + Nepali) → next-shift recurrence card → Excel packet with live formulas.

Catalyst 2026 · Biratnagar · Track: AI Agents and Workflow Automation · Niche 2C (Research & decision assistants) · Team **JOBLESS**

## For judges — 60 seconds

- **Live demo:** https://paper-twin.pages.dev — opens on **01 Capture**. Works offline after first load; live AI is optional (pill reads "Live AI · hosted proxy").
- **Shortest path:** **Use synthetic sample slip (night shift)** → **Approve values for calculation** → **Load example inputs (labelled)** → **Investigate with AI** → **04 Workbook** → **Download .xlsx workbook** → open in Excel, edit `Data!T7` (tariff), watch it recalculate.
- **What is real:** offline PWA, deterministic engine, 5-sheet workbook (956 live formulas, 31/31 checks, Excel 16.0 parity 4/4), 461 unit tests, 57 + 39 browser checks, optional AI slip reader + evidence-bound agent.
- **What is modelled:** every plant and NPR figure is a sample; no customer and no signed pilot. "Biratnagar Works" is an illustrative composite.
- **Deeper proof:** [docs/PROOF.md](docs/PROOF.md) · **claims:** [docs/CLAIMS.md](docs/CLAIMS.md) · **AI use:** [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md) · **architecture:** [below](#architecture).

## What it does

- **01 Capture — Shift loss check (hero flow).** Photo of a shift log (or the labelled synthetic sample), or **typed / pasted shift figures** (`#det-text-input` → `#det-text-read`: deterministic offline parser in `src/detective/textparse.ts`, no model call, unknown fields stay unknown, same unapproved draft) → editable draft with per-field confidence + verbatim quotes → **Approve values for calculation** → deterministic engine computes reject rate, downtime and losses, prints the formulas line by line, and surfaces one supported anomaly against an explicit baseline under the claim rule (n≥3 rolling-median priors + crossing + materiality) → one cautious investigation step → affected machine on the 16×16 factory map → confirmed-shift `.xlsx` with live Excel formulas. Cost-model truth: per-machine stops (controllable priced; power cut / planned shown never priced; unclassified unpriced and blocks approval), an NEA bill helper labelled "average tariff from last NEA bill (not marginal; excludes ToD bands + demand charge)", an edit audit trail, a claim-rule line (n / crossing / material), quote-tier badges (`verified` / `two-pass agreed` / `pass-1 only` / `unverified`) and a second look when the slip looks handwritten or degraded (agree → accept; disagree → value blanked + `needs_supervisor` + one Nepali question). A floor-sketch scanner (photo → 16×16 grid → 3D twin) lives on a second tab.
- **Investigate.** `#det-investigate` runs a 2-turn evidence-bound agent (optional model; max 2 model calls + 1 retry) over pure read-only tools (`compare_baseline`, `check_consistency`, `search_sources` over the 12-entry `public/knowledge/plant_sources.json`, `what_if`). It shows a trace timeline (Check → Compare → Sources → What-if), claims / hypothesis / alternatives / checks with evidence chips, an English + Nepali brief, what-if chips and latency/model-call meta. Every item needs ≥1 valid evidence ID; the numeric guard normalises Devanagari digits/commas/%/NPR/रु/Rs and rejects any rupee token, ungrounded number or maintenance imperative. Turn 2 requires all six sections (`claims`, `hypothesis`, `alternatives`, `brief_en`, `brief_ne`, `checks`) as arrays of `{text, evidence_ids}` objects—plain-string EN/NE items are invalid. Its single corrective retry includes the exact `turn2.failure` (including `guardAgentFinal` reasons), the raw prior reply and the full JSON skeleton; the guard stays strict/fail-closed, with at most 3 orchestrator model calls and no public contract change. Offline or on any model failure it fails closed to a deterministic brief built from engine facts (no network call).
- **Next shift (return loop).** Confirmed shifts can be saved to a local ledger (`pt.detective.history.v1`, on this device only; `synthetic-demo` eligible, `plant-a` only with consent, `user-upload` permanently read-through). `#det-next-shift` loads the synthetic 5th shift and shows the recurrence verdict (Recurred / Improved / Not enough data / metric recheck — cost unknown / Crossed — below materiality), a bilingual EN/NE next-shift card (copy + print), and export/import of history JSON.
- **02 Twin.** 3D factory floor (Three.js): orbit / walk, Natural / Risk / Burn lenses, cutaway, worst-offender HUD with one-click fix, rail tour, 16×16 floor-plan editor, DDA raycast view; opening the twin plays a 6.5 s cinematic build reveal (replayable via **Replay build**, skippable with click/Esc, reduced-motion aware).
- **03 What-If.** Merge a messy shift log (CSV / TSV / pasted / `.xlsx`), cost-model playbook with ranked savings, scenario shocks, stress test, fix & compare.
- **04 Workbook.** Live view of the 5-sheet Excel model (Read Me · Dashboard · Data · Map · Path) with formula tracing, parity and recalc proof, then export `.xlsx` (956 live formulas, 31 checks, no macros).
- **Optional AI transport.** A local gateway (`server/ai-proxy.mjs`; `AI_PROVIDER=openai|gemini|groq`) or a same-origin Cloudflare Pages Function (`functions/api/ai.ts`, Gemini 3.5 Flash Lite, `GEMINI_API_KEY` host secret — **deployed at https://paper-twin.pages.dev**). The client discovers the endpoint at boot (`discoverAiEndpoint()`; pill `#det-ai-mode`: "Live AI · hosted proxy" / "Live AI · local gateway" / "AI offline · deterministic mode"); `?ai=1` still selects the local gateway. With no endpoint the app is fully offline and deterministic.

## Architecture

One browser app — no database, no server needed for the core. The deterministic engine owns every number; AI is an optional, guarded transport that fails closed.

```text
┌───────────────────────────── Browser (offline-capable PWA) ──────────────────────────────┐
│   index.html → src/main.ts          state, wiring, hotkeys                               │
│     ├─ shell.ts                     page frame, top bar, 4 stage tabs                    │
│     ├─ 01 Capture   ui/detective.ts                                                      │
│     │     ├─ detective/engine.ts    deterministic costs, claim rule, anomaly, suggestion │
│     │     ├─ detective/textparse.ts typed-slip parser (Devanagari digits, no model)      │
│     │     ├─ detective/history.ts   localStorage ledger + rolling median                 │
│     │     ├─ detective/followup.ts  recurrence verdict + EN/NE next-shift card           │
│     │     └─ detective/xlsx.ts      confirmed-shift .xlsx with live formulas             │
│     ├─ 02 Twin      capture.ts → compiler.ts → twin.ts (Three.js)                        │
│     │     └─ scene/*, rail.ts, dda.ts, twin-images.ts                                    │
│     ├─ 03 Shift     csv.ts / import.ts → ui/shift-lab.ts                                 │
│     ├─ 04 Workbook  export.ts + formula-eval.ts + template.ts (golden-template patcher)  │
│   public/sw.js   service worker: cache paper-twin-v6, /api/* never intercepted           │
└──────────────────────────────────────────────────────────────────────────────────────────┘
                     │ only when the optional AI layer is used
                     ▼
  Hosted   functions/api/ai.ts     Cloudflare Pages Function → Gemini 3.5 Flash Lite
                                   tasks: shiftloss (incl. secondlook) · agent
  Local    server/ai-proxy.mjs     127.0.0.1:8787, ?ai=1 → OpenAI | Gemini | Groq
  Neither                          offline deterministic mode — no model call
```

**Data flow, one line per stage**

- **01 Capture (Shift Loss Detective):** photo / typed text → optional AI `shiftloss` read (second look when handwritten or low confidence) → guarded draft → supervisor approves → `engine.ts` computes costs and one supported anomaly → optional 2-turn `agent` brief → ledger → next-shift card → confirmed-shift `.xlsx`.
- **02 Twin:** sketch photo → `capture.ts` (homography, 16×16 classification) → `compiler.ts` → `Cartridge` → Three.js floor, lenses, rail, build reveal.
- **03 Shift & What-If:** messy CSV / TSV / pasted rows / `.xlsx` → `csv.ts` / `import.ts` → `mergeCsv` → priced losses, shocks, Fix & Compare.
- **04 Workbook:** `buildXlsx()` opens `templates/golden-template.xlsx` with JSZip, patches inputs and cached values, strips the calc chain, runs 31 checks → parity + recalc proofs → `.xlsx` download.

## Run

Node 20+.

```powershell
npm install
npm run dev                        # http://127.0.0.1:5173
npm run build && npm run preview   # http://127.0.0.1:4173
npm test                           # vitest suite: 461 tests in 26 files (engine, export/parity, capture, detective, hosted proxy Function, AI guards + red-team + agent, twin build-reveal timeline)
npm run e2e                        # 57 checks; needs preview running + Chrome (CHROME_PATH)
node scripts/e2e-detective.mjs     # 39 Shift Loss Detective workflow checks (needs preview + Chrome)
node scripts/ai-perf.mjs           # bundle budget check (entry ≤180 kB, total initial JS+CSS ≤360 kB gzip)
```

Optional AI gateway (shift-log photo reading + investigation):

```powershell
$env:AI_PROVIDER='gemini'; $env:GEMINI_API_KEY='...'; npm run ai
# open http://127.0.0.1:4173/?ai=1
```

Environment variables (optional AI only; never commit a key): `AI_PROVIDER=openai|gemini|groq` (local gateway default `openai`), `GEMINI_API_KEY` / `OPENAI_API_KEY` / `GROQ_API_KEY`, optional `AI_TEXT_MODEL` / `AI_VISION_MODEL`; see `.env.example` and [docs/AI_SETUP.md](docs/AI_SETUP.md). Hosted: `GEMINI_API_KEY` is a Cloudflare Pages secret, never in the browser.

Without a reachable gateway the app is fully offline and deterministic; an uploaded photo is not read (it says so) and the labelled synthetic sample or hand entry works. A hosted proxy (`functions/api/ai.ts`, `POST /api/ai`, `GET /api/ai/health`) is deployed at **https://paper-twin.pages.dev** and the client discovers it automatically at boot (`docs/AI_SETUP.md`).

## Hosted demo

Live URL: **https://paper-twin.pages.dev** — Cloudflare Pages project `paper-twin` (static `dist/` + Functions `functions/api/ai.ts`, `functions/api/ai/health.ts`; `GEMINI_API_KEY` host secret set). Deployed 19 Dec 2026. Run locally with `npm run demo` (build + preview on `http://127.0.0.1:4173`).

## CI

`.github/workflows/ci.yml` runs on push / PR to `main`: `npm ci` → `tsc --noEmit` → `vitest run` (incl. the AI red-team suite) → `npm run build` → `node scripts/check-ai-secrets.mjs`. No Excel/LibreOffice steps in CI; those proofs are recorded locally in [docs/PROOF.md](docs/PROOF.md).

## Layout

| Path | What |
|---|---|
| `src/detective/` | deterministic engine, types, 2-sheet live-formula `.xlsx` writer, local history ledger (`history.ts`), follow-up recurrence verdict + bilingual next-shift card (`followup.ts`) |
| `src/ui/` | detective panel, slip reader, triage, workbook view, twin view, grid canvas |
| `src/ai/` | optional AI client, guards, second-look slip reader (`shiftloss.ts`), 2-turn investigation agent (`agent.ts`), endpoint discovery (`discovery.ts`), local gateway client |
| `server/ai-proxy.mjs` | optional local AI gateway (`AI_PROVIDER=openai|gemini|groq`) |
| `functions/api/ai.ts`, `functions/api/ai/health.ts` | hosted Cloudflare Pages Function proxy (`POST /api/ai` tasks `shiftloss` incl. `mode:'secondlook'` + `agent`; `GET /api/ai/health`; `GEMINI_API_KEY` host secret) — **deployed at https://paper-twin.pages.dev** |
| `public/knowledge/plant_sources.json` | 12-entry plant reference corpus for the agent's `search_sources` tool (no URLs, no rupee tokens) |
| `public/samples/detective/` | synthetic labelled detective fixtures: night sample, 3 rolling-median night baselines, next-night shift + slip SVGs (see its `README.md`) |
| `src/scene/`, `src/twin.ts`, `src/rail.ts` | 3D twin |
| `src/export.ts`, `templates/` | 5-sheet Excel export (golden-template patcher) |
| `src/capture.ts`, `src/dda.ts`, `src/compiler.ts` | sketch rectification, DDA raycast, floor compilation |
| `tests/` | vitest suite — 461 tests in 26 files: engine, export/parity, capture, detective (`detective` 26, `detective-xlsx` 21, `detective-history` 35, `detective-followup` 28), hosted proxy Function (`functions-ai.test.ts` 33: `/api/ai` + `/api/ai/health`, origin allowlist, body caps, retries, key redaction, rate limit), AI guards + 15-test prompt-injection red-team (`ai-redteam.test.ts`), `ai-agent.test.ts` 47 (32 direct unit + 15 scenarios), `ai-shiftloss.test.ts` 37, discovery 16, typed slip parser (`textparse.test.ts` 18), twin build-reveal timeline math (`twin-reveal.test.ts` 8) |
| `scripts/` | e2e checks (`e2e.mjs` 57, `e2e-detective.mjs` 39), bundle budget (`ai-perf.mjs`), sample generators, Excel verification |
| `docs/` | AI setup/security, sources, proof, runbook, eval plan, claims register |

## Docs

| Doc | What it covers |
|---|---|
| [docs/PROOF.md](docs/PROOF.md) | Measured evidence: gate numbers, Excel COM parity, hosted deploy, compile time |
| [docs/CLAIMS.md](docs/CLAIMS.md) | What is and is not claimed (modelled vs measured, claim rule, stops, second look) |
| [docs/AI_EVAL.md](docs/AI_EVAL.md) | Eval results incl. failures: OCR smoke, 15 agent scenarios, red-team, harness self-tests |
| [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md) | Coding tools, runtime models, key rotation record |
| [docs/AI_SETUP.md](docs/AI_SETUP.md) | Hosted proxy + local gateway setup, provider matrix, limits |
| [docs/AI.md](docs/AI.md) | Optional AI layer architecture, guards, tasks |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Offline/PWA test, install, troubleshooting, CI gate |
| [docs/PROVENANCE.md](docs/PROVENANCE.md) | Repo origin, import boundary, organiser ruling status |
| [docs/SOURCES.md](docs/SOURCES.md) | Every assumption and citation (tariff, margin, downtime) |
| [docs/EXCEL_BRIDGE.md](docs/EXCEL_BRIDGE.md) | Optional local Excel COM bridge |
| [demo-kit/QA.md](demo-kit/QA.md) | 12 hardest judge questions, honest answers |

## Honesty notes

- Every plant is a sample. The detective fixtures in `public/samples/detective/` are synthetic and labelled; figures such as NPR +4,249.8 (night shift vs 3-baseline rolling median) and NPR +4,395.3 (next-night recurrence card) are modelled on labelled example inputs — not measured savings.
- AI reads the draft and proposes investigation prose only. All money calculations are deterministic (`src/detective/engine.ts`), and the numbers on screen come from the engine. The agent's numeric guard rejects rupee tokens, ungrounded numbers and maintenance imperatives; its deterministic fallback needs no network.
- A separate post-fix live-agent smoke is measured and passed: 2 model calls, **8,337 ms**, fallback=false, all six sections as evidence-cited object items, 0 currency tokens (`docs/AI_EVAL.md`, raw `out/live-smoke/agent-full.json`). The 15-slip OCR benchmark remains pending. The live-agent suite executed once and produced 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback; the remaining 7 provider-quota failures and 1 source-selection miss are not green. The deterministic agent suite is **47/47** (32 direct unit tests + 15 scenarios, mocked model, no network), and the 15-test red-team suite is implemented and passing; the single smoke and the completed live run with scenario failures do not establish a full-suite pass or diagnostic accuracy.
- The hosted proxy is deployed at **https://paper-twin.pages.dev** (Cloudflare Pages; `GEMINI_API_KEY` host secret); verified live 19 Dec 2026 — pill `Live AI · hosted proxy`, hosted slip read (4 machines · 98 %), hosted Investigate (2 calls · 3,256 ms · `fallback=false`, EN + NE). The history ledger is stored on this device only (localStorage); `user-upload` shifts are never stored as baselines.
- No API keys in the repo. See [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md), [docs/PROVENANCE.md](docs/PROVENANCE.md), [docs/CLAIMS.md](docs/CLAIMS.md) (what is and is not claimed) and [docs/AI_EVAL.md](docs/AI_EVAL.md) (eval plan; live OCR remains pending; the live-agent suite completed with scenario failures, summarized above).

## Team

| Member | GitHub |
|---|---|
| raylixxd | [@raylixxd](https://github.com/raylixxd) |
| cotiyz | [@cotiyz](https://github.com/cotiyz) |
| sanskar006 | [@sanskar006](https://github.com/sanskar006) |
| yaganand | [@yaganand](https://github.com/yaganand) |
