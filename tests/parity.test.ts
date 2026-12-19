import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { buildXlsx, verifyWorkbookParity, type BuildOptions, type XmlParserLike } from '../src/export';
import { getPreset } from '../src/presets';

const templatePath = resolve(process.cwd(), 'templates', 'golden-template.xlsx');
const template = readFileSync(templatePath);
const dom = new JSDOM('');
const parser = new dom.window.DOMParser() as unknown as XmlParserLike;

describe('verifyWorkbookParity', () => {
  it('matches the JS twin for the PET preset workbook', async () => {
    const preset = getPreset('pet-plant');
    const res = await buildXlsx(template, preset, { parser });
    const parity = await verifyWorkbookParity(res.bytes, preset);
    expect(parity.mismatches).toEqual([]);
    expect(parity.ok).toBe(true);
    expect(parity.checked).toBeGreaterThanOrEqual(30);
  });

  it('matches every preset workbook', async () => {
    for (const id of ['pet-plant', 'cold-chain', 'civic-campus', 'works']) {
      const preset = getPreset(id);
      const res = await buildXlsx(template, preset, { parser });
      const parity = await verifyWorkbookParity(res.bytes, preset);
      expect(parity.mismatches, id).toEqual([]);
      expect(parity.ok, id).toBe(true);
    }
  });

  it('Dashboard IF-EVERY-ROW-GETS-ITS-FIX block is formula-driven and parity-checked', async () => {
    const preset = getPreset('pet-plant');
    const res = await buildXlsx(template, preset, { parser });
    const zip = await JSZip.loadAsync(res.bytes);
    const dash = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    // Cached values: 7,671 now -> 5,789 with every row fixed; 1,882/hr = 4,697,472/yr.
    const val = (ref: string): number => {
      const m = dash.match(new RegExp(`<c r="${ref}"[^>]*>[\\s\\S]*?<v>([^<]*)</v>`));
      return m ? Number(m[1]) : NaN;
    };
    expect(val('P10')).toBe(7671);
    expect(val('P11')).toBe(5789);
    expect(val('P12')).toBe(1882);
    expect(val('P13')).toBe(1882 * 2496);
    expect(val('P14')).toBe(65.3);
    expect(val('P15')).toBe(42.4);
    // The block is formulas, not pasted numbers.
    expect(dash).toMatch(/<c r="P11"[^>]*><f>SUM\(Data!\$AE\$6:\$AE\$45\)<\/f>/);
    expect(dash).toMatch(/<c r="P12"[^>]*><f>MAX\(0,P10-P11\)<\/f>/);
    const data = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
    expect(data).toMatch(/<c r="U6"[^>]*><f>IF\(D6&gt;68,68,D6\)<\/f>/);
    const parity = await verifyWorkbookParity(res.bytes, preset);
    expect(parity.checked).toBeGreaterThanOrEqual(100);
  });

  it('detects a tampered cached burn value in L6 (+50)', async () => {
    const preset = getPreset('pet-plant');
    const res = await buildXlsx(template, preset, { parser });
    const zip = await JSZip.loadAsync(res.bytes);
    const dataPath = 'xl/worksheets/sheet3.xml';
    const xml = await zip.file(dataPath)!.async('string');
    const cell = xml.match(/<c r="L6"[^>]*>[\s\S]*?<\/c>/);
    expect(cell).toBeTruthy();
    const oldV = cell![0].match(/<v>([^<]*)<\/v>/);
    expect(oldV).toBeTruthy();
    const bumped = Number(oldV![1]) + 50;
    const tamperedCell = cell![0].replace(/<v>[^<]*<\/v>/, `<v>${bumped}</v>`);
    zip.file(dataPath, xml.replace(cell![0], () => tamperedCell));
    const tampered = await zip.generateAsync({ type: 'uint8array' });

    const parity = await verifyWorkbookParity(tampered, preset);
    expect(parity.ok).toBe(false);
    const hit = parity.mismatches.find((m) => m.ref === 'L6');
    expect(hit).toBeTruthy();
    expect(hit!.actual - hit!.expected).toBeCloseTo(50, 5);
  });

  it('never throws on malformed bytes and reports a parse mismatch', async () => {
    const preset = getPreset('pet-plant');
    const parity = await verifyWorkbookParity(new Uint8Array([1, 2, 3, 4, 5]), preset);
    expect(parity.ok).toBe(false);
    expect(parity.mismatches.some((m) => m.ref === 'parse')).toBe(true);
  });

  it('appends assumptions/sources and audit trail to Read Me without breaking parity', async () => {
    const preset = getPreset('pet-plant');
    const opts: BuildOptions = {
      parser,
      sources: [
        { label: 'NEA tariff', detail: 'Industrial time-of-day', url: 'https://nea.org.np', accessed: '2026-12-17' },
        { label: 'Shift register', detail: 'Sunsari PET log, Dec 2026' },
      ] as unknown as NonNullable<BuildOptions['sources']>,
      audit: [
        { at: '2026-12-17T14:05:00', kind: 'export', label: 'Workbook', detail: '31/31 checks' },
        { at: 1765975500000, kind: 'param', label: 'Tariff', detail: '12.5 NPR/kWh' },
      ] as unknown as NonNullable<BuildOptions['audit']>,
    };
    const res = await buildXlsx(template, preset, opts);
    expect(res.checks.every((c) => c.ok)).toBe(true);
    const zip = await JSZip.loadAsync(res.bytes);
    const readme = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(readme).toContain('Assumptions &amp; sources');
    expect(readme).toContain('NEA tariff');
    expect(readme).toContain('Industrial time-of-day');
    expect(readme).toContain('https://nea.org.np');
    expect(readme).toContain('Audit trail');
    expect(readme).toContain('export');
    expect(readme).toContain('31/31 checks');
    // Existing template content must survive untouched.
    expect(readme).toContain('COLOR &amp; RISK LEGEND');
    expect(readme).toContain('Sheet-Engine');
    const parity = await verifyWorkbookParity(res.bytes, preset);
    expect(parity.ok).toBe(true);
  });
});
