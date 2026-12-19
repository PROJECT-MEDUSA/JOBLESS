import { describe, expect, it } from 'vitest';
import {
  EXCEL_BRIDGE_DEFAULT,
  buildExcelExpected,
  bytesToBase64,
  compareExcelValues,
  excelBridgeBase,
  fetchExcelHealth,
  formatExcelNumber,
  mergePulledInputs,
  summarizeHeadline,
} from '../src/excel-bridge';
import { getPreset } from '../src/presets';
import { deriveAssets, type Asset, type Params } from '../src/types';

const PET = getPreset('pet-plant');

describe('live Excel bridge — expected cells', () => {
  it('builds the same headline numbers the workbook holds (PET preset)', () => {
    const exp = buildExcelExpected(PET);
    const byRef = new Map(exp.map((e) => [e.ref, e]));
    expect(byRef.get('Data!T14')?.value).toBe('Blow Moulder 1');
    expect(byRef.get('Data!T16')?.value).toBe(3289);
    expect(byRef.get('Data!T17')?.value).toBe(7671);
    expect(byRef.get('Data!T11')?.value).toBe(4);
    expect(byRef.get('Data!T18')?.value).toBeCloseTo(65.3, 1);
    expect(byRef.get('Dashboard!B5')?.value).toBe(7671);
    expect(byRef.get('Dashboard!P10')?.value).toBe(7671);
    expect(byRef.get('Dashboard!P11')?.value).toBe(5789);
    expect(byRef.get('Dashboard!P12')?.value).toBe(1882);
    expect(byRef.get('Dashboard!P13')?.value).toBe(1882 * 2496);
    expect(byRef.get('Dashboard!P15')?.value).toBeCloseTo(42.4, 1);
    expect(byRef.get('Data!AA6')?.value).toBeCloseTo(41.6, 1);
    expect(Number(byRef.get('Data!AE6')?.value)).toBeGreaterThan(0);
    // Placeholder rows beyond the 4 machines are checked as zero burn.
    expect(byRef.get('Data!L10')?.value).toBe(0);
    expect(byRef.get('Data!AE45')?.value).toBe(0);
  });

  it('covers every asset row for every preset without duplicate refs', () => {
    for (const id of ['pet-plant', 'cold-chain', 'civic-campus', 'works']) {
      const cart = getPreset(id);
      const exp = buildExcelExpected(cart);
      const refs = exp.map((e) => e.ref);
      expect(new Set(refs).size, id).toBe(refs.length);
      for (let i = 0; i < cart.assets.length; i++) {
        const r = 6 + i;
        for (const col of ['H', 'I', 'L', 'N', 'O', 'P', 'AA', 'AE']) {
          expect(refs, `${id} Data!${col}${r}`).toContain(`Data!${col}${r}`);
        }
      }
      expect(refs).toContain('Dashboard!P15');
    }
  });

  it('compares Excel values against the JS twin with tolerances and text', () => {
    const exp = buildExcelExpected(PET);
    const values: Record<string, unknown> = {};
    for (const e of exp) values[e.ref] = e.value;
    const exact = compareExcelValues(values, exp);
    expect(exact.mismatches).toBe(0);
    expect(exact.passed).toBe(exp.length);

    // Risk tolerance is 0.11: a 0.1 drift passes, 0.2 fails.
    const drift = { ...values, 'Data!I6': Number(values['Data!I6']) + 0.1 };
    expect(compareExcelValues(drift, exp).mismatches).toBe(0);
    const bad = { ...values, 'Data!I6': Number(values['Data!I6']) + 0.2 };
    const res = compareExcelValues(bad, exp);
    expect(res.mismatches).toBe(1);
    expect(res.rows.find((r) => !r.ok)?.ref).toBe('Data!I6');

    // Rupee cells are exact to the rupee (0.51 tolerance).
    expect(compareExcelValues({ ...values, 'Dashboard!P11': 5789.4 }, exp).mismatches).toBe(0);
    expect(compareExcelValues({ ...values, 'Dashboard!P11': 5790 }, exp).mismatches).toBe(1);

    // Text cells must match exactly; missing cells count as mismatches.
    expect(compareExcelValues({ ...values, 'Data!T14': 'Capsule Press' }, exp).mismatches).toBe(1);
    const missing = { ...values };
    delete missing['Data!T17'];
    expect(compareExcelValues(missing, exp).mismatches).toBe(1);
  });

  it('formats numbers and summarises the headline cells Excel returned', () => {
    expect(formatExcelNumber(4697472)).toBe('4,697,472');
    expect(formatExcelNumber(65.34, 1)).toBe('65.3');
    expect(formatExcelNumber(NaN)).toBe('—');
    const stats = summarizeHeadline({
      'Data!T14': 'Blow Moulder 1',
      'Data!T16': 3289,
      'Data!T17': 7671,
      'Dashboard!P11': 5789,
      'Dashboard!P12': 1882,
      'Dashboard!P13': 4697472,
      'Dashboard!P14': 65.3,
      'Dashboard!P15': 42.4,
    });
    const map = new Map(stats.map((s) => [s.label, s.value]));
    expect(map.get('Worst offender')).toBe('Blow Moulder 1');
    expect(map.get('Plant burn')).toBe('NPR 7,671/hr');
    expect(map.get('Saved / yr')).toBe('NPR 4,697,472');
    expect(map.get('Peak risk')).toBe('65.3 → 42.4');
    expect(summarizeHeadline({})).toEqual([]);
  });
});

