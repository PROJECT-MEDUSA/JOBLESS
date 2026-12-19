# Paper Twin — Runbook

Everything runs locally in the browser: no API keys, no cloud, no network calls at runtime.
This runbook covers setup, the live demo, offline/PWA verification, install, troubleshooting, and the CI gate.

---

## 1. Two-minute setup

**Prerequisites:** Node.js 20.19+ (or 22.12+) and npm. Chrome or Edge for the PWA checks; desktop Excel for the workbook recalc proof.

```bash
npm ci          # install exact locked dependencies
npm run demo    # = npm run build && npm run preview
```

Then open **http://127.0.0.1:4173/**.

- `npm run demo` builds the production bundle into `dist/` and serves it with Vite preview on `127.0.0.1:4173` (strict port).
- `npm run dev` (port 5173) is for development only — the service worker is **not** registered in dev mode (`import.meta.env.PROD` guard), so test offline/PWA against the preview build.
- Stop the server with `Ctrl+C`.

First-run walkthrough (matches the 3-minute demo spine):
1. Capture / pick a sample sketch → 16×16 plan.
2. Twin stage → 3D floor, burn lens, one-click fix.
3. Shift log → drop the messy CSV, cost model + playbook.
4. Workbook stage → export the `.xlsx`, open in desktop Excel, edit the tariff cell, recalculate.

---

## 2. Offline / PWA test (the "Wi-Fi off" proof)

The PWA ships in `public/`:

| File | Purpose |
|---|---|
| `public/manifest.webmanifest` | name, `#0E0E10` theme, `standalone`, icons |
| `public/icons/icon.svg`, `icon-192.png`, `icon-512.png` | app icons (SVG is dependency-free; PNGs are generated from the same geometry) |
| `public/sw.js` | service worker, cache `paper-twin-v6` |
| `src/pwa.ts` | registration, install prompt, online/offline events |

### Steps

1. `npm run demo` and open http://127.0.0.1:4173/ in Chrome.
2. Open DevTools (`F12`) → **Application** → **Service Workers**.
   Confirm `sw.js` is listed as **activated and is running**.
   In the Console, `await navigator.serviceWorker.ready` resolves and `!!navigator.serviceWorker.controller` is `true` after the first load (the SW calls `clients.claim()`).
3. Check **Application → Cache Storage → `paper-twin-v6`**: it should contain `/`, `/index.html`, `/manifest.webmanifest`, `/icons/*`, `/samples/*`, the hashed `/assets/*` JS/CSS chunks, fonts (`.woff2`/`.woff`) and `golden-template-*.xlsx`.
   The worker discovers the built asset names from the HTML/CSS/JS at install time, so the **first** offline reload works without a warm-up reload.
4. Go offline: **Network** tab → Throttling → **Offline** (or **Application → Service Workers → Offline**).
5. Reload the page (`Ctrl+R`). It is served from the cache (navigation is network-first, falling back to cached `/index.html`).
6. Run the whole flow offline: Capture → Twin → Shift log → Export `.xlsx`. Confirm fonts still render (bundled via `@fontsource`, no Google Fonts) and the export downloads.
7. Optional console proof:
   ```js
   window.dispatchEvent(new Event('offline'));
   // any onOffline handler wired through initPwa() should show the OFFLINE badge
   ```

> **Test after a fresh build?** Always load the page once **online** after `npm run build` so the browser installs/updates the SW and fills `paper-twin-v6`, then toggle offline. If you changed `public/sw.js`, the browser picks it up on the next navigation (new SW installs, `skipWaiting`, old caches deleted on activate).

### Caching strategy (quick reference)

- **install** — precaches `/`, `/index.html`, `/manifest.webmanifest`, icons and sample files, then follows the built HTML → JS/CSS → fonts/xlsx references and caches them; `skipWaiting()`.
- **activate** — deletes every cache whose name is not `paper-twin-v6`; `clients.claim()`.
- **fetch** — only same-origin `GET`; `sw.js` is never cached; cross-origin requests are ignored.
  - `request.mode === 'navigate'` → **network-first**, fallback to cached `/index.html` then `/`.
  - everything else → **cache-first**; on miss fetch, cache when `res.ok`, and fall back to the cached copy if the network fails.
- Bump `VERSION` in `public/sw.js` (e.g. `paper-twin-v2`) when shell/public assets change so old caches are purged.

---

## 3. Installing the app

- **Chrome / Edge address bar:** click the install icon (monitor/arrow) at the right of the omnibox, or menu → *Cast, save and share → Install page as app*.
- **In-app button:** the UI wires `initPwa({ onInstallReady })` from `src/pwa.ts` to `#btn-install`. The button appears when the browser fires `beforeinstallprompt`; clicking it calls the deferred `prompt()`.
  `isStandalone()` returns `true` once the app runs in its own window, so the UI can hide the button.
- The installed app opens at `/` in a standalone window with theme colour `#0E0E10`.
- **Notes:** install prompts require a secure context — `http://127.0.0.1:4173/` and `http://localhost` qualify; a LAN IP over plain HTTP does not. If the button never appears, the app may already be installed, the prompt was dismissed, or Chrome's engagement heuristic has not fired yet — use the address-bar icon instead.

### API surface for the UI (`src/pwa.ts`)

