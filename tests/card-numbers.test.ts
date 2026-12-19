import { describe, expect, it } from 'vitest';
import { cardRowsToCsv, type CardNumbersRow } from '../src/ui/card-numbers';
import { mergeCsv, parseCsv } from '../src/csv';
import { getPreset } from '../src/presets';
import { deriveAssets } from '../src/types';

describe('written-card numbers', () => {
  it('builds a headered CSV with one row per machine', () => {
    const rows: CardNumbersRow[] = [
      { name: 'Machine 2', load: 72, temp: 66, scrap: 3.2, kw: 34, active: 1 },
      { name: 'Bottleneck 1', load: 84, temp: 82, scrap: 5.5, kw: 58, active: 1 },
    ];
    const csv = cardRowsToCsv(rows);
    expect(csv.split('\n')[0]).toBe('machine,load,temp,scrap,kw,active');
    expect(csv).toContain('Machine 2,72,66,3.2,34,1');
    expect(csv).toContain('Bottleneck 1,84,82,5.5,58,1');
  });

  it('quotes machine names that contain commas or quotes', () => {
    const csv = cardRowsToCsv([{ name: 'Line "A", press', load: 50, temp: 40, scrap: 1, kw: 10, active: 0 }]);
    expect(csv).toContain('"Line ""A"", press",50,40,1,10,0');
  });

  it('merges written numbers into the twin by machine name and re-derives burn', () => {
    const preset = getPreset('pet-plant');
    const before = deriveAssets(preset.assets, preset.params, 100);
    const rows: CardNumbersRow[] = before.map((a) => ({
      name: a.name,
      load: Math.min(100, a.load + 5),
      temp: a.temp + 2,
      scrap: a.scrap + 0.5,
      kw: a.kw + 3,
      active: 1,
    }));
    const parsed = parseCsv(cardRowsToCsv(rows));
    const merged = mergeCsv(parsed, preset.assets);
    expect(parsed.headerFound).toBe(true);
    expect(merged.matched).toBe(rows.length);
    expect(merged.unmatchedRows).toBe(0);
    for (const a of merged.assets) {
      const row = rows.find((r) => r.name === a.name)!;
      expect(a.load).toBe(row.load);
      expect(a.temp).toBe(row.temp);
      expect(a.scrap).toBe(row.scrap);
      expect(a.kw).toBe(row.kw);
    }
    const after = deriveAssets(merged.assets, preset.params, 100);
    expect(after.reduce((s, a) => s + a.burn, 0)).toBeGreaterThan(before.reduce((s, a) => s + a.burn, 0));
  });
});
