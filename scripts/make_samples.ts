/**
 * Write sample workbooks (one per preset) + expected-value JSON into out/ so
 * scripts/verify_xlsx.ps1 can open them in desktop Excel and compare every
 * formula result against the JS twin.
 */
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { getPresets } from '../src/presets';
import { buildXlsx, applyFixToAsset } from '../src/export';
import { triagePointer } from '../src/compiler';
import { deriveAssets, worstOffender, type Cartridge } from '../src/types';
import { sourcesFor } from '../src/sources';

const dom = new JSDOM('');
const parser = { parseFromString: (text: string, type: string) => new dom.window.DOMParser().parseFromString(text, type) };

async function main(): Promise<void> {
  const root = path.resolve(import.meta.dirname, '..');
  const outDir = path.join(root, 'out');
  const tplPath = path.join(root, 'templates', 'golden-template.xlsx');
  fs.mkdirSync(outDir, { recursive: true });
  // remove stale workbooks so verify_xlsx.ps1 only sees fresh samples
  for (const f of fs.readdirSync(outDir)) {
    if (/^paper-twin-.*\.xlsx$/.test(f) || /^expected-.*\.json$/.test(f)) fs.rmSync(path.join(outDir, f));
  }
  const template = new Uint8Array(fs.readFileSync(tplPath));
  for (const raw of getPresets()) {
    // Pin the build-time note to 0 ms so the same inputs always produce a
    // byte-identical workbook (the only non-deterministic field in an export is
    // the measured compile time, plus the user's local audit trail).
    const c: Cartridge = { ...raw, meta: { ...raw.meta, compileMs: 0 } };
    // Pass the same assumption sources the browser export embeds, so the
    // COM-verified workbooks match a real in-app export (Read Me appendix).
    const res = await buildXlsx(template, c, { parser, sources: sourcesFor(c) });
    const file = path.join(outDir, res.fileName);
    fs.writeFileSync(file, res.bytes);
    const worst = worstOffender(c.assets);
    const pointer = triagePointer(c, worst?.nearestRailT ?? 0);
    const totalBurn = c.assets.reduce((s, a) => s + a.burn, 0);
    const peakRisk = Math.max(0, ...c.assets.map((a) => a.risk));
    const activeCount = c.assets.filter((a) => a.active).length;
    // Apply-fix mirror (Data!AA/AE + Dashboard O9:Q15) — the same transform the
    // template's U:AE formulas compute (applyFixToAsset == previewPlaybook).
    const fixedNorm = c.assets.map((a) => applyFixToAsset(a));
    const fixedById = new Map(deriveAssets(fixedNorm, c.params, 100).map((a) => [a.id, a]));
    const fixedRows = c.assets.map((a) => {
      const fm = fixedById.get(a.id)!;
      return { risk: fm.risk, burn: fm.burn };
    });
    const fixedTotal = fixedNorm.reduce((s, a) => s + (fixedById.get(a.id)?.burn ?? 0), 0);
    const fixedPeak = Math.max(0, ...fixedNorm.map((a) => fixedById.get(a.id)?.risk ?? 0));
    const savedHr = Math.max(0, totalBurn - fixedTotal);
    const expected = {
      title: c.title,
      rows: c.assets.map((a) => ({
        id: a.id,
        name: a.name,
        active: a.active,
        risk: a.risk,
        burn: a.burn,
        energy: a.energy,
        scrapLoss: a.scrapLoss,
        riskCost: a.riskCost,
        railT: a.nearestRailT,
      })),
      fixed: fixedRows,
      summary: {
        worstName: worst?.name ?? '',
        worstId: worst?.id ?? 0,
        worstBurn: worst?.burn ?? 0,
        worstPlaybook: worst?.playbook ?? '',
        totalBurn,
        peakRisk,
        activeCount,
        pointer,
        fixedTotal,
        savedHr,
        savedYr: savedHr * 2496,
        peakRiskNow: peakRisk,
        peakRiskAfter: fixedPeak,
      },
      grid: Array.from({ length: 18 }, (_, y) => {
        const row: number[] = [];
        for (let x = 0; x < 18; x++) {
          if (x === 0 || x === 17 || y === 0 || y === 17) row.push(99);
          else row.push(c.grid[(y - 1) * 16 + (x - 1)]);
        }
        return row;
      }),
      rail: c.rail.map((p) => ({ x: p.x, y: p.y, yaw: p.yaw })),
    };
    const expPath = path.join(outDir, res.fileName.replace(/^paper-twin-/, 'expected-').replace(/\.xlsx$/, '.json'));
    fs.writeFileSync(expPath, JSON.stringify(expected, null, 1));
    const failed = res.checks.filter((k) => !k.ok);
    console.log(`wrote ${res.fileName} (${(res.bytes.length / 1024).toFixed(1)} KB) · ${c.assets.length} assets · worst '${worst?.name}' NPR ${worst?.burn}/hr · checks ${res.checks.length - failed.length}/${res.checks.length} · pointer step ${pointer.step} (T ${(worst?.nearestRailT ?? 0).toFixed(1)}) · fix all ${totalBurn} -> ${fixedTotal}/hr (saved ${savedHr}/hr = ${savedHr * 2496}/yr, peak risk ${peakRisk} -> ${fixedPeak})`);
    if (failed.length) throw new Error(`checks failed for ${c.id}: ${failed.map((f) => f.id).join(', ')}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
