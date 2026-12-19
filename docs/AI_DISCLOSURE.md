# AI disclosure

## Coding assistance

AI coding tools were used during the event window to write, refactor, test and document the code:

- WorkBuddy AI coding assistant
- Claude Code CLI

Every member of the team can explain the parts they committed.

## Runtime AI in the product (optional, off by default)

- **Hosted proxy (deployed at https://paper-twin.pages.dev):** `functions/api/ai.ts` (Cloudflare Pages Function, `POST /api/ai`, `GET /api/ai/health`) uses **Gemini 3.5 Flash Lite** (`gemini-3.5-flash-lite`) via the `GEMINI_API_KEY` host secret. It serves the `shiftloss` task (including `input.mode: 'secondlook'`) and the `agent` task. The client discovers it automatically at boot via `discoverAiEndpoint()`.
- **Optional local gateway:** `server/ai-proxy.mjs` supports `AI_PROVIDER=openai|gemini|groq`. The code default is `openai` (`gpt-4o-mini` text / `gpt-4o` vision); event runs used `AI_PROVIDER=gemini` with `gemini-3.5-flash-lite`. It is selected with `?ai=1` (or `window.__PT_AI_ENDPOINT__`) and binds to `127.0.0.1` only.
- OpenRouter / xAI (Grok) / GLM / Gemma experiments were not part of the product path.
- The AI layer only reads paper shift logs into a draft (with a second look when the slip looks handwritten or degraded), proposes investigation prose through the evidence-bound 2-turn agent (max 2 model calls + 1 retry), and proposes twin-side patches priced by the engine. All money calculations are done by the deterministic engine (`src/detective/engine.ts`) and never by a model; the agent guard rejects rupee tokens, ungrounded numbers and maintenance imperatives.
- With no gateway, no hosted proxy, or no key, the app runs fully offline in deterministic mode: the synthetic sample works, an uploaded photo is not read (the UI says so), the agent fails closed to a deterministic brief built from engine facts with no network call, and the twin-side triage falls back to the deterministic top-3 plan.

## Sponsor tools

None used (ElevenLabs, Scrimba, gen.xyz, n8n: not used).

## Keys

API keys are provided through environment variables (local gateway) or host secrets (Cloudflare Pages `GEMINI_API_KEY`) only and are never committed to this repository or exposed to the browser.

## Key rotation

During the event, a **Gemini API key**, an **OpenRouter API key** and an **xAI (Grok) API key** were shared in team chat. Chat is not a secret store: all three were treated as exposed and **rotated / revoked** in their provider consoles on **20 Dec 2026, ~01:45 NPT**; fresh keys were issued only through environment variables / host secrets. No key value is recorded here or anywhere in this repository.

- Gemini key: rotated/revoked in Google AI Studio → API keys. Rotation time: **20 Dec 2026, ~01:45 NPT**. The fresh key was uploaded as the Cloudflare Pages `GEMINI_API_KEY` secret via stdin (never in chat or a file in the repo) and the site was redeployed; `GET /api/ai/health` returns `hasKey:true` and a live `POST /api/ai` agent smoke returned HTTP 200 (`gemini-3.5-flash-lite`) on the fresh key.
- OpenRouter key: rotated/revoked in OpenRouter → Keys. Rotation time: **20 Dec 2026, ~01:45 NPT**. Validated with `GET /api/v1/key` → HTTP 200; not used in the product path.
- xAI (Grok) key: rotated/revoked in the xAI console. Rotation time: **20 Dec 2026, ~01:45 NPT**. Validated with `GET /v1/models` → HTTP 200; not used in the product path.

The chat-shared keys are considered compromised and must not be reused; the product path uses only the host secret (hosted) or a locally configured gateway key (`docs/AI.md`), and `npm run check:ai-secrets` gates the repo against committed key literals.
