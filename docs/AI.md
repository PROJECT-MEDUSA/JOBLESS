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
   |  POST { task, input }  (JSON)
   v
 Endpoint discovered at boot (src/ai/discovery.ts, GET .../health):
   (a) local gateway 127.0.0.1:8787  (server/ai-proxy.mjs; `npm run ai`; ?ai=1)
       holds OPENAI_API_KEY / GEMINI_API_KEY / GROQ_API_KEY from shell env
       loopback-only; Origin allowlist; key never echoed/logged
       -> provider API (OpenAI default; AI_PROVIDER=gemini|groq)
   (b) hosted proxy: same-origin Cloudflare Pages Function functions/api/ai.ts
       (GET /api/ai/health, POST /api/ai; deployed at https://paper-twin.pages.dev)
       holds GEMINI_API_KEY as a host secret; model gemini-3.5-flash-lite
   (c) neither reachable -> offline deterministic mode (no model call)
```

Path of a request: a UI action calls a `src/ai/*` helper → the helper builds a
small, guarded input → `aiRequest()` POSTs to `${endpoint}/ai` → the gateway
validates it, attaches the key server-side, calls the provider, and returns
JSON → the helper re-checks the reply against local ground truth → the UI shows
either the AI-assisted result or the deterministic fallback.

Nothing in `src/` imports the gateway. The deterministic core
(`capture.ts → types.ts → twin.ts / ui/shift-lab.ts → export.ts`) does not call
or depend on any AI module.

---

## 2. The tasks and their guardrails

| Task | What it can do | Guardrail | If the guard rejects it |
| --- | --- | --- | --- |
| `shiftloss` | Read a Shift Loss Detective slip photo into a draft (header + per-machine rows) with per-field confidence and a verbatim quote; `input.mode: 'secondlook'` re-reads the same image independently | Strict schema + ranges + quote tiers (`guardDetectiveSlip`); the result is an **editable draft** that the supervisor must approve before any calculation; a second look that disagrees blanks the value, sets `needs_supervisor` and asks one Nepali question; a failed live read says the photo was not read and never substitutes a sample (the synthetic sample is a separate, clearly labelled button) | "AI gateway is off — photo not read. Nothing was invented." |
| `agent` | One model call per turn for the 2-turn evidence-bound investigation (`runInvestigation`; ≤ 4 pure tools, max 2 calls + 1 corrective retry = 3 calls) | `guardAgentFinal`: all six sections (`claims`, `hypothesis`, `alternatives`, `brief_en`, `brief_ne`, `checks`) must be arrays of `{text, evidence_ids}` objects—plain-string EN/NE items are rejected; every item must cite ≥ 1 valid evidence ID; the numeric guard normalises Devanagari digits, commas, `%`, `NPR`, `रु`, `Rs` and rejects any rupee/currency token, any ungrounded number and maintenance imperatives | The single turn-2 corrective retry carries the exact `turn2.failure` (including exact guard reasons), raw prior reply and full JSON skeleton; if it still fails, a deterministic evidence-bound brief is built from engine facts (trace + evidence chips + EN/NE), with no additional network call and no public contract change |
| `logvision` | Legacy twin-side paper-slip reader helper (guard + 14 tests kept); the stage slip flow now uses `shiftloss` in the Shift Loss Detective | Strict schema + ranges + confidence clamp (`guardLogVision`); returns a diff table only; a failed live read says so and never substitutes a sample | "AI offline — photo not read. Use a sample slip." |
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
- The slip reader fills an editable draft; nothing is calculated until a
  supervisor clicks Approve, and a disputed second-look value stays blank until
  confirmed. The investigation agent writes prose only, bound to tool evidence
  IDs; every rupee on screen comes from the deterministic engine. Triage only
  proposes patches; the saving on every card is the deterministic engine's
  `verifyPatch` result.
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

Defaults: **no endpoint until one is set or discovered** — `?ai=1` sets the local
gateway `http://127.0.0.1:8787` (or `?ai=<url>`), and at boot
`discoverAiEndpoint()` probes the local endpoint (if any) and then the
same-origin hosted route `GET /api/ai/health`; with neither reachable the app
stays in deterministic mode. Client timeout 15 s (45 s for slip reads).
Setting `__PT_AI_DISABLED__ = true` makes `aiRequest()` return a fallback
without any network call. The server side has its own controls: `PORT`,
`ALLOWED_ORIGIN`, `AI_PROVIDER` and the model env vars in `AI_SETUP.md`; the
hosted Function reads `GEMINI_API_KEY` from the Pages secret. Do not expose the
gateway beyond loopback or loosen the origin allowlist.

---

## 4. Fallback behaviour

- **No key:** `GET /ai/health` reports `hasKey: false`; `POST /ai` returns `503`
  (same for the hosted `/api/ai`). The app continues offline, unchanged.
- **No endpoint discovered:** the pill reads "AI offline · deterministic mode";
  the synthetic Detective sample works, an uploaded photo is not read (the UI
  says so), Investigate returns the deterministic brief with no network call.
- **No gateway running / wrong origin / offline / timeout:** `aiRequest()`
  catches the failure and returns a fallback envelope; each task helper returns
  its deterministic result with `aiUsed: false` and an `error` string.
- **Bad model output** (invalid JSON, missing fields, ungrounded number,
  disallowed action/header/ref): rejected by the guards; deterministic result
  substituted. The agent's turn-2 corrective retry receives the exact failure,
  raw prior reply and six-section object skeleton before the strict guard is
  applied again. Separately, each gateway request retries **once** on malformed
  JSON before returning `502`.
- **Net effect:** there is no code path where an AI failure breaks capture,
  twin, shift model, workbook or export. The demo spine never depends on AI.

---

## 5. Cost and latency tips

From `AI_SETUP.md` (check current OpenAI pricing before enabling for a team):

- Local gateway defaults: `AI_PROVIDER=openai` → **gpt-4o-mini** for text tasks,
  **gpt-4o** for vision (`sketch`), **gpt-4o-mini-transcribe** for audio; event
  runs used `AI_PROVIDER=gemini` → **gemini-3.5-flash-lite**; `groq` is also
  supported. Override with the `*_MODEL` env vars. The hosted proxy uses
  **gemini-3.5-flash-lite**.
- Local OpenAI and Groq chat calls set `response_format: { type: 'json_object' }`;
  the local Gemini compatibility layer and hosted Gemini Function instead use
  explicit JSON-only prompts plus parse-and-retry (no `response_format`). Chat
  temperature is `0.2` (slip second look uses `0`). A malformed first reply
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

Only when a user explicitly invokes an AI task, data goes to the selected transport
and configured provider: the local gateway and then **OpenAI, Gemini or Groq**
(`AI_PROVIDER`), or the hosted Function deployed at https://paper-twin.pages.dev and then **Gemini**:

- **sketch:** a base64 PNG data URL of the current capture raster (the 16×16
  photo), sent as an image with `detail: 'low'`; plus the literal facts
  `grid = 16x16` and the colour legend.
- **shiftloss:** a downscaled JPEG of the slip photo (sent a second time for a
  second look when the slip looks handwritten or degraded); optional
  `asset_names` spelling hints.
- **agent:** the deterministic fact pack and tool evidence JSON for the turn
  (no image).
- **explain / playbook / report:** a small fact pack of locally computed
  numbers, machine names, playbook text and `Data!` cell references — all
  derived from the deterministic model. No raw shift log rows, no full
  cartridge, no workbook binary.
- **log:** a small fact pack (delimiter, header labels, which fields were
  already recognised, row count) — not the full log, and not the machine rows.
- **voice:** a base64 audio data URL of the short mic clip; nothing is stored.

What does **not** leave: the provider API key (stays in the gateway process or
the Pages secret), the exported `.xlsx`, the full 3D scene, analytics/telemetry
(none), or any data at all until a user starts an AI task. With no endpoint
reachable or the browser disconnected, nothing is transmitted (the boot
`/api/ai/health` probe is the only request and carries no user data).

---

## 7. Honest limits

- This is a **text/suggestion affordance**, not a learned factory model. The
  risk weights, burn formula, playbook effects and annualisation are the same
  transparent heuristics described in [SOURCES.md](SOURCES.md).
- Guardrails reject clearly bad output, but they are not a proof of correctness
  for prose. Treat AI text as a draft you read, not an authority.
- Model names and endpoint details here follow `AI_SETUP.md`; research notes
  about other events/models are not part of this contract.
