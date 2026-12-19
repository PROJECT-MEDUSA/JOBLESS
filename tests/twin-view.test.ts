import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { getPreset } from '../src/presets';
import { previewPlaybook } from '../src/ui/shift-lab';
import {
  TWIN_PALETTE,
  bindTwinView,
  renderTwinView,
  renderTwinViewHtml,
  type TwinViewOptions,
} from '../src/ui/twin-view';
import { renderSheetOther } from '../src/ui/workbook-view';
import { GRID, WALL, worstOffender, type Cartridge } from '../src/types';

const pet = () => getPreset('pet-plant');

describe('Twin View model (renderTwinView)', () => {
  it('is deterministic: same input produces identical JSON', () => {
    const cart = pet();
    const combos: TwinViewOptions[] = [
      { lens: 1, angle: 0, applyFix: false },
      { lens: 2, angle: 1, applyFix: false },
      { lens: 3, angle: 2, applyFix: true },
      { lens: 2, angle: 0, applyFix: true },
    ];
    for (const opts of combos) {
      const a = JSON.stringify(renderTwinView(cart, opts));
      const b = JSON.stringify(renderTwinView(cart, opts));
      expect(a).toBe(b);
    }
    // Default options are stable too.
    expect(JSON.stringify(renderTwinView(cart))).toBe(JSON.stringify(renderTwinView(cart, { lens: 2, angle: 0, applyFix: false })));
  });

  it('emits 256 cells with row/col in range, valid material*10+band codes and palette entries', () => {
    const cart = pet();
    for (const lens of [1, 2, 3] as const) {
      for (const angle of [0, 1, 2] as const) {
        for (const applyFix of [false, true]) {
          const res = renderTwinView(cart, { lens, angle, applyFix });
          expect(res.cells).toHaveLength(GRID * GRID);
          res.cells.forEach((cell, i) => {
            expect(cell.row).toBe(Math.floor(i / GRID));
            expect(cell.col).toBe(i % GRID);
            expect(cell.label.length).toBeGreaterThan(0);
            expect(cell.code).not.toBe(0);
            const material = Math.floor(cell.code / 10);
            const shade = cell.code % 10;
            expect(material).toBeGreaterThanOrEqual(1);
            expect(material).toBeLessThanOrEqual(6);
            expect(shade).toBeGreaterThanOrEqual(0);
            expect(shade).toBeLessThanOrEqual(3);
            expect(TWIN_PALETTE[cell.code]).toBeTruthy();
            expect(TWIN_PALETTE[cell.code].hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
          });
          expect(res.legend.length).toBeGreaterThan(0);
          for (const l of res.legend) {
            expect(TWIN_PALETTE[l.code]).toBeTruthy();
            expect(l.hex).toBe(TWIN_PALETTE[l.code].hex);
            expect(l.label).toBe(TWIN_PALETTE[l.code].label);
          }
        }
      }
    }
  });

  it('maps every WALL cell of cart.grid to the wall material', () => {
    const cart = pet();
    const res = renderTwinView(cart, { lens: 1, angle: 0, applyFix: false });
    let wallCount = 0;
    for (let i = 0; i < GRID * GRID; i++) {
      if (cart.grid[i] === WALL) {
        wallCount++;
        const code = res.cells[i].code;
        expect(Math.floor(code / 10)).toBe(3);
      }
    }
    expect(wallCount).toBeGreaterThan(0);
  });

  it('applyFix cools the worst asset cells and plant burn equals previewPlaybook engine sums (PET)', () => {
    const cart = pet();
    const worst = worstOffender(cart.assets)!;
    expect(worst).toBeTruthy();

    const before = renderTwinView(cart, { lens: 1, angle: 0, applyFix: false });
    const after = renderTwinView(cart, { lens: 1, angle: 0, applyFix: true });

    const totalBefore = cart.assets.reduce((s, a) => s + a.burn, 0);
    const totalAfter = cart.assets.reduce((s, a) => s + previewPlaybook(a, cart.params).afterBurn, 0);

    expect(before.totalBefore).toBe(totalBefore);
    expect(before.totalAfter).toBe(totalAfter);
    expect(after.totalBefore).toBe(totalBefore);
    expect(after.totalAfter).toBe(totalAfter);
    expect(before.plantBurn).toBe(totalBefore);
    expect(after.plantBurn).toBe(totalAfter);
    expect(after.plantBurn).toBeLessThan(before.plantBurn);
    expect(before.cooledAssetId).toBeNull();
    expect(after.cooledAssetId).toBe(worst.id);

    // Cells belonging to the worst asset switch to the cooled material (60).
    let worstCells = 0;
    for (let i = 0; i < GRID * GRID; i++) {
      if (cart.grid[i] === worst.id) {
        worstCells++;
        expect(before.cells[i].code).not.toBe(60);
        expect(after.cells[i].code).toBe(60);
        expect(after.cells[i].label).toContain(worst.name);
      }
    }
    expect(worstCells).toBeGreaterThan(0);

    // The legend gains the cooled swatch only when the fix is applied.
    expect(before.legend.some((l) => l.code === 60)).toBe(false);
    expect(after.legend.some((l) => l.code === 60)).toBe(true);

    // Other cells stay unchanged.
    for (let i = 0; i < GRID * GRID; i++) {
      if (cart.grid[i] !== worst.id) expect(after.cells[i].code).toBe(before.cells[i].code);
    }
  });

  it('lenses and camera angles change the voxel shading deterministically', () => {
    const cart = pet();
    const l1 = renderTwinView(cart, { lens: 1, angle: 0 });
    const l2 = renderTwinView(cart, { lens: 2, angle: 0 });
    const l3 = renderTwinView(cart, { lens: 3, angle: 0 });
    expect(l1.cells.map((c) => c.code)).not.toEqual(l2.cells.map((c) => c.code));
    expect(l2.cells.map((c) => c.code)).not.toEqual(l3.cells.map((c) => c.code));
    const a0 = renderTwinView(cart, { lens: 1, angle: 0 });
    const a1 = renderTwinView(cart, { lens: 1, angle: 1 });
    const a2 = renderTwinView(cart, { lens: 1, angle: 2 });
    expect(a0.cells.map((c) => c.code)).not.toEqual(a1.cells.map((c) => c.code));
    expect(a0.cells.map((c) => c.code)).not.toEqual(a2.cells.map((c) => c.code));
  });
});

describe('Twin View HTML (renderTwinViewHtml / renderSheetOther)', () => {
  it('contains the header, controls, grid, legend and preview-only footnote', () => {
    const cart = pet();
    const html = renderTwinViewHtml(cart, { lens: 2, angle: 0, applyFix: false });
    expect(html).toContain('EXCEL-NATIVE VOXEL CUTAWAY · PREVIEW — THE .XLSX IS UNCHANGED');
    expect(html).toContain('PLANT BURN');
    expect(html).toContain('NPR 7,671/hr');
    expect(html).toContain('id="tv-style"');
    for (const n of [1, 2, 3]) expect(html).toContain(`data-tv-lens="${n}"`);
    for (const n of [0, 1, 2]) expect(html).toContain(`data-tv-angle="${n}"`);
    for (const n of [0, 1]) expect(html).toContain(`data-tv-fix="${n}"`);
    expect(html).toContain('Cool the worst machine (Apply AI fix)');
    // 16 rows × 16 cells.
    expect((html.match(/class="tv-row"/g) ?? []).length).toBe(16);
    expect((html.match(/class="tv-cell"/g) ?? []).length).toBe(256);
    expect(html).toContain('5 sheets / 956 formulas / 31 checks');
    expect(html).toContain('aria-pressed="true"');
  });

  it('shows the before → after burn line when the fix is applied', () => {
    const cart = pet();
    const view = renderTwinView(cart, { applyFix: true });
    const html = renderTwinViewHtml(cart, { lens: 2, angle: 0, applyFix: true });
    expect(html).toContain(`was NPR ${view.totalBefore.toLocaleString('en-US')}/hr`);
    expect(html).toContain(`now NPR ${view.totalAfter.toLocaleString('en-US')}/hr`);
    expect(html).toContain('−NPR');
    expect(html).toContain('/yr');
  });

  it('escapes hostile asset names and titles', () => {
    const base = pet();
    const hostile: Cartridge = {
      ...base,
      title: '<b>Evil</b> Works',
      assets: base.assets.map((a, i) =>
        i === 0 ? { ...a, name: '<img src=x onerror=alert(1)>', zone: '<script>z</script>' } : a,
      ),
    };
    const html = renderTwinViewHtml(hostile, { lens: 2, angle: 0, applyFix: true });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>Evil</b>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;script&gt;z&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;Evil&lt;/b&gt; Works');
  });

  it('renderSheetOther("twin") wraps the panel in the delegated root and honours the applied fix', () => {
    const cart = pet();
    const plain = renderSheetOther('twin', cart, null);
    expect(plain).toContain('class="wbo wbo-twin" data-tv-root');
    expect(plain).toContain('data-tv-lens="2" aria-pressed="true"');
    expect(plain).toContain('data-tv-fix="0" aria-pressed="true"');

    const fix = previewPlaybook(worstOffender(cart.assets)!, cart.params);
    const fixed = renderSheetOther('twin', cart, fix);
    expect(fixed).toContain('data-tv-fix="1" aria-pressed="true"');
    expect(fixed).toContain('was NPR');
  });
});

describe('bindTwinView (delegated controls)', () => {
  it('re-renders on lens/angle/fix clicks and stops after destroy()', () => {
    const cart = pet();
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
    const doc = dom.window.document;
    const host = doc.getElementById('host')!;
    host.innerHTML = `<div class="wbo wbo-twin" data-tv-root>${renderTwinViewHtml(cart, { lens: 2, angle: 0, applyFix: false })}</div>`;

    const logs: string[] = [];
    const handle = bindTwinView(host, () => cart, { onLog: (l) => logs.push(l) });
    const click = (sel: string): void => {
      const el = host.querySelector(sel);
      expect(el).toBeTruthy();
      el!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }) as unknown as Event);
    };

    click('[data-tv-lens="1"]');
    expect(logs).toContain('Twin View · lens 1');
    expect(host.querySelector('[data-tv-lens="1"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-tv-lens="2"]')!.getAttribute('aria-pressed')).toBe('false');

    click('[data-tv-angle="2"]');
    expect(logs).toContain('Twin View · angle 2');
    expect(host.querySelector('[data-tv-angle="2"]')!.getAttribute('aria-pressed')).toBe('true');

    click('[data-tv-fix="1"]');
    expect(logs).toContain('Twin View · apply AI fix on');
    expect(host.innerHTML).toContain('was NPR');
    // State from earlier clicks survives the innerHTML swap.
    expect(host.querySelector('[data-tv-lens="1"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-tv-angle="2"]')!.getAttribute('aria-pressed')).toBe('true');

    handle.destroy();
    const frozen = host.innerHTML;
    click('[data-tv-lens="3"]');
    expect(host.innerHTML).toBe(frozen);
    expect(logs).not.toContain('Twin View · lens 3');
  });
});
