import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { buildXlsx, ExportValidationError, patchInlineStringCell, patchNumericCell, preflightCartridge, slugify, verifyWorkbookParity, type XmlParserLike } from '../src/export';
import { getPreset, getPresets } from '../src/presets';
import { mergeCsv, parseCsv } from '../src/csv';
import { sourcesFor } from '../src/sources';
import { deriveAssets, sanitizeText, type Cartridge } from '../src/types';

const templatePath = resolve(process.cwd(), 'templates', 'golden-template.xlsx');
const template = readFileSync(templatePath);
const dom = new JSDOM('');
const parser = new dom.window.DOMParser() as unknown as XmlParserLike;

function withMessyCsv(id: string): Cartridge {
  const base = getPreset(id);
  const rows = base.assets.map((a, i) => `${a.id},${a.name},${a.zone},${(a.load + i * 3) % 100},${a.temp},${a.scrap},${a.kw},${i === base.assets.length - 1 ? 0 : 1}`);
  const csv = ['id,machine,zone,load,temp,scrap,kw,active', ...rows].join('\n');
  const parsed = parseCsv(csv);
  const merged = mergeCsv(parsed, base.assets);
  return { ...base, assets: deriveAssets(merged.assets, base.params, 100) };
}

describe('template patching primitives', () => {
  it('replaces numeric and inline-string cells while preserving style', () => {
    const xml = '<row r="6"><c r="A6" s="32" t="n"><v>1</v></c><c r="Q6" s="33" t="inlineStr" /><c r="B6" s="7"/></row>';
    const a = patchNumericCell(xml, 'A6', 42);
    expect(a).toContain('<c r="A6" s="32" t="n"><v>42</v></c>');
    const b = patchInlineStringCell(a, 'Q6', 'Line A & "B" <hot>');
    expect(b).toContain('s="33"');
    expect(b).toContain('t="inlineStr"');
    expect(b).toContain('Line A &amp; "B" &lt;hot&gt;');
    expect(b).not.toContain('<hot>');
    const c = patchInlineStringCell(b, 'B6', 'x');
    expect(c).toContain('<c r="B6" s="7" t="inlineStr">');
    expect(() => patchNumericCell(c, 'Z99', 1)).toThrow(/not found/);
  });

  it('slugifies titles safely', () => {
    expect(slugify('Sunsari PET & Packaging / Unit 2')).toBe('sunsari-pet-packaging-unit-2');
    expect(slugify('???')).toBe('paper-twin');
  });
});

describe('pre-flight', () => {
  it('passes for every preset', () => {
    for (const preset of getPresets()) {
      const checks = preflightCartridge(preset);
      const failed = checks.filter((c) => !c.ok);
      expect(failed, `${preset.id}: ${JSON.stringify(failed)}`).toEqual([]);
    }
  });

  it('rejects a rail point inside a wall or off the floor', () => {
    const c = getPreset('pet-plant');
    const broken: Cartridge = { ...c, rail: c.rail.map((p, i) => (i === 5 ? { ...p, x: 0.5, y: 0.5 } : p)) };
    const failed = preflightCartridge(broken).filter((x) => !x.ok).map((x) => x.id);
    expect(failed).toContain('rail-bounds');
    expect(failed).toContain('rail-floor');
    expect(failed).toContain('rail-clearance');
  });
});

