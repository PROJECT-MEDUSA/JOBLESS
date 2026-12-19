# Paper Twin

**Shift-loss review assistant for paper-run factories.** Photograph a paper shift log → AI reads it into a draft with confidence and quoted paper text → supervisor corrects and approves → deterministic cost maths, one supported anomaly and a cautious next step → Excel packet.

Catalyst 2026 · Biratnagar · Track: AI Agents and Workflow Automation · Niche 2C (Research & decision assistants) · Team **JOBLESS**

## What it does

- **01 Capture — Shift loss check.** Photo of a shift log (or the labelled synthetic sample) → editable draft with per-field confidence + verbatim quotes → **Approve numbers** → deterministic engine computes reject rate, downtime and losses, prints the formulas line by line, and surfaces one supported anomaly against an explicit baseline → one cautious investigation step → affected machine on the 16×16 factory map → confirmed-shift `.xlsx`. A floor-sketch scanner (photo → 16×16 grid → 3D twin) lives on a second tab.
- **02 Twin.** 3D factory floor (Three.js): orbit / walk, Natural / Risk / Burn lenses, cutaway, worst-offender HUD with one-click fix, rail tour, 16×16 floor-plan editor, DDA raycast view.
- **03 What-If.** Merge a messy shift log (CSV / TSV / pasted / `.xlsx`), cost-model playbook with ranked savings, scenario shocks, stress test, fix & compare.
- **04 Workbook.** Live view of the 5-sheet Excel model (Read Me · Dashboard · Data · Map · Path) with formula tracing, parity and recalc proof, then export `.xlsx` (956 live formulas, 31 checks, no macros).

## Run

Node 20+.

```powershell
npm install
npm run dev                        # http://127.0.0.1:5173
npm run build && npm run preview   # http://127.0.0.1:4173
npm test                           # vitest suite (engine, export/parity, capture, AI guards + red-team)
npm run e2e                        # needs preview running + Chrome (CHROME_PATH)
node scripts/e2e-detective.mjs     # detective workflow checks
```

Optional AI gateway (shift-log photo reading + investigation):

```powershell
$env:AI_PROVIDER='gemini'; $env:GEMINI_API_KEY='...'; npm run ai
# open http://127.0.0.1:4173/?ai=1
```

Without the gateway the app is fully offline and deterministic; an uploaded photo is not read (it says so) and the labelled sample or hand entry works.

## Hosted demo

Live URL: **pending deploy** — (record the hosted demo URL here once deployed). Until then, run locally with `npm run demo` (build + preview on `http://127.0.0.1:4173`).

## CI

`.github/workflows/ci.yml` runs on push / PR to `main`: `npm ci` → `tsc --noEmit` → `vitest run` (incl. the AI red-team suite) → `npm run build` → `node scripts/check-ai-secrets.mjs`. No Excel/LibreOffice steps in CI; those proofs are recorded locally in [docs/PROOF.md](docs/PROOF.md).

## Layout

| Path | What |
|---|---|
| `src/detective/` | deterministic engine, types, 2-sheet `.xlsx` writer |
| `src/ui/` | detective panel, slip reader, triage, workbook view, twin view, grid canvas |
| `src/ai/` + `server/ai-proxy.mjs` | optional AI client, guards, local gateway |
| `src/scene/`, `src/twin.ts`, `src/rail.ts` | 3D twin |
| `src/export.ts`, `templates/` | 5-sheet Excel export (golden-template patcher) |
| `src/capture.ts`, `src/dda.ts`, `src/compiler.ts` | sketch rectification, DDA raycast, floor compilation |
| `tests/` | vitest suite — engine, export/parity, capture, AI guards, and a 15-test prompt-injection red-team suite (`ai-redteam.test.ts`) |
| `scripts/` | e2e checks, sample generators, Excel verification |
| `docs/` | AI setup/security, sources, proof, runbook |

## Honesty notes

- Every plant is a sample. The detective fixtures in `public/samples/detective/` are synthetic and labelled; figures such as NPR +4,249.8 are modelled on labelled example inputs — not measured savings.
- AI reads the draft and proposes prose only. All money calculations are deterministic (`src/detective/engine.ts`), and the numbers on screen come from the engine.
- No API keys in the repo. See [docs/AI_DISCLOSURE.md](docs/AI_DISCLOSURE.md), [docs/PROVENANCE.md](docs/PROVENANCE.md), [docs/CLAIMS.md](docs/CLAIMS.md) (what is and is not claimed) and [docs/AI_EVAL.md](docs/AI_EVAL.md) (eval plan; live OCR/agent numbers pending).

## Team

| Member | GitHub |
|---|---|
| raylixxd | [@raylixxd](https://github.com/raylixxd) |
