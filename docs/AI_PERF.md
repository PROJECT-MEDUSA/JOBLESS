# AI performance budget

The deterministic Paper Twin core stays fully offline. The optional AI layer must not turn the demo into a heavy web app. `scripts/ai-perf.mjs` enforces the budget below against a completed build.

## Why a budget at all

- **Hackathon laptop.** Judges run on a modest laptop, often with Wi-Fi off. A large initial bundle means longer parse/compile and more memory before the first frame, eating into the 60-second judge walkthrough in `docs/PROOF.md` §6.
- **SwiftShader E2E.** `scripts/e2e.mjs` drives system Chrome with software WebGL (SwiftShader) for the 3D twin. CPU rasterisation and a fat JS parse compete for the same cores, so small JS/CSS keeps E2E stable and fast.
- **Offline-first PWA.** `public/sw.js` precaches the app shell; every extra kB is copied into the cache and must stay in sync with the hashed asset list.

## Baseline measurement (no AI in the bundle)

Raw sizes confirmed from `dist/assets/`; gzip figures from the pre-wave record; `docs/PROOF.md` §1/§5 confirms the `three`-split Vite build and the offline, no-network-at-runtime design. Decimal kB (1000 B):

| Asset | raw | gzip (recorded) | gzip (zlib level 9, re-measured) |
| --- | ---: | ---: | ---: |
| Initial JS `index-*.js` | 459.40 kB | 152.53 kB | 152.25 kB |
| Three chunk `three-*.js` | 537.07 kB | 136.29 kB | 135.93 kB |
| CSS `index-*.css` | 137.21 kB | 41.84 kB | 41.62 kB |

`dist/index.html` marks `index-*.js` as the entry module and `three-*.js` as a `modulepreload`, so both are on the initial load path. Their gzip plus CSS is **~329.8 kB** at level 9 (the script measures this directly); the recorded figures sum to ~330.7 kB.

## Thresholds

Environment variables with defaults:

| Env var | Default | Meaning |
| --- | ---: | --- |
| `AI_JS_LIMIT_KB` | `180` | max gzip of the entry `index-*.js` |
| `AI_TOTAL_LIMIT_KB` | `360` | max gzip of all initial JS (`index` + `three`) + CSS |

The script **fails** (exit 1) only on a size breach. A static `from './ai/'` import in `src/main.ts` is a **warning**, not a failure, because a small UI wrapper may legitimately be imported eagerly.

> Current `dist/` (19 Dec 2026 post-fix follow-up, incl. P3.7 build reveal): entry JS **63.49 kB** gzip (limit 180 kB) and total initial JS+CSS **211.23 kB** gzip (limit 360 kB) — **PASS** (`node scripts/ai-perf.mjs`). `three` (136.11 kB gzip), the `twin` module (**68.77 kB** gzip; P3.7 adds ~3.4 kB gzip to this lazy chunk only), AI discovery, the AI modules, the Excel bridge client (`src/excel-bridge.ts`) and the Excel panel (`src/ui/excel-panel.ts`) are lazy chunks and are not on the initial path; `three`/`twin` are loaded by `initTwin()` on demand. Limits unchanged (180/360). Historical (18 Dec, before lazy-loading): entry 175.33 kB / total 357.34 kB. The total limit moved 350 → 360 kB for the Excel bridge feature and was not raised again. Re-run the script after any UI/CSS growth.

## Run

```sh
npm run build && node scripts/ai-perf.mjs
```

The script does not build or serve — it only inspects an existing `dist/`.

## Keeping the budget

- **Dynamic-import AI modules.** Use `await import('./ai/...')` from an event handler, not a top-level `from './ai/...'`. Lazy chunks are absent from `dist/index.html`, so they do not count toward the initial budget.
- **No heavy SDK in the browser.** `server/ai-proxy.mjs` is a separate local process using Node built-ins only. The browser does a small `fetch` to loopback; no HTTP/crypto libs, no SDK, no API key ship to the client.
- **No bundled prompts over a few kB.** Keep prompt templates in the gateway or `public/`, not as string literals in `src/ai/*`; large literals inflate the entry chunk and defeat the budget.
- **Service worker sync.** `public/sw.js` discovers hashed JS/CSS from the HTML and also has a `PUBLIC_EXTRA` list plus `VERSION`. If a lazy AI chunk must work offline, add it there and bump `VERSION`, or the offline reload will miss it.

## Why a separate gateway keeps the browser bundle small

`npm run ai` runs `server/ai-proxy.mjs` as its own Node process. It owns the configured OpenAI, Gemini or Groq key, HTTP plumbing and JSON shaping. The browser bundle holds only a thin `src/ai/client.ts` wrapper that POSTs to loopback. SDKs, credential handling and prompt text therefore never enter `dist/assets/`, which is why the initial budget can stay near the pre-wave baseline even with AI enabled.
