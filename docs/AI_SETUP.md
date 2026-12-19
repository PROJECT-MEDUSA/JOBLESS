# Optional AI layer — setup & contract

Paper Twin is **offline and deterministic by default**. This document describes an
**optional**, local-only AI gateway (`server/ai-proxy.mjs`) that adds AI-assisted
sketch parsing, explanations, playbooks, log cleanup, reports and voice
transcription. The browser **never** sees the provider API key — it calls this
loopback server, which holds the key and forwards to OpenAI, Gemini or Groq
(selected with `AI_PROVIDER`).

If the gateway is down or unconfigured, **the app stays fully offline and
deterministic**. Nothing in `src/` requires this server; no build, test or e2e
path depends on it.

---

## 1. Set the API key

Pick a provider (`AI_PROVIDER=openai|gemini|groq`, default `openai`) and get a
key from <https://platform.openai.com/api-keys>,
<https://aistudio.google.com/apikey> or <https://console.groq.com/keys>.
Supply it through the shell environment (the gateway checks shell environment
first, then `server/.env`):

**PowerShell (current session):**
```powershell
$env:AI_PROVIDER = 'gemini'
$env:GEMINI_API_KEY = '...'
npm run ai
```
To persist for new sessions: `setx GEMINI_API_KEY '...'` (then reopen the
terminal), or add it via Windows *System Properties → Environment Variables*.

**macOS / Linux (bash):**
```bash
export AI_PROVIDER='groq'
export GROQ_API_KEY='...'
```

> **Never put real keys in a `.env` file inside the repo** (including
> `server/.env`). `scripts/check-ai-secrets.mjs` fails on any non-`.example`
> `.env` file, and `.env` files are easy to commit by accident. Use shell
> environment variables; keep only placeholder templates such as
> [`.env.example`](../.env.example). **Never commit a key.**

### Provider matrix

| `AI_PROVIDER` | API key env var | Text model (env var → default) | Vision model (env var → default) | Notes |
| --- | --- | --- | --- | --- |
| `openai` (default) | `OPENAI_API_KEY` | `OPENAI_TEXT_MODEL` → `gpt-4o-mini` | `OPENAI_VISION_MODEL` → `gpt-4o` | Native OpenAI API. Chat calls set `response_format: { type: 'json_object' }`. **Voice (`voice` task) is supported only with `openai`** (`OPENAI_AUDIO_MODEL` → `gpt-4o-mini-transcribe`). |
| `gemini` | `GEMINI_API_KEY` | `GEMINI_TEXT_MODEL` → `gemini-3.5-flash-lite` | `GEMINI_VISION_MODEL` → `gemini-3.5-flash-lite` | Uses Gemini's OpenAI-compatible endpoint (`generativelanguage.googleapis.com/v1beta/openai`); `response_format` is omitted, so explicit JSON-only prompts plus parse-and-retry enforce the JSON contract. No voice (`400`). |
| `groq` | `GROQ_API_KEY` | `GROQ_TEXT_MODEL` → `llama-3.3-70b-versatile` | `GROQ_VISION_MODEL` → `meta-llama/llama-4-scout-17b-16e-instruct` | Uses Groq's OpenAI-compatible endpoint (`api.groq.com/openai/v1`). Chat calls set `response_format: { type: 'json_object' }`. No voice (`400`). |

`AI_API_KEY` is accepted as a provider-agnostic fallback for the key.
Generic overrides `AI_TEXT_MODEL`, `AI_VISION_MODEL` and `AI_BASE_URL` take
precedence over the per-provider model/base-URL defaults. Other optional
overrides (all have safe defaults): `PORT`, `ALLOWED_ORIGIN`.

---

## 2. Start the gateway and verify

```bash
npm run ai          # starts the gateway on http://127.0.0.1:8787
```

In a second terminal, check health:

```bash
curl http://127.0.0.1:8787/ai/health
```

Expected (the key is **never** returned — only whether one is configured):

```json
{ "ok": true, "hasKey": true, "provider": "openai", "models": { "text": "gpt-4o-mini", "vision": "gpt-4o" } }
```

`GET /ai/health` returns `{ ok, hasKey, provider, models }` (plus `error` when
`ok` is false on the client side). If `hasKey` is `false`, `POST /ai` returns
`503` with `{"ok":false,"error":"AI gateway: <KEY_ENV_NAME> not set"}`.

