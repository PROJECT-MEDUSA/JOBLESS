import { describe, expect, it } from 'vitest';
import { getPreset } from '../src/presets';
import { buildBriefHtml } from '../src/ui/brief';
import { sourcesFor } from '../src/sources';

describe('printable shift receipt', () => {
  it('states the PET before/after numbers from the deterministic model', () => {
    const html = buildBriefHtml(getPreset('pet-plant'), {
      parity: { ok: true, checked: 117 },
      checks: { ok: 31, total: 31 },
    });
    expect(html).toContain('PAPER TWIN · SHIFT RECEIPT');
    expect(html).toContain('Sunsari PET');
    expect(html).toContain('NPR 7,671/hr');
    expect(html).toContain('−NPR 1,356/hr');
    expect(html).toContain('Blow Moulder 1');
    expect(html).toContain('Data!U:AE');
    expect(html).toContain('117 cells checked, 0 mismatches');
    expect(html).toContain('31/31 passed');
    expect(html).toContain('https://erc.gov.np/');
  });

  it('tells the truth about the tariff used by each preset', () => {
    const pet = buildBriefHtml(getPreset('pet-plant'));
    expect(pet).toContain('sample placeholder');
    const works = buildBriefHtml(getPreset('works'));
    expect(works).toContain('NPR 8.55/kWh');
    expect(works).toContain('NEA 11 kV');
    expect(works).toContain('NPR 7,218/hr');
  });

  it('sourcesFor flags the tariff actually written to Data!T7', () => {
    const sample = sourcesFor({ params: { tariffNprKwh: 12.5 } }).find((s) => s.id === 'nea-tariff-2078')!;
    expect(sample.detail).toContain('NPR 12.5/kWh (Data!T7) — a sample placeholder');
    const nea = sourcesFor({ params: { tariffNprKwh: 8.55 } }).find((s) => s.id === 'nea-tariff-2078')!;
    expect(nea.detail).toContain('NPR 8.55/kWh (Data!T7) — the NEA 11 kV industrial normal-hour');
    // The full NEA source text survives (no 800-char cut).
    expect(nea.detail).toContain('Verify with latest NEA tariff order.');
  });
});