describe('XLSX build from golden template', () => {
  it('builds a valid workbook for each preset', async () => {
    for (const preset of getPresets()) {
      const result = await buildXlsx(template, preset, { parser });
      const failed = result.checks.filter((c) => !c.ok);
      expect(failed, `${preset.id}: ${JSON.stringify(failed)}`).toEqual([]);
      expect(result.fileName).toBe(`paper-twin-${preset.id}.xlsx`);
      expect(result.bytes.length).toBeGreaterThan(5000);

      const zip = await JSZip.loadAsync(result.bytes);
      expect(zip.file('xl/calcChain.xml')).toBeNull();
      // Sheet order: Read Me, Dashboard (new), Data, Map, Path.
      const data = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
      expect(data).toContain(preset.assets[0].name.replace(/&/g, '&amp;'));
      expect(data).toContain('t="inlineStr"');
      expect(data).toMatch(/<c r="T10"[^>]*><v>100<\/v><\/c>/);
      const wb = await zip.file('xl/workbook.xml')!.async('string');
      expect(wb).toContain('fullCalcOnLoad="1"');
      expect(wb).toContain('calcMode="auto"');
      // 40 data rows always written; rows beyond the real assets are open slots.
      const rowMatches = data.match(/<row r="(?:[6-9]|[1-3]\d|4[0-5])"/g) ?? [];
      expect(rowMatches.length).toBe(40);
      // Map has 18x18 patched numbers and Path has 100*3 patched numbers.
      const map = await zip.file('xl/worksheets/sheet4.xml')!.async('string');
      expect(map).toMatch(/<c r="A1"[^>]*><v>99<\/v><\/c>/);
      expect(map).toMatch(/<c r="R18"[^>]*><v>99<\/v><\/c>/);
      const pathXml = await zip.file('xl/worksheets/sheet5.xml')!.async('string');
      expect(pathXml).toMatch(/<c r="A101"[^>]*><v>[\d.]+<\/v><\/c>/);
      // Dashboard: 3 native charts + KPI cards bound to Data (never hardcoded numbers).
      const dash = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
      expect(dash).toContain('SHIFT DASHBOARD');
      expect(dash).toContain('Data!$T$17');
      expect(dash).toContain('Data!$T$14');
      const chartParts = Object.keys(zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p));
      expect(chartParts.length).toBe(3);
      const chartXml = (await Promise.all(chartParts.map((p) => zip.file(p)!.async('string')))).join('\n');
      expect(chartXml).toMatch(/'Data'!\$[A-Z]+\$6:\$[A-Z]+\$11/);
      expect(chartXml).toContain('Burn by machine');
      expect(chartXml).toContain('Where the burn goes');
      expect(chartXml).toContain('Risk index by machine');
      expect(chartXml).toMatch(/<valAx>[\s\S]*?<delete val="0"\s*\/>/);
      expect(chartXml).toContain('<majorGridlines>');
      expect(data).toContain('$H6=0');
      expect(map).toContain('A1=99');
      expect(result.checks.length).toBeGreaterThanOrEqual(26);
      expect(result.checks.some((c) => c.id === 'charts' && c.ok)).toBe(true);
    }
  });

  it('escapes hostile machine text and never emits raw markup', async () => {
    const base = withMessyCsv('pet-plant');
    const evil: Cartridge = {
      ...base,
      title: 'Unit <A> & "B"',
      assets: base.assets.map((a, i) =>
        i === 0 ? { ...a, name: '<script>&"x"', playbook: 'Check A & B <valve> \u0001 now' } : a,
      ),
    };
    const result = await buildXlsx(template, evil, { parser });
    const zip = await JSZip.loadAsync(result.bytes);
    const data = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
    expect(data).not.toContain('<script>');
    expect(data).toContain('&lt;script&gt;&amp;"x"');
    expect(data).toContain('Check A &amp; B &lt;valve&gt; now');
    const readme = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(readme).toContain('Unit &lt;A&gt; &amp; "B"');
  });

  it('throws ExportValidationError and changes nothing when pre-flight fails', async () => {
    const c = getPreset('cold-chain');
    const broken: Cartridge = { ...c, rail: c.rail.slice(0, 99) };
    await expect(buildXlsx(template, broken, { parser })).rejects.toBeInstanceOf(ExportValidationError);
  });

  it('keeps formulas Excel-2007-safe (no _xlfn, OFFSET, INDIRECT, volatile functions)', async () => {
    const result = await buildXlsx(template, withMessyCsv('civic-campus'), { parser });
    const zip = await JSZip.loadAsync(result.bytes);
    const sheetPaths = [
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
      'xl/worksheets/sheet3.xml',
      'xl/worksheets/sheet4.xml',
      'xl/worksheets/sheet5.xml',
    ];
    let formulaCount = 0;
    for (const p of sheetPaths) {
      const xml = await zip.file(p)!.async('string');
      for (const m of xml.matchAll(/<f\b[^>]*>([\s\S]*?)<\/f>/g)) {
        formulaCount++;
        const f = m[1];
        expect(f).not.toMatch(/_xlfn|_xlws|OFFSET\(|INDIRECT\(|NOW\(|TODAY\(|RAND\(|RANDBETWEEN\(|LET\(|LAMBDA\(|XLOOKUP\(|SEQUENCE\(/i);
        expect(f).not.toContain('@');
      }
    }
    expect(formulaCount).toBeGreaterThan(40 * 8);
  });

  it('sanitizeText keeps ampersands but strips control characters', () => {
    expect(sanitizeText('  Line & <Pack>\u0007  ', 64)).toBe('Line & <Pack>');
    expect(sanitizeText('x'.repeat(100), 64)).toHaveLength(64);
  });

  it('is byte-deterministic: same inputs produce an identical workbook', async () => {
    const cart = getPreset('pet-plant');
    const a = await buildXlsx(template, cart, { parser, sources: sourcesFor(cart) });
    const b = await buildXlsx(template, cart, { parser, sources: sourcesFor(cart) });
    expect(a.bytes.length).toBe(b.bytes.length);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    // The apply-fix mirror is stable too: same risk/burn on both builds.
    const zip = await JSZip.loadAsync(a.bytes);
    const data = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
    expect(data).toMatch(/<c r="AE6"[^>]*>[\s\S]*?<v>\d+<\/v><\/c>/);
  });

  it('embeds 3D model stills on the Dashboard drawing part without changing checks or parity', async () => {
    const cart = getPreset('pet-plant');
    // 1x1 PNG — enough to exercise the media part + drawing anchor + rels + content type.
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const result = await buildXlsx(template, cart, {
      parser,
      images: [
        { dataUrl: png, anchor: 'B48', widthPx: 960, heightPx: 540, name: '3D twin' },
        { dataUrl: 'not-an-image', anchor: 'B48', widthPx: 10, heightPx: 10 }, // malformed → skipped
      ],
      imagesTitle: '3D TWIN',
    });
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    expect(result.checks.length).toBe(31); // same check contract as a text-only export
    const zip = await JSZip.loadAsync(result.bytes);
    expect(zip.file('xl/media/image1.png')).toBeTruthy();
    expect(zip.file('xl/media/image2.png')).toBeNull();
    const drawing = await zip.file('xl/drawings/drawing1.xml')!.async('string');
    expect(drawing).toContain('<pic>');
    expect(drawing).toContain('r:embed="rIdImg1"');
    expect(drawing).toContain('<col>1</col>'); // anchor B → 0-based column 1
    expect(drawing).toContain('<row>47</row>'); // anchor row 48 → 0-based row 47
    expect(drawing).toContain('name="3D twin"');
    expect(drawing.match(/<oneCellAnchor>/g)?.length).toBe(4); // 3 charts + 1 picture
    const rels = await zip.file('xl/drawings/_rels/drawing1.xml.rels')!.async('string');
    expect(rels).toContain('Id="rIdImg1"');
    expect(rels).toContain('../media/image1.png');
    expect(rels).toContain('chart1.xml'); // chart rels kept
    const types = await zip.file('[Content_Types].xml')!.async('string');
    expect(types).toMatch(/<Default Extension="png" ContentType="image\/png" \/>/);
    const dash = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(dash).toContain('3D TWIN');
    const parity = await verifyWorkbookParity(result.bytes, cart);
    expect(parity.ok).toBe(true);
    expect(parity.mismatches).toEqual([]);
  });

  it('lands on Dashboard with named parameter cells, frozen headers and intact calcPr', async () => {
    const result = await buildXlsx(template, getPreset('pet-plant'), { parser });
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    const zip = await JSZip.loadAsync(result.bytes);
    const wb = await zip.file('xl/workbook.xml')!.async('string');

    // Sheet order is fixed; the workbook opens on Dashboard (index 1).
    expect([...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Read Me', 'Dashboard', 'Data', 'Map', 'Path',
    ]);
    expect(wb).toMatch(/<workbookView\b[^>]*activeTab="1"/);
    // calcPr replacement in export.ts must not disturb <definedNames>.
    expect(wb).toContain('<calcPr calcId="124519" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1" />');

    // Workbook-scoped names resolve to the five editable amber cells.
    const names: Record<string, string> = {
      Downtime_NPR_hr: '$T$6',
      Tariff_NPR_kWh: '$T$7',
      Units_per_hr: '$T$8',
      Margin_NPR_unit: '$T$9',
      Stress_pct: '$T$10',
    };
    for (const [name, ref] of Object.entries(names)) {
      expect(wb, name).toContain(`<definedName name="${name}">Data!${ref}</definedName>`);
    }

    const readme = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    const dash = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    const data = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
    expect(dash).toContain('tabSelected="1"');
    expect(readme).not.toContain('tabSelected="1"');
    // Data: rows 1-5 + ID/Machine columns stay put; Dashboard keeps its banner.
    expect(data).toMatch(/<pane xSplit="2" ySplit="5" topLeftCell="C6"/);
    expect(dash).toMatch(/<pane ySplit="2" topLeftCell="A3"/);
  });
});