To use it from the browser UI, run the normal preview in another terminal:

```bash
npm run preview     # http://127.0.0.1:4173
```

Open <http://127.0.0.1:4173>. The gateway only accepts requests whose `Origin`
is `http://127.0.0.1:4173` or `http://localhost:4173` (override with
`ALLOWED_ORIGIN`, comma-separated). It binds to `127.0.0.1` only — it is not
reachable from the network.

> With no key and no gateway running, the app is unchanged: the deterministic
> offline core (capture → twin → shift model → Excel export) works with Wi-Fi
> off and no environment variables set.

### Turn it on in the browser

The browser only talks to the **local** gateway when `window.__PT_AI_ENDPOINT__` is set (by `?ai=1` / `?ai=<url>` or devtools) **and** AI is enabled. A normal page load (no query string) sets no local endpoint and makes **no** request to the local gateway; at boot `discoverAiEndpoint()` only probes the same-origin hosted health route `GET /api/ai/health` (short timeout, never throws, returns `offline` on 404/error). If an explicit local endpoint is set but unhealthy, discovery falls through to the hosted probe. See §7 for the hosted proxy.

**Option A — devtools console:**
```js
window.__PT_AI_ENDPOINT__ = 'http://127.0.0.1:8787'
```
Then trigger an AI action (or reload after setting it). This only lives in the
current page; it is never persisted.

**Option B — URL query parameter:**
- `http://127.0.0.1:4173/?ai=1` (or bare `?ai` / `?ai=`) opts in with the
  default endpoint `http://127.0.0.1:8787`.
- `http://127.0.0.1:4173/?ai=http%3A%2F%2F127.0.0.1%3A8787` uses the
  percent-decoded URL as the endpoint.

The parser runs once at boot, ignores any `ai` value that is not an
`http://127.0.0.1` or `http://localhost` origin (other hosts, `https://`,
userinfo and malformed URLs are rejected silently), and never overwrites an
endpoint that is already set on `window`.

---

## 3. HTTP contract

All responses are JSON. The gateway adds CORS headers only for allowed origins
and never logs or echoes the key.

### `GET /ai/health`
Returns `{ ok, hasKey, provider, models: { text, vision } }`. No authentication,
no key.

### `OPTIONS /ai`
CORS preflight. `204` for allowed origins (with `Access-Control-Allow-Origin`,
`Access-Control-Allow-Methods: GET, POST, OPTIONS`,
`Access-Control-Allow-Headers: Content-Type`, `Access-Control-Max-Age: 600`);
`403` otherwise.

### `POST /ai`
Request body (Content-Type: application/json, max ~4 MB):

```json
{
  "task": "sketch | explain | playbook | log | report | voice | logvision | triage | shiftloss | agent",
  "input": { "...": "..." },
  "model": "optional-model-override"
}
```

- `task` must be one of the ten names (`logvision` = paper-slip photo reader, 45 s gateway timeout; `triage` = AI patch proposals priced by the engine, 25 s gateway timeout; `shiftloss` = Shift Loss Detective photo reader, 45 s gateway timeout; `agent` = one model call for the 2-turn investigation orchestrator, `input.messages` array of `{role, content}`, capped at 40 messages / 20 000 chars each, with one JSON-only retry inside the gateway); `input` is required; `model` is optional
  and must be a string.
- `logvision`, `sketch` and `shiftloss` require `input.image` — a base64 **image data URL**
  (`data:image/png;base64,...` or JPEG). Sent as an `image_url` content part with
  `detail: 'low'` (slip photos are downscaled in the browser to JPEG first).
  `shiftloss` also accepts `input.asset_names` (string[]) as a spelling hint and `input.mode: 'secondlook'` (a second, independent read of the same image for reconciliation when the first pass looks handwritten/degraded/low-confidence) and returns
  only shift header fields plus per-machine `runtime_min`, `output_units`,
  `rejected_units`, optional `energy_kwh` — each `{value, confidence, quote}` with `value: null`
  when a field is not written or unreadable. The reply is a draft: nothing enters the cost
  maths until the supervisor approves it (`src/ui/detective.ts`, `src/detective/engine.ts`).
