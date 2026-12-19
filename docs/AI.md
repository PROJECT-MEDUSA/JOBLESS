# Optional AI layer — architecture and guarantees

Paper Twin is **offline and deterministic by default**. This document describes an
**optional** layer that adds prose and suggestions. It is not required by any
demo, build, test or export path, and **it never changes the arithmetic**.

The authoritative setup/contract reference is [AI_SETUP.md](AI_SETUP.md). This
page explains architecture, guardrails and limits in plain language. Where the
two differ, `AI_SETUP.md` is the contract.

---

## 1. Architecture (text diagram)

```
 Browser (http://127.0.0.1:4173)
   |  src/ai/*  — thin client, no key, never throws
   |  POST { task, input }  (JSON, <= 4 MB)
   v
 Local gateway  127.0.0.1:8787   (server/ai-proxy.mjs; `npm run ai`)
   |  holds OPENAI_API_KEY from shell env or server/.env
   |  loopback-only; Origin allowlist; key never echoed/logged
   v
 OpenAI  api.openai.com  (chat completions / audio transcriptions)
```

Path of a request: a UI action calls a `src/ai/*` helper → the helper builds a
small, guarded input → `aiRequest()` POSTs to `${endpoint}/ai` → the gateway
validates it, attaches the key server-side, calls OpenAI, and returns JSON →
the helper re-checks the reply against local ground truth → the UI shows either
the AI-assisted result or the deterministic fallback.

Nothing in `src/` imports the gateway. The deterministic core
(`capture.ts → types.ts → twin.ts / ui/shift-lab.ts → export.ts`) does not call
or depend on any AI module.

---

## 2. The eight tasks and their guardrails

| Task | What it can do | Guardrail | If the guard rejects it |
| --- | --- | --- | --- |
| `logvision` | Read a handwritten shift-slip photo into typed fields (shift, per-machine entries, events) with per-field confidence and a source quote | Strict schema + ranges + confidence clamp (`guardLogVision`); the read is only a diff table — a human clicks **Apply to 3D Twin**; a failed live read says so and never substitutes a sample (cached sample slips are a separate, clearly labelled button) | "AI offline — photo not read. Use a sample slip." |
| `triage` | Propose 2–3 parameter patches from the engine's candidate list | Allowlist of 5 fields (`load`, `temp`, `scrap`, `kw`, `active`) + legal ranges (`guardTriage`); every proposal is priced by the deterministic engine (`verifyPatch`); a saving is shown only if the engine confirms a strictly lower burn, otherwise Apply is disabled | Deterministic top-3 plan labelled "Deterministic engine plan — AI offline" |
| `sketch` | Propose a 16×16 grid from the captured raster | **Validated grid:** rows/cols must be integers in 0–15, kind in `{floor, wall, machine, cold}`, no duplicate cells; reject if fewer than 4 valid cells or >25 % of entries are junk | Whole proposal rejected; deterministic capture stays authoritative |
| `explain` | Rephrase a cost answer in words | **Numeric grounding:** every number in the answer must already be in the locally built fact pack (plus documented constants `100`, `0.4`, `0.3`, `2496`, `48`, `52`); refs whitelisted to real `Data!`/`Dashboard!` cells | Locally built deterministic explanation with real cell refs |
| `playbook` | Rephrase the maintenance playbook | **Action whitelist:** an action is accepted only if it equals an engine action or shares a key token with one; rationale numbers must be grounded; expected values must be in range and within ±25 % of the engine's before-value | Engine's deterministic playbook, unchanged |
| `log` | Propose a header map for a messy shift log | **Header whitelist:** keys must be real header strings from the CSV; values must be one of the nine canonical fields; at least 3 valid columns; only the header line may be rewritten | Deterministic header mapping; candidate shown for review, not auto-merged |
| `report` | Add a prose paragraph to the one-page shift brief | **Fact-only brief:** the deterministic numbers are assembled first; AI narrative may add no figure or URL absent from the fact pack | Deterministic brief, numbers first, no AI paragraph |
| `voice` | Transcribe a short mic clip to text | Capability-gated, starts only from a user gesture, audio data URL is validated, ~6 s default clip; nothing stored | Honest error string; no other app state changes |

Common properties: every helper **never throws** and returns an envelope with
`aiUsed: false` plus a reason on any failure; `aiRequest()` times out and
resolves to a fallback on network/CORS/HTTP/JSON errors. A rejected AI answer
is a normal, visible outcome, not a crash.

The two important boundaries, stated twice because they matter:

