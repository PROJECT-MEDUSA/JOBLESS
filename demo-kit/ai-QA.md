# Judge Q&A — the optional AI layer (8 questions)

Short, honest answers. If a control isn't on screen, say so — don't bluff.
These extend `QA.md` (which still answers the core, offline questions).

> **Default state:** no AI model call happens on a normal page load; boot only probes the same-origin `GET /api/ai/health` (hosted proxy) and any `?ai=1` local endpoint, and with neither reachable the pill reads "AI offline · deterministic mode". The judged 3-minute demo can run two ways: **live AI** (local gateway `npm run ai` with a key + `?ai=1`, or the hosted proxy once deployed) for the slip read, the investigation agent and AI triage, or **offline** — the Detective synthetic sample (`#det-slip-sample`) loads a labelled synthetic draft, Investigate fails closed to a deterministic evidence-bound brief with no network call, and triage falls back to the deterministic top-3 plan. The hidden drawer (`#ai-section`) is off the stage path. The core passes **443/443 unit tests** in 25 files (including 47 `ai-agent` — 32 direct unit + 15 scenarios — 37 `ai-shiftloss`, 35 `detective-history`, 33 `functions-ai`, 28 `detective-followup`, 15 `ai-redteam`, 29 `ai` + 21 `ai-triage` + 14 `ai-logvision` + 14 `ai-guard` + 8 `twin-reveal`) and has **57/57** browser checks + **36/36** Shift Loss Detective checks on the fresh post-fix build, and one live-agent smoke passed on 19 Dec with **2 model calls · 8,337 ms**, fallback=false and valid evidence-cited object items; the live suite completed with 6/14 live passes (42.86%) plus 1/1 deliberate offline fallback, 7 provider-quota failures and 1 source-selection miss.

---

**1. "Is the AI real?"**
Yes, when you choose to enable it: a local gateway (`server/ai-proxy.mjs`, `AI_PROVIDER=openai|gemini|groq`) or the hosted Cloudflare Pages Function at **https://paper-twin.pages.dev** (`functions/api/ai.ts`, Gemini 3.5 Flash Lite via the `GEMINI_API_KEY` host secret — see `docs/AI_SETUP.md`) holds the provider key and makes real API calls. With no key or no reachable endpoint, it is genuinely offline — the deterministic core does not change; the Detective synthetic sample works, Investigate returns the deterministic brief with no network call, and triage shows the deterministic top-3 plan. So the honest answer is "optional and real when configured; absent otherwise," not "AI-powered."