- `triage` requires `input` to be an object: the engine's `facts`, up to 6
  candidate machines (before/after values, burn, risk) and any applied slip
  findings. The reply is guarded client-side and every proposed patch is priced
  by `verifyPatch` before any saving is shown.
- `voice` requires `input.audio` — a base64 **audio data URL**
  (`data:audio/webm;base64,...`). Uses the `/v1/audio/transcriptions` endpoint
  with multipart form data and model `OPENAI_AUDIO_MODEL`.
- All other tasks read numbers **only** from `input.facts`; the system prompt
  forbids inventing figures.

Success (`200`):
```json
{ "ok": true, "data": "<task JSON or {text}>", "model": "gpt-4o-mini", "elapsedMs": 1234 }
```

Error envelope (`elapsedMs` included on errors after parsing):
```json
{ "ok": false, "error": "human-readable message", "elapsedMs": 12 }
```

| Status | When |
| --- | --- |
| `400` | Invalid JSON, bad/missing `task`, missing `input`, bad `model`, invalid data URL |
| `403` | `OPTIONS` preflight from an origin not on the allowlist |
| `404` | Unknown path / method |
| `413` | Request body exceeds 4 MB |
| `503` | Provider key (`OPENAI_API_KEY` / `GEMINI_API_KEY` / `GROQ_API_KEY`) not set |
| `502` | Upstream provider request/response failure (non-2xx, empty completion, or output not JSON even after one retry) |
| `504` | Upstream request timed out (20 s `AbortSignal.timeout`) |

If the model's first reply is not valid JSON, the gateway retries **once** with
a "return JSON only" follow-up, then returns `502` if it is still malformed.
Local OpenAI and Groq chat calls set `response_format: { type: 'json_object' }`;
the local Gemini compatibility layer omits it and relies on explicit JSON-only
prompts plus parse-and-retry. Chat calls use `temperature: 0.2` (slip second
look uses `0`).

The client-side investigation agent has a separate, single corrective turn-2
retry. Turn 2 requires `claims`, `hypothesis`, `alternatives`, `brief_en`,
`brief_ne` and `checks` as arrays of `{text, evidence_ids}` objects (never
plain-string EN/NE brief items). The retry includes the exact `turn2.failure`
(including `guardAgentFinal` reasons), raw prior reply and full JSON skeleton;
the strict guard remains fail-closed, with at most 3 orchestrator model calls
and no public response-contract change.

---

## 4. Response shapes (data field by task)

Shapes are enforced by the system prompts. `voice` returns `{ text }`; the
rest return strict JSON:

- **sketch** — grid transcription:
  ```json
  {
    "cells": [[0,0,1 /* ... 16 columns ... */]],  // 16x16, values in {0,1,2,3}
    "walls": [[0,2], [1,2]],                       // [row,col] pairs where code===1
    "machines": [
      { "id": 1, "cells": [[3,4],[3,5]], "cx": 3.5, "cy": 4, "confidence": 0.82 }
    ],
    "confidence": [[0.9 /* ... 16x16 ... */]]      // per-cell 0..1
  }
  ```
  Codes: `0` empty, `1` wall, `2` machine, `3` unclear/ignored.

- **explain** — `{ "summary": string, "steps": [ { "label", "formula",
  "value": number|null, "source": string|null } ] }`.

- **playbook** — `{ "steps": [ { "order", "action", "effect",
  "source": string|null } ], "expected": { [key: string]: number|null } }`.

- **log** — `{ "rows": [Object], "matched": number, "unmatched": [Object],
  "warnings": string[] }`.

- **report** — `{ "title": string, "sections": [ { "heading", "body" } ],
  "figures": [ { "label": string, "value": number|null } ] }`.

- **voice** — `{ "text": string }`.

For `explain`, `playbook`, `log` and `report`, every numeric value is grounded
in `input.facts`; absent numbers are returned as `null` rather than invented.

---

## 5. Costs & latency

- Defaults: `gpt-4o-mini` (text), `gpt-4o` (vision), `gpt-4o-mini-transcribe`
  (audio). These are inexpensive, widely available models; check current
  OpenAI pricing before enabling for a team.