- AI **suggests** a sketch grid; it is never written into deterministic state
  until a human accepts it.
- The slip reader only fills a diff table; nothing reaches the twin until a human
  clicks Apply. Triage only proposes patches; the saving on every card is the
  deterministic engine's `verifyPatch` result.
- AI **never** calls `applyPlaybook()`, `mergeCsv()` or `export.ts`, and never
  touches the risk/burn formula. Numbers always come from the engine first.

---

## 3. Turning it off / pointing elsewhere

Set these on `window` (e.g. in the browser console before using AI features,
or in a page script before the app boots). Both are read at call time by
`getAiConfig()` in `src/ai/types.ts`.

```js
window.__PT_AI_DISABLED__ = true;                 // disable all AI calls
window.__PT_AI_ENDPOINT__ = 'http://127.0.0.1:9000'; // different gateway origin
```

Defaults: enabled (calls attempted only when a UI invokes a task), endpoint
`http://127.0.0.1:8787`, client timeout 15 s. Setting `__PT_AI_DISABLED__ = true`
makes `aiRequest()` return a fallback without any network call. The server side
has its own controls: `PORT`, `ALLOWED_ORIGIN` and the model env vars in
`AI_SETUP.md`. Do not expose the gateway beyond loopback or loosen the origin
allowlist.

---

## 4. Fallback behaviour

- **No key:** `GET /ai/health` reports `hasKey: false`; `POST /ai` returns `503`.
  The app continues offline, unchanged.
- **No gateway running / wrong origin / offline / timeout:** `aiRequest()`
  catches the failure and returns a fallback envelope; each task helper returns
  its deterministic result with `aiUsed: false` and an `error` string.
- **Bad model output** (invalid JSON, missing fields, ungrounded number,
  disallowed action/header/ref): rejected by the guards; deterministic result
  substituted. The gateway itself retries **once** on malformed JSON before
  returning `502`.
- **Net effect:** there is no code path where an AI failure breaks capture,
  twin, shift model, workbook or export. The demo spine never depends on AI.

---

## 5. Cost and latency tips

From `AI_SETUP.md` (check current OpenAI pricing before enabling for a team):

- Defaults: **gpt-4o-mini** for text tasks, **gpt-4o** for vision (`sketch`),
  **gpt-4o-mini-transcribe** for audio. Override with the `OPENAI_*_MODEL` vars.
- All chat calls use JSON mode at `temperature: 0.2`. A malformed first reply
  triggers a second call, so worst case is about 2× the tokens of one call.
- Vision and audio cost more and are slower than text. `sketch` sends the image
  with `detail: 'low'` to bound image-token usage; `voice` is capped to a short
  clip. Prefer the text tasks for routine explanation.
- Gateway timeout is 20 s; request bodies are capped at 4 MB. Keep the fact
  pack small — it already is (≤ 40 facts).
- For a stage demo with no key, simply leave the layer off: the deterministic
  flow is the demonstration. Do not attempt a live call on stage.

---

## 6. Exactly what data leaves the laptop

Only when a user explicitly invokes an AI task, and only to the local gateway
and then OpenAI:

- **sketch:** a base64 PNG data URL of the current capture raster (the 16×16
  photo), sent as an image with `detail: 'low'`; plus the literal facts
  `grid = 16x16` and the colour legend.
- **explain / playbook / report:** a small fact pack of locally computed
  numbers, machine names, playbook text and `Data!` cell references — all
  derived from the deterministic model. No raw shift log rows, no full
  cartridge, no workbook binary.
- **log:** a small fact pack (delimiter, header labels, which fields were
  already recognised, row count) — not the full log, and not the machine rows.
- **voice:** a base64 audio data URL of the short mic clip; nothing is stored.

What does **not** leave: `OPENAI_API_KEY` (stays in the gateway process), the
exported `.xlsx`, the full 3D scene, analytics/telemetry (none), or any data at
all until a user starts an AI task. With the gateway off or the browser
disconnected, nothing is transmitted. The `/ai/health` GET sends no user data.

---

## 7. Honest limits

- This is a **text/suggestion affordance**, not a learned factory model. The
  risk weights, burn formula, playbook effects and annualisation are the same
  transparent heuristics described in [SOURCES.md](SOURCES.md).
- Guardrails reject clearly bad output, but they are not a proof of correctness
  for prose. Treat AI text as a draft you read, not an authority.
- Model names and endpoint details here follow `AI_SETUP.md`; research notes
  about other events/models are not part of this contract.