describe('live Excel bridge — pull edits back into the twin', () => {
  const params: Params = { ...PET.params };
  const assets: Asset[] = PET.assets.map((a) => ({ ...a }));

  it('reports nothing when Excel still matches the twin inputs', () => {
    const pulled = {
      params: { ...params },
      rows: assets.map((a) => ({ id: a.id, load: a.load, temp: a.temp, scrap: a.scrap, kw: a.kw, active: a.active })),
    };
    const merged = mergePulledInputs(params, assets, pulled);
    expect(merged.changed).toEqual([]);
    expect(merged.params).toEqual(params);
    expect(merged.assets.map((a) => a.burn)).toEqual(assets.map((a) => a.burn));
  });

  it('applies an edited tariff and edited row inputs, and clamps them', () => {
    const pulled = {
      params: { tariffNprKwh: 9.5, downtimeNprHr: 2500, unitsPerHr: 600, unitMarginNpr: 18 },
      rows: [
        { id: 1, load: 80, temp: 88, scrap: 7, kw: 68, active: 1 },
        { id: 2, load: 150, temp: -99, scrap: -4, kw: 9999, active: 0 },
        { id: 999, load: 10 }, // unknown id — ignored
      ],
    };
    const merged = mergePulledInputs(params, assets, pulled);
    expect(merged.params.tariffNprKwh).toBe(9.5);
    expect(merged.params.downtimeNprHr).toBe(2500); // unchanged values are kept as-is
    expect(merged.params).not.toHaveProperty('stress'); // workbook stress is always baseline
    expect(merged.assets[0]).toMatchObject({ id: 1, load: 80, temp: 88, scrap: 7, kw: 68, active: 1 });
    expect(merged.assets[1]).toMatchObject({ id: 2, load: 100, temp: -25, scrap: 0, kw: 500, active: 0 });
    expect(merged.changed).toContain('tariff 12.5 → 9.5');
    expect(merged.changed.some((c) => c.includes('Blow Moulder 1 load'))).toBe(true);
    expect(merged.changed.some((c) => c.includes('Capsule Press active'))).toBe(true);
    expect(merged.changed.some((c) => c.includes('999'))).toBe(false);
    // The re-priced assets are what the twin recompiles from.
    const derived = deriveAssets(merged.assets, merged.params, 100);
    expect(derived.every((a) => Number.isFinite(a.burn) && a.burn >= 0)).toBe(true);
  });

  it('ignores malformed pulls instead of corrupting state', () => {
    const merged = mergePulledInputs(params, assets, { params: { tariffNprKwh: Number.NaN }, rows: [{ id: 1, load: Number.NaN }] });
    expect(merged.changed).toEqual([]);
    expect(merged.params.tariffNprKwh).toBe(params.tariffNprKwh);
    expect(merged.assets[0].load).toBe(assets[0].load);
  });
});

describe('live Excel bridge — transport helpers', () => {
  it('encodes workbook bytes to base64 like Node does', () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 1, 2, 250, 255]);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    const big = new Uint8Array(20_000).map((_, i) => i % 251);
    expect(bytesToBase64(big)).toBe(Buffer.from(big).toString('base64'));
  });

  it('defaults to the loopback bridge and resolves null when no bridge answers', async () => {
    expect(excelBridgeBase()).toBe(EXCEL_BRIDGE_DEFAULT);
    expect(EXCEL_BRIDGE_DEFAULT).toBe('http://127.0.0.1:8788');
    const health = await fetchExcelHealth('http://127.0.0.1:9', 400);
    expect(health).toBeNull();
  });
});
