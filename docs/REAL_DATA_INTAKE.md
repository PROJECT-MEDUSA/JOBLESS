# Real-data intake (one plant, one shift)

The model is only as credible as its inputs. This sheet is the fastest way to replace the sample numbers with one real plant's numbers — before a pilot or during week 1 of it (`demo-kit/PILOT_PLAN.md`).

> **Status (19 Dec 2026): not yet used.** No plant has been visited, no intake has been completed, and there is no named customer or signed pilot. "Biratnagar Works" in the app is an **illustrative sample composite** built from published Nepali industrial data and typical plastics-extrusion parameters — not data collected with this form. Everything below is the form for the first real plant.

**Rule:** no plant name, photo, bill or shift register goes into the repo without the plant owner's permission. If permission is given, record it below and in `public/samples/factory/sources.json`.

---

## 1. Plant and consent

| Field | Value |
| --- | --- |
| Plant name (or "anonymous unit") | |
| Contact / role | |
| Permission to use data in the demo? (yes/no) | |
| Permission to name the plant publicly? (yes/no) | |
| Date collected | |
| Collector | |

---

## 2. The four cost parameters

Ask the plant owner (or shift supervisor) for each figure and write down where it came from. Put the values in **Shift & What-If → Cost model** (or `Data!T6:T9` in the workbook).

| Parameter | Ask this | Plant's value | Source (bill / manager estimate / register) | Date |
| --- | --- | --- | --- | --- |
| Downtime NPR/hr | "When this line stops for an hour, how much profit do you lose?" | | | |
| Tariff NPR/kWh | "What do you pay per unit on your last bill?" (average landed rate is fine) | | | |
| Units per hour | "How many good units does the line make in a normal hour?" | | | |
| Margin NPR/unit | "What do you keep per unit after material and variable cost?" | | | |

Do **not** present a sample default (such as 12.5 NPR/kWh) as the plant's real rate. If the plant gives a range, write the range and use the low end. Until this table is filled from a real bill/register, every output is **modelled, not measured**.

---

## 3. One shift log (CSV or XLSX)

Use the plant's own register. The app parses messy logs, so do not clean it first. One row per machine per shift is ideal. Useful columns:

```
machine, zone, load_%, temp_C, scrap_%, power_kW, active
```

Accepted quirks: Nepali headers, Devanagari digits, `%` signs, amps (converted with 3-phase 415 V and power factor 0.85), repeated header rows, and blank cells (median-filled and logged). Unknown machines are listed as unmatched, not dropped.

If the plant has no digital register, copy one shift from the paper register into this CSV template: [`templates/shift-log-intake.csv`](../templates/shift-log-intake.csv).

---

## 4. One floor sketch

Print `templates/sketch-card-a4.svg`, fill it with the plant team (black = walls, red = bottleneck, blue = machines), and photograph it on a phone. Keep the black frame in the photo. If the camera is weak, paint the grid directly in **Twin → Inspect → Paint 16×16**.

---

## 5. One quote for the pitch

Write one or two sentences from the plant owner or supervisor, in their words:

> "..."

Use it as the opening line of the demo only after it is given. Do not invent a quote. No quote exists yet — today say "illustrative sample plant" and move on.

---

## 6. After the intake

1. Run the app: **01 Capture → Build twin**, then **03 Shift & What-If → drop the log**, then set the four values.
2. Export the workbook. Copy the `Export` row from the audit trail into the pitch notes.
3. Update `docs/SOURCES.md` §1 and §3 (values + source + date), `public/samples/factory/sources.json`, and `src/presets.ts` in the same change; remove the illustrative-sample disclaimer only once the values are genuinely the plant's.
4. Run `npm test` and `npm run ci`. Then open the exported `.xlsx` in desktop Excel and edit `Data!T7` once to prove it recalculates.