**2. "Which model?"**
Two transports, both documented in `docs/AI_SETUP.md`: the **hosted proxy** (`functions/api/ai.ts`, deployed at **https://paper-twin.pages.dev**) uses **Gemini 3.5 Flash Lite** (`gemini-3.5-flash-lite`) for both `shiftloss` (including `mode: 'secondlook'`) and `agent`. The **local gateway** (`server/ai-proxy.mjs`) supports `AI_PROVIDER=openai|gemini|groq`; the code default is `openai` (`gpt-4o-mini` text, `gpt-4o` vision, `gpt-4o-mini-transcribe` audio), and event runs used `AI_PROVIDER=gemini` with `gemini-3.5-flash-lite`. Local OpenAI/Groq chat calls set `response_format: { type: 'json_object' }`; the local Gemini compatibility layer and hosted Function omit it and use explicit JSON-only prompts plus parse + one malformed-JSON retry. Chat temperature is `0.2` (second look `0`). Models are overridable via env vars on the local gateway. OpenRouter / GLM / Gemma experiments were not part of the product path.

**3. "What data leaves the laptop?"**
Only what a user explicitly sends through an AI task, and only to the configured gateway (loopback local gateway, or the same-origin hosted proxy at https://paper-twin.pages.dev) and on to the provider: for `sketch`, a base64 PNG of the 16×16 capture with
`detail: 'low'`; for `shiftloss` (Detective paper-slip reader), a downscaled JPEG of the
slip photo (sent a second time for a second look when the slip looks handwritten/degraded); for `agent` (Investigate), the deterministic fact pack and tool evidence JSON (no image); for `triage`, the engine's fact pack plus up to 6 candidate machines
(before/after values, burn, risk) and applied slip findings; for
`explain`/`playbook`/`report`, a small fact pack of locally computed numbers,
names and `Data!` cell refs; for `log`, a small header fact pack (labels,
delimiter, row count), not the full log; for `voice`, a short base64 audio clip
that is not stored. The API key stays in the gateway process / host secret. No telemetry, no
analytics, no `.xlsx`, no full scene. With no endpoint reachable, nothing is
transmitted (the boot health probe is the only request).

**4. "Can it invent numbers?"**
It can try; the app rejects it. Every returned number is checked against a fact
pack built from the deterministic engine (plus a few documented constants like
`100`, `0.4`, `0.3`, `2496`). An ungrounded figure causes the answer to be
discarded and replaced with a locally built deterministic answer carrying real
cell refs. Cell references are whitelisted to cells that actually exist;
playbook actions are whitelisted to the engine's own actions. The paper-slip
reader is schema- and range-checked (`guardDetectiveSlip`) and produces an editable draft with per-field confidence and verbatim quotes that the supervisor must approve; a second look blanks any disputed value and raises one Nepali supervisor question. The investigation agent (`src/ai/agent.ts`) is evidence-bound: every claim, hypothesis, alternative, brief line and check must cite ≥1 valid evidence ID, and `guardAgentFinal` normalises Devanagari digits/commas/`%`/`NPR`/`रु`/`Rs` and rejects any rupee token, ungrounded number or maintenance imperative — plain-string EN/NE brief items are invalid in the six required object-array sections; on rejection, the single corrective retry receives the exact `turn2.failure`, raw prior reply and full skeleton, then the strict guard fails closed to a deterministic brief. For triage, `guardTriage` accepts only the 5 patchable
fields in range, and every proposed patch is priced by the deterministic engine
(`verifyPatch`): a patch that does not strictly lower burn is rejected and its
Apply button is disabled. This is a visible failure path, not a silent yes.

**5. "Why not just call OpenAI from the browser?"**
That would ship the secret key to every client and expose it in devtools and
bundles. The loopback gateway keeps the key server-side, binds to `127.0.0.1`,
accepts only an allowlisted preview origin, and redacts the key from errors.
The browser sees only model names and timings — never the key.

**6. "What if there's no internet or no key?"**
Nothing breaks. `POST /ai` returns `503` with no key; every `src/ai/*` helper
catches network/CORS/HTTP/JSON failures and returns its deterministic result
with `aiUsed: false`. The Detective paper-slip reader says the photo was not read
and never silently substitutes a sample; the synthetic sample is a separate
button (`#det-slip-sample`) labelled as synthetic. Investigate (`#det-investigate`)
builds the deterministic evidence-bound brief with no network call (trace, evidence
chips, EN/NE brief). AI triage shows the deterministic top-3 plan labelled
"Deterministic engine plan — AI offline". Capture → twin → shift model →
workbook → export run fully offline with Wi-Fi off, and the workbook is still
5 sheets, 956 live formulas, 31/31 checks, byte-identical rebuilds. You can also
force AI off with `window.__PT_AI_DISABLED__ = true`; point at another gateway
with `window.__PT_AI_ENDPOINT__` or `?ai=<loopback-url>` (selects the local
gateway; the hosted proxy is discovered automatically at `/api`; deployed at https://paper-twin.pages.dev).

**7. "How is this not just a prompt wrapper?"**
Because the wrapper is the least important part. Every number is computed
first by the deterministic model and the exported workbook; the model only
rephrases those facts, reads fields from a slip into an editable draft the
supervisor must approve, writes an evidence-bound brief whose every item cites
an engine/tool evidence ID, or proposes parameter patches. It never touches
`export.ts`, the risk or burn formula, the CSV merge, the rail, or
`applyPlaybook()`. Triage patches are priced by the engine (`verifyPatch`) and
rejected if they don't cut burn; a slip draft is used only after the supervisor
clicks Approve, and the agent guard rejects any rupee token or ungrounded number.
There is a post-hoc allow-list check with a rejection path, and the in-app Parity
proof re-parses the `.xlsx` and diffs every numeric cell against the JS twin —
zero mismatches, and all four preset workbooks plus a browser-downloaded workbook
matched cell by cell after a full recalculation in desktop Excel 16.0 (4/4, 0
error literals). That audit chain is the engineering; the AI is a proposal layer.

**8. "What did the AI actually change?"**
Proposals only: a reviewable grid proposal, Detective slip fields in an editable
draft (approved only when a supervisor clicks Approve; a second look can blank a
disputed field and ask one Nepali question), an evidence-bound investigation
brief (every item cites an engine/tool evidence ID; offline it is the
deterministic brief), triage parameter patches (each priced by the engine,
rejected if no saving), a grounded explanation of a cost row, a rephrased
playbook from an action allowlist, a proposed header map for a messy log, and a
Markdown paragraph in the shift brief. **Zero arithmetic changes.** The
deterministic fixtures and the parity panel prove it: the rupee in Excel, the
twin and the brief all come from the same engine, with or without AI enabled.