- Local chat requests use `temperature: 0.2` (slip second look uses `0`).
  OpenAI/Groq set `response_format: { type: 'json_object' }`; local Gemini uses
  explicit JSON-only prompts plus parse-and-retry instead. A malformed first
  reply triggers a **second** request, so worst case is roughly 2× the tokens
  of one call.
- Vision (`sketch`) and audio (`voice`) cost more and are slower than text;
  `detail: 'low'` keeps image token usage bounded.
- Every upstream call has a **20 s timeout**. Body uploads are capped at **4 MB**
  (protects against large base64 payloads).
- The key stays server-side; treat the gateway like any secret-bearing process:
  do not expose `PORT` beyond loopback and do not loosen `ALLOWED_ORIGIN`.

---

## 6. If the gateway is down

Nothing breaks. The deterministic core does not import, call or require this
server. With no key set, `npm run ai` still starts and health reports
`hasKey:false`; `POST /ai` returns `503`. The app's capture → twin → cost model
→ Excel export flow continues to run offline with no network access.

---

## 7. Hosted proxy (Cloudflare Pages Function)

The same optional AI layer can run as a same-origin Cloudflare Pages Function so a hosted demo needs no local gateway. **It is deployed at https://paper-twin.pages.dev** (Cloudflare Pages project `paper-twin`; `GEMINI_API_KEY` host secret set 19 Dec 2026; deploy with `npx wrangler pages deploy dist --project-name paper-twin --branch main`).

- **Routes:**
  - `POST /api/ai` — body `{ task, input }`; tasks `shiftloss` (including `input.mode: 'secondlook'`, which uses a separate second-look prompt at temperature 0) and `agent` (one model call per request; the client orchestrator drives the two turns). Other tasks are rejected (`400`).
  - `GET /api/ai/health` — served by `functions/api/ai/health.ts`, which re-exports the same handler from `functions/api/ai.ts`; returns `{ ok, hasKey, provider, models }` and never the key.
- **Model, secret and JSON constraint:** **Gemini 3.5 Flash Lite** (`gemini-3.5-flash-lite`) through Gemini's OpenAI-compatible endpoint. The key lives only in the `GEMINI_API_KEY` Cloudflare Pages secret (`env.GEMINI_API_KEY`); it is never returned, logged, or included in error strings. With no key, `POST /api/ai` returns `503` and `/api/ai/health` reports `hasKey: false`. The Function omits `response_format` and uses explicit JSON-only prompts plus parse + one malformed-JSON retry; chat temperature is `0.2` (second look `0`).
- **Limits and guards:** origin allowlist (the hosted origin itself plus the local preview origins `http://127.0.0.1:4173` / `http://localhost:4173`; requests without an `Origin` header are allowed for non-browser clients); JSON `POST` only; request body capped at **6 MB**; upstream timeout **25 s** per attempt; **one retry** on `429` / `502` / `503` (400 ms delay); `maxOutputTokens` 4096; per-IP rate limit **30 requests / 60 s** as an in-memory `Map` — **best-effort only**, scoped to a single isolate, resets on cold start and is not shared across isolates or regions (not a global quota).
- **Client discovery:** at boot `discoverAiEndpoint()` (`src/ai/discovery.ts`) probes the local gateway first if `window.__PT_AI_ENDPOINT__` is set (`?ai=1`), then the same-origin `GET /api/ai/health`; on success the endpoint is `/api` and the pill `#det-ai-mode` reads **"Live AI · hosted proxy"** (with the banner "Demo data — not a real plant"). Local gateway shows "Live AI · local gateway"; no healthy endpoint shows "AI offline · deterministic mode". `?ai=1` still selects the local gateway at `http://127.0.0.1:8787`.
- **Offline behaviour:** with no reachable endpoint the agent falls back to a deterministic brief with no network call, the Detective synthetic sample works offline, and an uploaded slip photo is not read (the UI says so).
- **Deploy note:** `public/_redirects` keeps `/api/*` out of the SPA fallback; `public/_headers` sets `/sw.js` no-cache and `/assets/*` immutable. Set the secret in the Cloudflare dashboard (`GEMINI_API_KEY`); never commit a key or a `.env` file. The hosted deployment was verified on 19 Dec 2026 at https://paper-twin.pages.dev.
