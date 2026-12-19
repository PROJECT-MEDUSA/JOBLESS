import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { buildXlsx, type XmlParserLike } from '../src/export';
import { looksLikeXlsx, pastedTableToCsv, xlsxToCsv } from '../src/import';
import { getPreset } from '../src/presets';

const templatePath = resolve(process.cwd(), 'templates', 'golden-template.xlsx');
const template = readFileSync(templatePath);
const dom = new JSDOM('');
const parser = new dom.window.DOMParser() as unknown as XmlParserLike;

describe('pastedTableToCsv', () => {
  it('converts clipboard TSV with quoted cells and trims trailing empty columns/lines', () => {
    const tsv =
      'id\tname\tzone\tnote\t\t\r\n1\tBlow moulder\tZone A\t"say ""hi"", ok"\t\t\r\n2\tChiller\tZone B\tplain\t\t\r\n\r\n';
    expect(pastedTableToCsv(tsv)).toBe(
      'id,name,zone,note\n1,Blow moulder,Zone A,"say ""hi"", ok"\n2,Chiller,Zone B,plain',
    );
  });

  it('keeps comma-separated CSV and normalises CRLF', () => {
    const input = 'id,machine,zone\r\n1,"PET, line 2",Zone A\r\n\r\n';
    expect(pastedTableToCsv(input)).toBe('id,machine,zone\n1,"PET, line 2",Zone A');
  });

  it('quotes cells containing commas, quotes or newlines', () => {
    const tsv = 'a\tb\n1\t"x, y"\n2\t"he said ""go"""';
    expect(pastedTableToCsv(tsv)).toBe('a,b\n1,"x, y"\n2,"he said ""go"""');
  });

  it('handles an empty clipboard without throwing', () => {
    expect(pastedTableToCsv('')).toBe('');
    expect(pastedTableToCsv('\r\n\r\n')).toBe('');
  });
});

describe('xlsxToCsv', () => {
  it('exports the first worksheet (Read Me) of a built workbook to CSV', async () => {
    const preset = getPreset('pet-plant');
    const res = await buildXlsx(template, preset, { parser });
    const csv = await xlsxToCsv(res.bytes);
    expect(csv).toContain('PAPER TWIN');
    expect(csv).toContain('CARTRIDGE');
    expect(csv).toContain('Sunsari PET & Packaging');
    expect(csv).toContain("WHAT'S INSIDE");
    expect(csv.split('\n').length).toBeGreaterThan(10);
    // Never leaks raw XML markup or undecoded entities.
    expect(csv).not.toContain('<is>');
    expect(csv).not.toContain('&amp;');
  });

  it('recognises xlsx/xlsm file names', () => {
    expect(looksLikeXlsx('register.XLSX')).toBe(true);
    expect(looksLikeXlsx('shift.xlsm')).toBe(true);
    expect(looksLikeXlsx('shift.csv')).toBe(false);
    expect(looksLikeXlsx('')).toBe(false);
  });
});
