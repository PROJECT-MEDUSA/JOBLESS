# Live Excel bridge + 3D models in the workbook

Two optional features connect Paper Twin to **real desktop Excel**:

1. **3D models inside the exported workbook** — built into every browser export (no setup).
2. **Live Excel bridge** — an optional local helper (`npm run excel`) that opens the workbook in desktop Excel, recalculates it there, verifies it in place, and pulls edits back into the twin.

Neither touches the deterministic offline core: with no bridge running, capture → twin → shift model → workbook export → in-app parity/recalc proofs work exactly as before.

---

## 1. 3D models in the workbook (always on for browser exports)

When you press **Download .xlsx workbook** (or the Excel bridge's **Open in Excel**), Paper Twin renders the 3D twin off-screen and embeds three stills on the **Dashboard** sheet, below the charts and the CFO table:

| Image | Anchor | Placed size | Source pixels | What it shows |
| --- | --- | --- | --- | --- |
| `3D twin — whole plant` | `B48` | 960 × 540 px | 1920 × 1080 (2× density) | Clean hero render of the whole floor (same 16×16 grid as the workbook) |
| `3D bottleneck close-up` | `B77` | 640 × 360 px | 1280 × 720 (2× density) | The worst machine framed in 3D, captioned with its name, NPR/hr, risk %, load %, °C |
| `3D machines — every model` | `B97` | 960 × ~610 px | 1300 × 820 contact sheet (2× cards) | Every machine (up to 6) as a 3D card with name + NPR/hr + risk % |

Stills are rendered at **2× the placed size** and encoded as JPEG quality 0.92, so they stay crisp in Excel at 100 % zoom, when zoomed in, and when printed — the same render pipeline (tone mapping, bloom, vignette) as the live twin.

A caption row `Dashboard!B47` reads **3D TWIN · RENDERED FROM THIS WORKBOOK'S 16×16 GRID — whole plant, worst machine, every machine**.

How it works (no SheetJS, no new dependencies):

- `twin.snapshot({ view, assetId, width, height })` (`src/twin.ts`) renders one clean still from the Three.js scene into a 2D canvas → JPEG data URL, then restores the live camera/renderer in the same tick. DOM labels are not captured, so the pictures are pure 3D models.
- `src/twin-images.ts` composes the caption bars and the machine contact sheet on a 2D canvas.
- `buildXlsx(template, cart, { images, imagesTitle })` (`src/export.ts`) appends `<oneCellAnchor><pic>…` entries to the Dashboard's existing drawing part (`xl/drawings/drawing1.xml`, which already holds the 3 charts), adds `xl/media/imageN.jpeg` parts, image relationships in `xl/drawings/_rels/drawing1.xml.rels`, and a `Default Extension="jpeg"` content type. The template's chart anchors, formulas, checks and parity are untouched.
- **No WebGL / render failure** → the image list is empty and the workbook exports without pictures, exactly as before.
- **CLI sample workbooks** (`scripts/make_samples.ts`, used by `npm run verify:xlsx`) stay text-only (~36.8 KB) because there is no WebGL in Node. Browser exports with the three stills are ~1.2–1.5 MB depending on machine count (2× density, JPEG q0.92).

Verified: browser export → `out/twin-in-excel/paper-twin-export.xlsx` (3 valid JPEGs, 6 anchors = 3 charts + 3 pictures, 956 formulas unchanged) and desktop Excel 16.0 opens it clean with `Dashboard.Shapes.Count = 6` (Chart 1–3 + the three named pictures). See `docs/PROOF.md` §7.

---

## 2. Live Excel bridge (optional, local-only)

```powershell
npm run excel        # starts http://127.0.0.1:8788 (Node built-ins only, no dependencies)
```

Then open the app (Workbook stage) — the **Live Excel bridge** panel appears:

| Button | What it does |
| --- | --- |
| **Check bridge** | Probes `GET /excel/health`. Probing is opt-in so an idle app never logs a failed fetch when the bridge is off: after one successful check the app remembers the bridge (localStorage) and re-probes automatically on later loads; set `window.__PT_EXCEL_ENDPOINT__` to force auto-probing. |
| **Open in Excel** | Builds the workbook (with the 3D stills), POSTs it to the bridge, which writes `out/live/<file>.xlsx` and opens it **visible** in desktop Excel, forces `CalculateFullRebuild`, and reads headline cells back (worst offender, plant burn, after-fix, saved/hr, saved/yr, peak risk). Excel stays open for the presenter. |
| **Verify in Excel** | If that workbook is open, recalculates and reads **the open workbook itself** (attaches by file moniker — no second Excel instance). Otherwise opens a hidden read-only copy. 116 cells per PET-sized plant are compared with the JS twin: rows `H/I/L/N/O/P`, apply-fix mirror `AA/AE`, empty-slot zeros, `T11/T14/T16/T17/T18`, `Dashboard!B5`, `P10:P15`. |
| **Pull edits from Excel** | Reads `Data!T6:T10` and rows `D:H` from the open workbook and re-prices the twin from those numbers (tariff, downtime, units/hr, margin, per-machine load/temp/scrap/kW/active). If a judge edits `Data!T7` in Excel, one click brings that tariff into the 3D twin, the cost model and the workbook. |
| **Close Excel file** | Closes that workbook in Excel (quits Excel if it was the last workbook). Unsaved edits are discarded; the source file on disk is never modified. |

### On-stage quick path (optional judge participation)

The bridge is off the judged 3-minute spine; use it only when a judge wants to change a number. The whole loop takes ~15 s:

1. `npm run excel` (already running in a terminal).
2. **04 Workbook → Check bridge** — click once; "EXCEL 16.0 · BRIDGE READY". The app remembers the bridge after this.
3. **Open in Excel** — the workbook (with the three 3D stills) opens **visible** and stays open.
4. In Excel, edit **`Data!T7`** from `12.5` to `9.5`. Click **Verify in Excel** (**116/116** cells agree), then **Pull edits from Excel** — the twin re-prices **NPR 7,671 → 7,230/hr**.
5. **Close Excel file** (discards unsaved edits; the file on disk is untouched). Press `1` to return to the PET preset if needed.

If the bridge is not running, skip it — the Parity proof and Recalc proof on the Workbook stage give the same audit trail without Excel.

### Architecture

```
src/ui/excel-panel.ts     lazy-loaded Workbook-stage panel (buttons, results table, status chip)
src/excel-bridge.ts       client: health probe, base64, expected cells, diff, pull-merge (pure helpers)
server/excel-bridge.mjs   localhost HTTP server on 127.0.0.1:8788 (Node built-ins only)
scripts/excel_bridge.ps1  desktop-Excel COM backend: version | open | verify [-Attach] | read | close
```

### HTTP API (all JSON, loopback only)

| Route | Body | Returns |
| --- | --- | --- |
| `GET /excel/health` | — | `{ ok, service: 'paper-twin-excel', available, excel: '16.0', live: { name, file, openedAt } \| null }` — fast (registry probe + 12 h cache file `out/live/.excel-cache.json`) |
| `POST /excel/open` | `{ fileName, dataBase64, refs? }` | `{ ok, excel, sheets, values, params, rows, fileName }` — workbook left open in Excel |
| `POST /excel/verify` | `{ fileName, dataBase64, refs, useLive? }` | `{ ok, excel, values, attached, live }` — live attach when that workbook is open, else hidden instance |
| `POST /excel/read` | `{ fileName? }` | `{ ok, excel, attached, file, params, rows, values }` |
| `POST /excel/close` | `{ fileName? }` | `{ ok, closed, remaining }` |

### Safety / boundaries

- Binds to **127.0.0.1 only**; CORS reflects only the local app origins (`:4173`, `:5173`, overridable with `EXCEL_ALLOWED_ORIGIN`).
- `fileName` must be a plain `.xlsx` basename (no slashes, no `..`); payload must be a ZIP (`.xlsx`) under 2 MB; `refs` are validated against `Sheet!A1` and capped at 400.
- Workbooks are written under `out/live/` (live) and `out/live/verify/` (hidden verify copies); the original exported file is never touched.
- `close` never saves (`Workbook.Close($false)`), so Excel edits are not written back to disk unless the presenter saves in Excel.
- Requires Windows + desktop Microsoft Excel for the bridge; on other platforms `/excel/health` reports `available: false` and the panel stays in its offline state.
- If desktop Excel is missing or the bridge is not running, the panel shows the offline state and every other workbook proof keeps working.

### Self-tests (recorded 18 Dec 2026, Excel 16.0)

| Command | Result |
| --- | --- |
| `node scripts/excel_bridge_selftest.mjs` (bridge running) | **14/14** — health, open, verify, read, close, CORS, invalid refs/name/bytes/JSON rejected (`out/excel-bridge-selftest.txt`) |
| `node scripts/excel_ui_probe.mjs` (preview + bridge) | **8/8** — panel ready, Open in Excel, Verify in Excel 116/116 cells agree, edit `Data!T7 = 9.5` in the open Excel → Pull edits → twin re-priced (NPR 7,671 → 7,230/hr), close (`out/excel-bridge-selftest-ui.txt`, screenshots in `out/excel-bridge/`) |
| `node scripts/excel_3d_probe.mjs` (preview) | **12/12** — browser export 1,219.4 KB, 3 valid JPEGs (2× density), 6 Dashboard anchors, 956 formulas unchanged (`out/twin-in-excel-selftest.txt`) |
| `npx vitest run tests/excel-bridge.test.ts` | **9/9** — expected cells vs workbook numbers, tolerances, pull-merge, base64, offline health |
