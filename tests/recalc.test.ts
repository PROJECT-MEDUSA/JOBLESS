import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { buildXlsx, applyFixToAsset, type XmlParserLike } from '../src/export';
import { evaluateWorkbook } from '../src/formula-eval';
import { getPreset } from '../src/presets';
import { deriveAssets, type Cartridge, type Params } from '../src/types';

const templatePath = resolve(process.cwd(), 'templates', 'golden-template.xlsx');
const template = readFileSync(templatePath);
const dom = new JSDOM('');
const parser = new dom.window.DOMParser() as unknown as XmlParserLike;

async function petBytes(cart: Cartridge = getPreset('pet-plant')): Promise<Uint8Array> {
  const res = await buildXlsx(template, cart, { parser });
  return res.bytes;
}

function total(cart: Cartridge, params: Params = cart.params): number {
  return deriveAssets(cart.assets, params, 100).reduce((s, a) => s + a.burn, 0);
}

describe('Recalc Proof — the workbook re-evaluates its own Excel formulas', () => {
  it('re-evaluates every formula in the PET workbook with zero errors and matches the JS model', async () => {
    const cart = getPreset('pet-plant');
    const res = await evaluateWorkbook(await petBytes(cart));
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.cellsEvaluated).toBeGreaterThan(900);
    const v = (k: string): number => Number(res.values.get(k));
    // Data row 6 = Blow Moulder 1.
    expect(v('Data!L6')).toBe(3289);
    expect(v('Data!I6')).toBe(65.3);
    expect(v('Data!T17')).toBe(7671);
    expect(v('Data!T16')).toBe(3289);
    expect(String(res.values.get('Data!T14'))).toBe('Blow Moulder 1');
    // Apply-fix mirror + Dashboard block recomputed from formulas.
    expect(v('Data!AE6')).toBe(1933);
    expect(v('Dashboard!P11')).toBe(5789);
    expect(v('Dashboard!P12')).toBe(1882);
    expect(v('Dashboard!P13')).toBe(1882 * 2496);
    expect(v('Dashboard!B5')).toBe(7671);
    // Read Me headline formulas point at Data.
    expect(v('Read Me!B10')).toBe(7671);
  });

  it('honours a Data!T7 tariff override exactly like the JS model', async () => {
    const cart = getPreset('pet-plant');
    const res = await evaluateWorkbook(await petBytes(cart), { 'Data!T7': 15 });
    expect(res.errors).toEqual([]);
    const expected = total(cart, { ...cart.params, tariffNprKwh: 15 });
    expect(Number(res.values.get('Data!T17'))).toBe(expected);
    expect(Number(res.values.get('Dashboard!B5'))).toBe(expected);
    // Saved/yr in the apply-fix block also moves with the tariff.
    const fixed = deriveAssets(
      cart.assets.map((a) => applyFixToAsset({ ...a, load: Math.min(a.load, 100) })),
      { ...cart.params, tariffNprKwh: 15 },
      100,
    ).reduce((s, a) => s + a.burn, 0);
    expect(Number(res.values.get('Dashboard!P11'))).toBe(fixed);
    expect(Number(res.values.get('Dashboard!P12'))).toBe(Math.max(0, expected - fixed));
  });

  it('honours a Data!D6 load override and an inactive-row override', async () => {
    const cart = getPreset('pet-plant');
    const base = total(cart);
    const res = await evaluateWorkbook(await petBytes(cart), { 'Data!D6': 50 });
    expect(res.errors).toEqual([]);
    const jsAssets = cart.assets.map((a) => (a.id === 1 ? { ...a, load: 50 } : a));
    const expected = deriveAssets(jsAssets, cart.params, 100).reduce((s, a) => s + a.burn, 0);
    expect(Number(res.values.get('Data!T17'))).toBe(expected);
    expect(expected).toBeLessThan(base);
    // Turning row 1 off removes its burn and the worst offender changes.
    const off = await evaluateWorkbook(await petBytes(cart), { 'Data!H6': 0 });
    expect(off.errors).toEqual([]);
    expect(Number(off.values.get('Data!L6'))).toBe(0);
    expect(Number(off.values.get('Data!T17'))).toBe(base - 3289);
  });

  it('works for the Works preset (NEA tariff) with no placeholder assumptions', async () => {
    const cart = getPreset('works');
    const res = await evaluateWorkbook(await petBytes(cart));
    expect(res.errors).toEqual([]);
    expect(Number(res.values.get('Data!T17'))).toBe(7218);
    expect(Number(res.values.get('Dashboard!P11'))).toBe(5638);
  });
});
