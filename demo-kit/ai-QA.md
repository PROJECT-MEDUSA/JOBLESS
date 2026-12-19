# Judge Q&A — the optional AI layer (8 questions)

Short, honest answers. If a control isn't on screen, say so — don't bluff.
These extend `QA.md` (which still answers the core, offline questions).

> **Default state:** no AI call happens on a normal page load. The judged 3-minute demo can run two ways: **live AI** (`npm run ai` with a key, URL `?ai=1`) for the paper-slip read and AI triage, or **offline** — the slip sample buttons load cached reads ("cached read — offline sample") and triage falls back to the deterministic top-3 plan. The hidden drawer (`#ai-section`) is off the stage path. The core passes **177/177 unit tests** in 15 files (including 29 `ai` + 21 `ai-triage` + 14 `ai-logvision` + 14 `ai-guard`) and 53/53 browser checks with no gateway running.

---

**1. "Is the AI real?"**
Yes, when you choose to enable it: a local gateway holds a provider API key and makes real API calls (OpenAI, Gemini or Groq — see `docs/AI_SETUP.md`). With no key or no gateway, it is genuinely offline — the deterministic core does not change; slip samples are cached reads and triage shows the deterministic top-3 plan. So the honest answer is "optional and real when configured; absent otherwise," not "AI-powered."

**2. "Which model?"**
Per `docs/AI_SETUP.md`: **gpt-4o-mini** for text (explain / playbook / log /
report), **gpt-4o** for the vision sketch task, **gpt-4o-mini-transcribe** for
voice. All chat calls use JSON mode at `temperature: 0.2`, with one retry on
malformed JSON. Models are overridable via env vars on the gateway. Other model
names in research notes are not part of this contract.

**3. "What data leaves the laptop?"**
Only what a user explicitly sends through an AI task, and only via the loopback
gateway to the provider: for `sketch`, a base64 PNG of the 16×16 capture with
`detail: 'low'`; for `logvision` (paper-slip reader), a downscaled JPEG of the
slip photo; for `triage`, the engine's fact pack plus up to 6 candidate machines
(before/after values, burn, risk) and applied slip findings; for
`explain`/`playbook`/`report`, a small fact pack of locally computed numbers,
names and `Data!` cell refs; for `log`, a small header fact pack (labels,
delimiter, row count), not the full log; for `voice`, a short base64 audio clip
that is not stored. The API key stays in the gateway process. No telemetry, no
analytics, no `.xlsx`, no full scene. With the gateway off, nothing is
transmitted.

**4. "Can it invent numbers?"**
It can try; the app rejects it. Every returned number is checked against a fact
pack built from the deterministic engine (plus a few documented constants like
`100`, `0.4`, `0.3`, `2496`). An ungrounded figure causes the answer to be
discarded and replaced with a locally built deterministic answer carrying real
cell refs. Cell references are whitelisted to cells that actually exist;
playbook actions are whitelisted to the engine's own actions. The paper-slip
reader is schema- and range-checked (`guardLogVision`) and only produces a diff
table a human applies. For triage, `guardTriage` accepts only the 5 patchable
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
with `aiUsed: false`. The paper-slip reader says "AI offline — photo not read.
Use a sample slip." and never silently substitutes a sample; the cached sample
slips (`#btn-cap-slip-sample-night`) are a separate button labelled "cached read
— offline sample". AI triage shows the deterministic top-3 plan labelled
"Deterministic engine plan — AI offline". Capture → twin → shift model →
workbook → export run fully offline with Wi-Fi off, and the workbook is still
5 sheets, 956 live formulas, 31/31 checks, byte-identical rebuilds. You can also
force AI off with `window.__PT_AI_DISABLED__ = true`; point at another gateway
with `window.__PT_AI_ENDPOINT__` or `?ai=<loopback-url>`.

**7. "How is this not just a prompt wrapper?"**
Because the wrapper is the least important part. Every number is computed
first by the deterministic model and the exported workbook; the model only
rephrases those facts, reads fields from a slip into a reviewable diff, or
proposes parameter patches. It never touches `export.ts`, the risk or burn
formula, the CSV merge, the rail, or `applyPlaybook()`. Triage patches are
priced by the engine (`verifyPatch`) and rejected if they don't cut burn; the
slip diff is applied only when a human clicks Apply. There is a post-hoc
allow-list check with a rejection path, and the in-app Parity proof re-parses
the `.xlsx` and diffs every numeric cell against the JS twin — zero mismatches,
and all four preset workbooks plus a browser-downloaded workbook matched cell
by cell after a full recalculation in desktop Excel 16.0 (4/4, 0 error
literals). That audit chain is the engineering; the AI is a proposal layer.

**8. "What did the AI actually change?"**
Proposals only: a reviewable grid proposal, slip fields shown as a diff table
(8 field changes on the night-slip sample; applied only when you click Apply),
triage parameter patches (each priced by the engine, rejected if no saving), a
grounded explanation of a cost row, a rephrased playbook from an action
allowlist, a proposed header map for a messy log, and a Markdown paragraph in
the shift brief. **Zero arithmetic changes.** The deterministic fixtures and the
parity panel prove it: the rupee in Excel, the twin and the brief all come from
the same engine, with or without AI enabled.
