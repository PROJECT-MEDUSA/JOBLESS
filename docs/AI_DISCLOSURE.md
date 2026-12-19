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
