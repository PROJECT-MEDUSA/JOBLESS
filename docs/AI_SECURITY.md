# AI security — Paper Twin

Scope: the **optional** local gateway in `server/ai-proxy.mjs`. The default app
is offline and deterministic; nothing here is required to build, test or demo it.

## Threat model

Assets: one OpenAI API key (billable, attributed to this project) and whatever
the user voluntarily sends to OpenAI. Attacker model: a curious page origin on
the demo laptop, a shoulder-surfer, or an accidentally committed file — not a
determined OS-level compromise. The gateway addresses the first two; the scan
and key hygiene below address the third.

## 1. Where the key lives

- The key is read from the gateway **process environment**, or from
  `server/.env` (simple `KEY=VALUE`, parsed by the gateway itself, no dotenv).
  `OPENAI_API_KEY` is never imported by `src/`, so it cannot enter the Vite
  browser bundle.
- `server/.env` is gitignored; only `*.example` templates are committed and they
  hold placeholders (`sk-REPLACE_ME`, `sk-...`).
- `GET /ai/health` returns only `hasKey`, never the value. Upstream errors pass
  through `redact()` before the client sees them; the startup log prints only
  whether a key is configured.
- Treat the gateway process as secret-bearing: run it on loopback, not a shared
  or network-facing host.

## 2. Network boundary

- The page sends every optional-AI request to `http://127.0.0.1:8787` only. It
  never calls `api.openai.com` directly and never includes a key in a request.
- The gateway binds to `127.0.0.1`. It adds CORS headers only for origins in
  `ALLOWED_ORIGIN`; default is `http://127.0.0.1:4173` and
  `http://localhost:4173` (the `npm run preview` origin). There is no wildcard,
  and a preflight from an unlisted origin gets `403`.
- If you use `npm run dev` on `:5173`, add that origin explicitly via
  `ALLOWED_ORIGIN`; do not widen it beyond the origins you actually need.

## 3. What leaves the machine

Only when the user explicitly asks for an AI feature:

| Task | Payload sent to OpenAI |
| --- | --- |
| `sketch` | the sketch image as a base64 `data:image/...` URL, after the user accepts the capture |
| `explain`, `playbook`, `report` | a locally derived fact pack of numbers and labels, plus prompt text |
| `log` | grounded facts; raw shift-log rows are not sent automatically |
| `voice` | optional audio `data:audio/...` URL, only after the user records/accepts it |

Rules: never shift-log raw rows unless the user clicks the AI map/log action;
importing a CSV or `.xlsx` into the app does not forward it. The model cannot
originate a rupee value — the prompt forbids new numbers and the fact pack is
the only numeric source. With no key or no gateway running, AI requests return
`503` and the deterministic core keeps working offline.

## 4. Data at rest

- No database and no server-side store of AI responses. Model output is shown
  in the UI and discarded; it never reaches `export.ts`, the risk model or the
  CSV merge.
- The audit trail (`src/audit.ts`) is a local, in-memory, append-only list. It
  is not uploaded, holds no key or raw payload, and lands in the exported
  workbook's Read Me appendix only when the user exports.
- Request bodies are capped at ~4 MB and upstream calls time out at 20 s.

## 5. Run the secret scan

```bash
node scripts/check-ai-secrets.mjs
```

Zero dependencies, deterministic. It walks the repo (skipping `node_modules/`,
`dist/`, `.git/`, `.venv/`, `out/` and binary formats, with a 2 MB per-file cap)
and exits 1 on any finding. It flags:

- `sk-` followed by 16+ alphanumerics (including `sk-proj-` / `sk-svcacct-`);
- a literal `Bearer sk-...` credential;
- `OPENAI_API_KEY` assigned a real value in a source/config file, outside
  `*.example` templates and docs examples with placeholder text;
- any `.env` file that is not a `*.example`.

Output is `AI SECRET SCAN: PASS`, or `AI SECRET SCAN: FAIL` plus `file:line` for
each hit. Matched values are redacted, never echoed into logs. A line carrying
`// ai-secret-scan: allow` (or `# ai-secret-scan: allow`) is intentionally
exempt — use it narrowly and say why. Run before committing and again before a
demo.

## 6. If a key leaks

1. Revoke it at <https://platform.openai.com/api-keys> immediately. Rotation is
   the only thing that makes a leaked key harmless.
2. Remove the value from the file, shell history, pasted chats and logs that
   exposed it. If it was ever committed, treat git history as compromised too.
3. Issue a new key, place it only in the gateway env or `server/.env`, and
   re-run the scan.
4. Check OpenAI usage/billing for unexpected spend.

## 7. Demo posture

Use a **throwaway key** with a hard spend cap (an OpenAI project spending limit)
and no access to production data. Prefer running with no key at all and showing
the `hasKey:false` / `503` path — the 3-minute spine makes no live call. Do not
leave the laptop logged into the OpenAI dashboard or a terminal whose scrollback
contains the key.

## 8. Honest limitation

A hackathon demo laptop holding a key is still a shared surface. Anyone with
the laptop, its unlocked session, shell history, a screen share or a shoulder
view can use that key. This gateway stops casual browser-side theft, not
physical or OS-level access. Do not leave it logged in, and rotate any key that
was on a demo machine after the event.
