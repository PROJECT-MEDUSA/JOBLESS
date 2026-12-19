# OpenAI Strategy — Paper Twin (research note, 18 Dec 2026)

Scope: read-only research + this file. No `src/` changes. Research queries run 17–18 Dec 2026.

**Event mismatch — settle first.** The repo targets **Catalyst 2026, Biratnagar, 19–20 Dec 2026** (3-minute live demos). The verified OpenAI rubric below is from **OpenAI Build Week** (Devpost, Jul 13–21 2026; winners ~12 Aug 2026) and the **Sea × OpenAI Regional Codex Hackathon** series (6-hour events, Nov–Dec 2026). These are different events. Use this doc only if the team is entering, or pitching to judges from, an OpenAI-bracket event; otherwise treat it as an optional-feature design note.

## 0. Verification status (read before quoting anything)

Verified directly:
- Official rules and challenge page: `https://openai.devpost.com/rules`, `https://openai.devpost.com/` (fetched 18 Dec 2026).
- Model release notes, OpenAI Help Center: `https://help.openai.com/en/articles/9624314-model-release-notes` (fetched 18 Dec 2026); model reference linked there: `https://developers.openai.com/api/docs/models`.
- Regional event coverage: BursaKL (KL event, 5 Dec 2026), Thai.com (Bangkok, 21 Nov 2026) — news reports, not official rules.
- Community interpretation with a useful four-criteria evidence map: `https://github.com/fridaypatrick/openevents/raw/refs/heads/main/docs/hackathon-checklist.md` (a team's own checklist, **not** official rules).

Not verified / do not assert:
- **No named OpenAI hackathon winners could be confirmed** from the official page (it lists judges, prizes and criteria but no winner list) or from search results. Treat the examples in §1.4 as patterns, not verified winners.
- Exact endpoint path strings and structured-output field names below come from prior API knowledge, not from a fetched current doc. Confirm at `https://developers.openai.com/api/docs` before any gateway code is written.
- Whether Nepal is on the current OpenAI API supported-countries list; check `https://platform.openai.com/docs/supported-countries`.
- GPT-6.3 Astra's exact model ID: the release note says to read it from the model reference; it does not print the ID.

## 1. Verified rubric → what we must prove

**Pass/fail gate (Stage One):** project "reasonably fits the theme and reasonably applies the required APIs/SDKs featured in the Hackathon."

**Scored stage (Stage Two):** four **equally weighted** criteria (~25% each). Tie-break order is the same as the list order.

| Criterion (verbatim wording, abbreviated) | What we must show |
|---|---|
| **Technological Implementation** — "how thoroughly and skillfully does the project use Codex... genuine effort and a working, non-trivial implementation?" | Dated commit history + `/feedback` Codex Session ID; README section on where Codex accelerated work and which product/engineering decisions were human. The existing 31-check exporter, parity panel and 58/58 tests are the non-trivial proof. |
| **Design** — "complete, coherent product experience — not just a technical proof of concept?" | One demo spine, no dead controls, the 4-stage flow, honest review strip, workbook parity panel. Do not add a loose AI panel that is not wired into the spine. |
| **Potential Impact** — "credible, specific case for solving a real problem for a real audience... based on what's demonstrated?" | A cited tariff, a realistic messy log, modelled NPR figures shown with formula and source, and one grounded context stat. Keep the "illustrative sample composite" disclosure (no customer, no signed pilot); do not upgrade it to a named factory. |
| **Quality of the Idea** — "creative and novel... differ from existing concepts?" | "Paper → twin → auditable workbook, offline." The novelty is the deterministic single source and the Excel proof, not the AI. |

**Build-time vs runtime (critical):** the rule is "Build any project with **Codex and GPT 5.6**." For pre-existing projects, work must be "meaningfully extended using Codex and/or GPT-5.6 after the Submission Period start date," with timestamped session logs / dated commits distinguishing prior work. The rules **do not explicitly require an OpenAI API call in the running app**. `README.md` already states AI coding assistance was used — that is the compliant claim. Adding a runtime OpenAI layer is optional engineering, not a qualification requirement.

**Demo/video constraint:** "less than three (3) minutes. Judges are not required to watch beyond three minutes"; public YouTube link; **audio required**, covering what was built and how **Codex and GPT-5.6** were used; no third-party trademarks or copyrighted music. The repo's 3-minute stage demo already fits; the **submitted video** needs a voiceover that explicitly names Codex and GPT-5.6.

**Regional variant (Sea × OpenAI):** six judging areas reported — problem fit, build quality, originality/insight, practical value, adherence to the stated directions, and Codex usage. Themes: autonomous/adaptive AI, AI-native products/operations, deep-domain AI. Higher weight on "Codex usage" than the Devpost rubric.

### 1.4 Examples — honest status
- **OpenEvents (Build Week 2026 entrant, not verified as a winner):** its public checklist maps each of the four criteria to evidence and explicitly separates "Codex/GPT-5.6 assisted development" from a runtime with "no OpenAI SDK, API key, or model call." That separation is the closest documented pattern to our position.
- **Sea × OpenAI regional events (KL/Bangkok):** coverage confirms team size 3–4, six-hour build, API-credit prizes and the six-area rubric above; it does not name winners.
- **Unverified:** named winning projects from OpenAI-bracket hackathons. Do not claim a specific project "won because of X" in the pitch.

## 2. Recommended API choices

Verified model facts (from OpenAI's release notes, fetched 18 Dec 2026):

| Need | Model | Endpoint | Why | Caveat |
|---|---|---|---|---|
| Sketch / image understanding | `gpt-6.2-astra` or `gpt-6.2-sol` (17 Nov 2026) — "both accept text and images and return text"; Responses **or** Chat Completions API | `POST https://api.openai.com/v1/responses` (preferred) or `/v1/chat/completions` | Only 2026 entries in the release notes that explicitly confirm text+image input on a named API surface | Use for **classification suggestions only**; the local CV pipeline remains the source of the 16×16 grid |
| Grounded explanation / Q&A | Same family, or `gpt-6.1-terra` (26 Oct 2026; visual reasoning, writing; listed API pricing $1/M input, $5/M output) | `/v1/responses` | Explain a formula chain in words, given a fixed fact pack; no arithmetic delegated | Never let it originate a rupee number |
| Structured JSON outputs | Responses API with `text.format = { type: "json_schema", name, schema, strict: true }`; Chat Completions equivalent is `response_format` | `/v1/responses` | Machine-readable, schema-checked descriptions; rejects free-form drift | Confirm current field names in the docs; keep schema small with enums |
| Voice / audio (optional, off) | Model ID **not verified** — check `/v1/audio/speech` docs | `/v1/audio/speech`, `/v1/audio/transcriptions` | Could read an explanation aloud; not needed for the 3-minute demo | Human voiceover is safer and satisfies the video rule |

`GPT-6.3 Astra` (11 Dec 2026) is the newest API model noted, for "coding, analysis and research"; the note does not print its ID — read it from `https://developers.openai.com/api/docs/models`. If the submission is to Build Week, name GPT-5.6 in the build-time narrative regardless of which runtime model is used, and name the runtime model accurately if shown.

**Gateway implications:** keep one server-side call path, enforce the JSON schema plus an application-level allow-list check on every number, time out at ~5 s, cache responses by a hash of the fact pack, and never put a key in the browser or repo.

## 3. Positioning: optional AI layer on a deterministic core

Present the pipeline as four boxes, in this order:

```
photo → local CV (16×16, confidence) → deterministic cost model → FACT PACK (integers, cell refs, source IDs)
                                                                     │
                                                    ┌────────────────┴────────────────┐
                                                    ▼                                 ▼
                                          Excel export (authoritative)      OPTIONAL AI explainer
                                                                            (text only, cached)
```

- The **fact pack** is the contract: `assetId, burnHr, riskPct, savedHr, formulaRef (Data!I6), sourceId`. Every value is computed locally first.
- The model returns prose plus **references back into the fact pack**. It is not used in export, risk scoring, CSV merging or the rail.
- Show an explicit boundary badge: `AI EXPLAINS · MODEL DOES NOT COMPUTE`, next to the existing `DETERMINISTIC · NO LLM IN THE MATH` badge.
- Show a **rejection case** on the QA sheet: a response that invents a number is rejected by the allow-list and replaced by cached text. A visible failure path reads as engineering; a smooth paragraph reads as a wrapper.
- Default toggle **OFF**. The AI layer is an explainability affordance for a user who asks "why this rupee?" — not a step in the demo spine.
- README must state, in one place: Codex/GPT-5.6 assisted building; runtime has no required network call; optional layer is cached and server-gated.

## 4. Hook and demo-beat changes vs `demo-kit/cue-card.md`

**New 15-second hook (replaces the verbatim hook in cue-card.md, keep the rest of the card):**

> "This is a Biratnagar floor sketch. Local code reads the grid; a deterministic model finds the line burning NPR 3,289 an hour. The workbook is computed right here, offline. The one optional OpenAI call only explains that number in words — it cannot change it."

**Beat changes (all other beats and proof lines stay as in `cue-card.md`):**

| Time | Change |
|---|---|
| 1:15–1:50 (Shift) | After expanding one ROI formula chain, open the optional explainer for **that same row**. Show the fact pack (5 fields), the cached one-paragraph explanation, and the line `cached · no network used on stage`. Reclaim the time by shortening the formula-chain scroll and dropping the Heatwave shock chip from the live spine. |
| 1:50–2:30 (Excel) | Add one sentence before the closer: "That explanation is text; the rupee you just edited in Excel came from the formula, not the model." |
| 2:30–3:00 (Offline) | If the AI toggle exists, show it **OFF** with the OFFLINE badge; do not attempt a live call. |
| Break-glass table | Add row: "AI layer unavailable / no key → toggle stays off; cached explanation on QA sheet; story unchanged." |

Do not add an AI beat to the 15-second hook if the entry is not an OpenAI-bracket event — the existing offline hook is stronger there.

## 5. Top five risks and mitigations

| Risk | Mitigation |
|---|---|
| **Hallucinated numbers** | Send only fact-pack integers; strict JSON schema; post-validate every numeric token against the allow-list; reject and fall back to cached text; no model output reaches `export.ts`, the risk model or the CSV merge; add an adversarial prompt test. |
| **API key exposure** | Key only in a server-side gateway env var; commit `.env.example` with empty values; secret-scan the repo and git history; rotate the key before the event; rate-limit; stage demo uses cache, so the laptop needs no key. |
| **Offline demo failure** | Optional layer defaults OFF; cache keyed by fact-pack hash is bundled and precached by the service worker; airplane-mode e2e covers the cache path; the 3-minute spine makes zero live calls. |
| **Latency** | Cache first; 5 s timeout with cached fallback; never block the workbook proof on a network response; if a live call is used in a side demo, preload during the earlier capture beat and record timings in `docs/PROOF.md`. |
| **Judge skepticism ("prompt wrapper")** | Lead with the Excel parity proof and the formula chain; show the fact pack, the allow-list rejection case and the README build-time/runtime separation; voiceover names Codex and GPT-5.6 build use; no "AI-powered" copy. |

## 6. Lead checklist

- [ ] Decide which event this targets; if not OpenAI-bracket, file this as a feature note only.
- [ ] Re-fetch `openai.devpost.com/rules` and the model reference on submission day; rules and model IDs move.
- [ ] Confirm Nepal eligibility and supported-country status; confirm track (Work & Productivity is the closest fit).
- [ ] Confirm exact endpoint paths and JSON-schema field names from `developers.openai.com/api/docs`.
- [ ] Keep `README.md` claim: build-time AI assistance, deterministic runtime, no required API key.
- [ ] Prepare dated commits + `/feedback` Codex Session ID; document prior vs new work.
- [ ] Export a GitHub-compatible license and grant judge access if the repo is private.
- [ ] Record a <3:00 public YouTube video with voiceover naming what was built, Codex use and GPT-5.6 use.
- [ ] If a gateway is prototyped: server-side key, `.env.example`, 5 s timeout, fact-pack hash cache, cached fixtures committed.
- [ ] Add an adversarial test: model returns an invented rupee value → rejected, cached text shown.
- [ ] Re-run `npm run ci`, `npm run e2e` with AI toggle OFF and ON (cache path), airplane mode on.
- [ ] Rehearse the revised hook and the one added Shift-stage beat from the printed cue card.