```ts
export function isStandalone(): boolean;

export function initPwa(handlers?: {
  onInstallReady?: (install: () => Promise<void>) => void;
  onOffline?: (offline: boolean) => void;
}): void;
```

- `initPwa` is idempotent and safe to call from the UI even though `index.html` already loads `src/pwa.ts` as a module: listeners and the SW registration happen once, handlers are merged, and `onOffline` is invoked immediately with the current `!navigator.onLine`.
- If `beforeinstallprompt` fired before `initPwa` was called, `onInstallReady` is invoked right away with the stored installer.

---

## 4. Troubleshooting

| Symptom | Fix |
|---|---|
| **Port 4173 already in use** (`strictPort`) | Find and stop the old preview: `netstat -ano \| findstr :4173` then `taskkill /PID <pid> /F`. Or run on another port: `npm run preview -- --port 4174`. |
| **Fonts look like fallback system fonts offline** | Fonts are bundled (`@fontsource/space-grotesk`, `@fontsource/jetbrains-mono`) and precached by the SW. If missing: go online, DevTools → Application → Storage → **Clear site data**, reload once so `paper-twin-v6` is rebuilt, then retest offline. Confirm `*.woff2` entries exist in Cache Storage. |
| **Old build still shows after rebuild** | The SW is cache-first for assets and network-first for the page. DevTools → Application → Service Workers → **Unregister**, then Storage → **Clear site data**, hard reload (`Ctrl+Shift+R`). Or bump `VERSION` in `public/sw.js`. |
| **Excel COM automation fails** (`verify:xlsx`, "Microsoft Excel cannot access the file", `0x800A03EC`, or a missing `Desktop` folder error under a service/automation session) | Excel needs a desktop profile folder when driven via COM in a non-interactive session. In an **elevated** (Administrator) Command Prompt / PowerShell: `mkdir "C:\Windows\System32\config\systemprofile\Desktop"` (and for 32-bit Office also `mkdir "C:\Windows\SysWOW64\config\systemprofile\Desktop"`). Then re-run `npm run verify:xlsx`. On a normal interactive desktop session this is usually not needed. |
| **3D is slow / choppy** | Software WebGL (no GPU, remote desktop, headless e2e, battery saver) is slow — this is expected and is why the app has a low-power WebGL path. On the demo laptop: enable Chrome *Settings → System → Use graphics acceleration when available*, close other GPU-heavy tabs, and open the app with `?low=1` (or set `window.__PT_LOW_POWER__ = true`) to force the low-power renderer if the frame rate drops. The automated e2e run uses software WebGL and is intentionally slow. |
| **Install button missing** | See §3 — use the address-bar install icon; ensure you are on `127.0.0.1:4173` or `localhost` (not a LAN IP over HTTP), and that the app is not already installed. |
| **`npm run test:robust` fails with "No test files found"** | Those test files are added by other workstreams; use `npm test` until they exist. |

---

## 5. CI gate

```bash
npm run ci
```

`scripts/ci.mjs` (dependency-free, Windows + POSIX) runs, sequentially and with inherited output:

1. `npx tsc --noEmit` — strict TypeScript
2. `npx vitest run` — unit / golden / parity tests
3. `npm run build` — `tsc --noEmit && vite build`

It prints a PASS/FAIL table with timings and exits non-zero if any step fails (all steps still run so you see every failure in one pass). `RESULT: PASS` is the gate for tagging `v1.0-demo`.

Other checks (run separately, not part of `ci`):

```bash
npm run test:robust   # capture robustness + parity + import suites (once added)
npm run e2e           # Playwright e2e against the preview build
npm run verify:xlsx   # Excel COM parity (see troubleshooting for systemprofile Desktop)
```


---

## 6. 3D build reveal (P3.7)

When the twin is focused from the Detective (**Show in 3D Twin**, `#det-show-twin`) or via **Replay build** (`#btn-replay-build` in the twin rail bar), the existing Three.js twin plays a ~6.5 s build-up: floor tiles sweep in, machines rise/drop, the rail path draws itself, then the camera dollies to the affected machine with an orange halo pulse and lands in the normal bottleneck orbit.

- **Skip:** click the canvas or press `Esc` — the reveal lands on its normal final state (focused machine, bottleneck orbit).
- **Replay:** `#btn-replay-build` replays it for the selected machine (or the worst offender).
- **Reduced motion:** with `prefers-reduced-motion: reduce` the reveal jumps straight to the final state (`data-build-reveal="done"`, no `playing` phase).
- **State attribute:** `#twin[data-build-reveal]` is `playing` during the timeline and `done` afterwards (used by the e2e checks; no per-frame assertions).
- **Pure timeline math:** `buildRevealWeights`, `buildRevealStagger`, `resolveRevealTarget` in `src/twin.ts` (tested in `tests/twin-reveal.test.ts`).
- **No new assets / no AI / no new deps:** it animates the real twin built from the live cartridge (not the Blender GLBs).

Verify: `node scripts/e2e.mjs` includes three checks (reveal plays and finishes within ~10 s; Replay build + Esc skip; reduced motion jumps to done in <250 ms) and writes `out/e2e/16-reveal-mid.png` and `out/e2e/16-reveal-final.png`.

If the reveal looks like it never plays on a software-GL machine, check `prefers-reduced-motion` first — the app honours it and goes straight to the final state.
