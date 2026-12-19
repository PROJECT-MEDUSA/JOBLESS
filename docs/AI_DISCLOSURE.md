# AI disclosure

## Coding assistance

AI coding tools were used during the event window to write, refactor, test and document the code:

- WorkBuddy AI coding assistant
- Claude Code CLI

Every member of the team can explain the parts they committed.

## Runtime AI in the product (optional, off by default)

- The app's optional AI layer talks to a local gateway (`server/ai-proxy.mjs`). The default model is **Gemini 3.5 Flash Lite** (Google) for both text and vision tasks; earlier experiments with OpenAI and OpenRouter (GLM / Gemma) are not used in the product path.
- The AI layer only reads paper shift logs into a draft and proposes investigation prose. All money calculations are done by the deterministic engine (`src/detective/engine.ts`) and never by a model.
- With no gateway or no key, the app runs fully offline in deterministic mode.

## Sponsor tools

None used (ElevenLabs, Scrimba, gen.xyz, n8n: not used).

## Keys

API keys are provided through environment variables only and are never committed to this repository.

## Key rotation

During the event, a **Gemini API key** and an **OpenRouter API key** were shared in team chat. Chat is not a secret store: both keys must be treated as exposed and **rotated / revoked** in their provider consoles, then re-issued only through environment variables. No key value is recorded here or anywhere in this repository.

- Gemini key: rotate/revoke in Google AI Studio → API keys. Rotation time: **(record time here when rotated)**.
- OpenRouter key: rotate/revoke in OpenRouter → Keys. Rotation time: **(record time here when rotated)**.

Until rotation is recorded, assume the chat-shared keys are compromised; the product path uses only the locally configured gateway key (`docs/AI.md`), and `npm run check:ai-secrets` gates the repo against committed key literals.
