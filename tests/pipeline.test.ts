import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  classify,
  components4,
  createRaster,
  detectPaperQuad,
  detectGridQuad,
  ensureWalkableConnected,
  gridToMap18,
  groupCells,
  rectify,
  walkableComponents,
  type ClassifyResult,
} from '../src/capture';
import { castRay, losClear, renderDDA } from '../src/dda';
import { clearanceAt, buildRail, wrapPi } from '../src/rail';
import { getPreset, getPresets } from '../src/presets';
import { GRID, MAP, MAX_ASSETS, WALL, RED_MARK, COOL_MARK, deriveAssets, riskOf, metricsOf, playbookFor, sanitizeText, DEFAULT_PARAMS, type Asset } from '../src/types';
import { compileCartridge } from '../src/compiler';
import { paintCell, reconcileAssets } from '../src/paint';
import { detectDelimiter, mergeCsv, normalizeDigits, parseCsv, parseNumber } from '../src/csv';

// PNG decoding helper using the browser-grade canvas in jsdom is overkill; instead
// we use the raw PNG pixel data we generate in the sample script via a tiny decoder.
import { inflateSync } from 'node:zlib';

function decodePng(path: string): { width: number; height: number; data: Uint8ClampedArray } {
  const buf = readFileSync(path);
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error(`Unsupported PNG format: depth ${bitDepth} type ${colorType}`);
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8ClampedArray(width * height * 4);
  const prev = new Uint8Array(stride);
  const cur = new Uint8Array(stride);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    for (let i = 0; i < stride; i++) {
      const x = raw[rp++];
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v: number;
      switch (filter) {
        case 0:
          v = x;
          break;
        case 1:
          v = x + a;
          break;
        case 2:
          v = x + b;
          break;
        case 3:
          v = x + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          throw new Error(`Bad PNG filter ${filter}`);
      }
      cur[i] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const s = x * channels;
      out[o] = cur[s];
      out[o + 1] = cur[s + 1];
      out[o + 2] = cur[s + 2];
      out[o + 3] = channels === 4 ? cur[s + 3] : 255;
    }
    prev.set(cur);
  }
  return { width, height, data: out };
}

const sample = (name: string) => decodePng(resolve(process.cwd(), 'public', 'samples', name));

function layoutOfClassified(res: ClassifyResult): { walls: number; red: number; cool: number } {
  const raw = res.raw;
  const walls = new Set<number>();
  const red = new Set<number>();
  const cool = new Set<number>();
  for (let i = 0; i < raw.length; i++) {
    const x = i % GRID;
    const y = Math.floor(i / GRID);
    // ignore the outermost ring where the printed border lives
    if (x < 2 || x > 13 || y < 2 || y > 13) continue;
    if (raw[i] === WALL) walls.add(i);
    else if (raw[i] === RED_MARK) red.add(i);
    else if (raw[i] === COOL_MARK) cool.add(i);
  }
  return { walls: walls.size, red: red.size, cool: cool.size };
}

describe('capture pipeline on sample photos', () => {
  it('rectifies and classifies the PET sketch photo into the expected layout', () => {
    const img = sample('sketch_pet.png');
    const corners = detectGridQuad(img);
    expect(corners[0].x).toBeLessThan(0.3); // real frame, not the 7% fallback
    const rect = rectify(img, corners, 320);
    const res = classify(rect);
    const grouped = groupCells(res.raw);
    // Red blobs come first: 4 red cells at (2-3,3-4) + 3 blue blocks = 4 assets.
    expect(grouped.seeds.length).toBe(4);
    expect(grouped.seeds[0].kind).toBe('red');
    expect(grouped.seeds[0].cells.length).toBe(4);
    expect(grouped.seeds.filter((s) => s.kind === 'cool').length).toBe(3);
    // The wall blocks at rows 1-2, 6-7, 13-14 and the punch-outs exist.
    const map = gridToMap18(grouped.grid);
    expect(map[1][3]).toBe(WALL); // grid (2,0)
    expect(map[2][3]).toBe(WALL); // grid (2,1)
    expect(map[8][5]).toBe(WALL); // punch-out wall at grid (4,7)
    expect(map[8][12]).toBe(WALL); // punch-out wall at grid (11,7)
    expect(map[14][6]).toBe(WALL); // grid (5,13)
    // Machine at grid (9,3) -> map (10,4)
    expect(map[4][10]).toBeGreaterThanOrEqual(1);
    // Center is open floor
    expect(map[8][8]).toBe(0);
    // Every floor cell reaches every other one (corridor guard / clean sketch).
    expect(walkableComponents(grouped.grid).length).toBe(1);
    const counts = layoutOfClassified(res);
    expect(counts.red).toBe(4);
    expect(counts.cool).toBe(12);
  });

  it('handles the cold-chain and campus photos', () => {
    for (const [file, redSeeds, total] of [['sketch_cold.png', 1, 6], ['sketch_campus.png', 1, 5]] as const) {
      const img = sample(file);
      const rect = rectify(img, detectGridQuad(img), 320);
      const res = classify(rect);
      const grouped = groupCells(res.raw);
      expect(grouped.seeds.filter((s) => s.kind === 'red').length).toBe(redSeeds);
      expect(grouped.seeds.length).toBe(total);
      expect(grouped.seeds.filter((s) => s.kind === 'red')[0].cells.length).toBe(4);
    }
  });

  it('reads the judge card: 3 blue machines + 1 red 2x2 box = 4 seeds', () => {
    const img = sample('sketch_judge.png');
    const rect = rectify(img, detectGridQuad(img), 320);
    const res = classify(rect);
    const grouped = groupCells(res.raw);
    expect(grouped.seeds.length).toBe(4);
    const reds = grouped.seeds.filter((s) => s.kind === 'red');
    const cools = grouped.seeds.filter((s) => s.kind === 'cool');
    expect(reds.length).toBe(1);
    expect(cools.length).toBe(3);
    expect(reds[0].cells.length).toBe(4);
    for (const c of cools) expect(c.cells.length).toBe(4);
    expect(walkableComponents(grouped.grid).length).toBe(1);
  });

  it('flat card image classifies without paper-quad distortion', () => {
    const img = sample('card_pet.png');
    const corners = detectGridQuad(img);
    expect(Math.abs(corners[0].x - 0.07)).toBeGreaterThan(0.001); // detected, not the default fallback
    const rect = rectify(img, corners, 320);
    const res = classify(rect);
    const grouped = groupCells(res.raw);
    expect(grouped.seeds.length).toBe(4);
    expect(grouped.seeds[0].cells.length).toBe(4);
    expect(res.confidence).toBeGreaterThan(0.75);
  });

  it('splits oversized blobs into <= 4-cell chunks and caps at 40 assets', () => {
    const raw = new Uint8Array(GRID * GRID);
    // 10x10 red blob = 100 cells -> 4-cell chunks -> 25 assets
    for (let y = 2; y < 12; y++) for (let x = 2; x < 12; x++) raw[y * GRID + x] = RED_MARK;
    const grouped = groupCells(raw);
    // Greedy 4-cell growth can leave small remainders, so 25 is the floor (40 max).
    expect(grouped.seeds.length).toBeGreaterThanOrEqual(25);
    expect(grouped.seeds.length).toBeLessThanOrEqual(MAX_ASSETS);
    expect(grouped.seeds.every((s) => s.cells.length <= 4)).toBe(true);
    expect(grouped.seeds.reduce((n, s) => n + s.cells.length, 0)).toBe(100);

    const raw2 = new Uint8Array(GRID * GRID);
    // 15x15 cool block = 225 cells -> 57 chunks -> capped at 40
    for (let y = 1; y < 16; y++) for (let x = 1; x < 16; x++) raw2[y * GRID + x] = COOL_MARK;
    const g2 = groupCells(raw2);
    expect(g2.seeds.length).toBe(MAX_ASSETS);
    expect(g2.warnings.join(' ')).toMatch(/cap/i);
  });

  it('corridor guard connects isolated floor pockets through non-border walls', () => {
    const grid = new Uint8Array(GRID * GRID);
    // Vertical wall across the whole grid, splitting floor into two pockets.
    for (let y = 0; y < GRID; y++) grid[y * GRID + 7] = WALL;
    expect(walkableComponents(grid).length).toBe(2);
    const fixed = ensureWalkableConnected(grid);
    expect(walkableComponents(fixed.grid).length).toBe(1);
    // Border cells are never carved: the cell at (7,0) may be cleared only if not on the edge.
    expect(fixed.warnings).toEqual([]);
  });

  it('corridor guard carves an aisle when the card is all walls', () => {
    const grid = new Uint8Array(GRID * GRID).fill(WALL);
    const fixed = ensureWalkableConnected(grid);
    expect(walkableComponents(fixed.grid).length).toBe(1);
    expect(fixed.warnings.length).toBe(1);
    expect(walkableComponents(fixed.grid)[0].length).toBe(4);
  });
});

describe('shape pipeline: photo -> cartridge', () => {
  it('builds a valid cartridge from the PET photo with rail covering the floor', () => {
    const img = sample('sketch_pet.png');
    const rect = rectify(img, detectPaperQuad(img), 320);
    const res = classify(rect);
    const grouped = groupCells(res.raw);
    const grid = ensureWalkableConnected(grouped.grid).grid;
    const map18 = gridToMap18(grid);
    const rail = buildRail(grid, []);
    expect(rail.rail.length).toBe(100);
    for (const p of rail.rail) {
      expect(clearanceAt(map18, p.x, p.y)).toBeGreaterThanOrEqual(0.35 - 0.002);
      expect(p.x).toBeGreaterThanOrEqual(1.35 - 0.002);
      expect(p.x).toBeLessThanOrEqual(16.65 + 0.002);
    }
  });
});

describe('rail invariants on presets', () => {
  it('every preset has 100 steps with clearance >= 0.35 and no NaN', () => {
    for (const preset of getPresets()) {
      expect(preset.rail.length, preset.id).toBe(100);
      const map = gridToMap18(preset.grid);
      for (const p of preset.rail) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.yaw)).toBe(true);
        expect(clearanceAt(map, p.x, p.y), `${preset.id} @ ${p.x.toFixed(2)},${p.y.toFixed(2)}`).toBeGreaterThanOrEqual(0.35 - 0.002);
        const tx = Math.floor(p.x);
        const ty = Math.floor(p.y);
        expect(map[ty][tx], `${preset.id} tile at ${tx},${ty}`).toBe(0);
      }
      // Successive points should not teleport.
      for (let i = 1; i < 100; i++) {
        const d = Math.hypot(preset.rail[i].x - preset.rail[i - 1].x, preset.rail[i].y - preset.rail[i - 1].y);
        expect(d, `${preset.id} step ${i}`).toBeLessThan(1.5);
      }
      // Yaw changes smoothly.
      for (let i = 1; i < 100; i++) {
        const dy = Math.abs(wrapPi(preset.rail[i].yaw - preset.rail[i - 1].yaw));
        expect(dy, `${preset.id} yaw step ${i}`).toBeLessThan(0.6);
      }
    }
  });

  it('triage points each asset to the nearest rail index', () => {
    const pet = getPreset('pet-plant');
    for (const a of pet.assets) {
      expect(a.nearestRailT).toBeGreaterThanOrEqual(0);
      expect(a.nearestRailT).toBeLessThanOrEqual(100);
      const step = Math.round((a.nearestRailT / 100) * 99);
      expect(pet.rail[step]).toBeDefined();
    }
  });
});

describe('metrics model', () => {
  it('risk and burn follow the transparent formula', () => {
    const a = { load: 90, temp: 80, scrap: 10, kw: 40, active: 1 as const };
    const risk = riskOf(a, 100);
    expect(risk).toBeCloseTo(100 * (0.4 * 0.9 + 0.3 * 0.1 + 0.3 * ((80 - 25) / 75)), 1);
    expect(riskOf(a, 110)).toBeGreaterThan(risk);
    expect(riskOf({ ...a, active: 0 }, 100)).toBe(0);
    const m = metricsOf(a, DEFAULT_PARAMS, 100);
    expect(m.energy).toBe(500);
    expect(m.scrapLoss).toBe(1080);
    expect(m.burn).toBe(m.energy + m.scrapLoss + m.riskCost);
  });

  it('ranks active assets by burn, worst first', () => {
    const pet = getPreset('pet-plant');
    const active = pet.assets.filter((a) => a.active).sort((a, b) => a.rank - b.rank);
    expect(active[0].id).toBe(1);
    expect(active[0].burn).toBeGreaterThanOrEqual(active[active.length - 1].burn);
  });

  it('playbook seeds are sanitized and <= 64 chars', () => {
    const pb = playbookFor('Line <A> & "B"', { load: 90, temp: 30, scrap: 1, kw: 10, active: 1, id: 3 });
    expect(pb.length).toBeLessThanOrEqual(64);
    expect(pb.startsWith('Line <A> & "B": ')).toBe(true);
    expect(sanitizeText('a\u0000b\u001fc', 64)).toBe('a b c');
  });

  it('deriveAssets is order-independent and stable', () => {
    const pet = getPreset('pet-plant');
    const again = deriveAssets([...pet.assets].reverse(), pet.params, 100);
    expect(again.map((a) => [a.id, a.burn, a.rank])).toEqual(pet.assets.map((a) => [a.id, a.burn, a.rank]));
  });
});

describe('csv parser', () => {
  it('normalises Nepali digits and units', () => {
    expect(normalizeDigits('\ufeff१२३ ४५६')).toBe('123 456');
    expect(parseNumber('९४%')).toBe(94);
    expect(parseNumber('92 °C')).toBe(92);
    expect(parseNumber('NPR 1,250/hr')).toBe(1250);
    expect(parseNumber('Rs. 38 kW')).toBe(38);
    expect(parseNumber('N/A')).toBeNull();
  });

  it('detects delimiters', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
  });

  it('parses the messy PET sample (semicolon, Nepali digits, repeated header, quoted zone)', () => {
    const text = readFileSync(resolve(process.cwd(), 'public', 'samples', 'pet_shift_messy.csv'), 'utf8');
    const res = parseCsv(text);
    expect(res.delimiter).toBe(';');
    expect(res.headerFound).toBe(true);
    expect(res.rows.length).toBe(5);
    const blow = res.rows.find((r) => r.name === 'Blow Moulder 1')!;
    expect(blow.load).toBe(94);
    expect(blow.temp).toBe(92);
    expect(blow.scrap).toBe(7);
    expect(blow.kw).toBe(72);
    expect(blow.active).toBe(1);
    const label = res.rows.find((r) => r.name === 'Label Line')!;
    expect(label.zone).toBe('Packing, Line 2');
  });

  it('handles amp columns as kW and skips unknown machines on merge', () => {
    const text = readFileSync(resolve(process.cwd(), 'public', 'samples', 'coldchain_shift_messy.csv'), 'utf8');
    const parsed = parseCsv(text);
    expect(parsed.mapping.amp).toBeDefined();
    expect(parsed.rows.length).toBe(7);
    const base = getPreset('cold-chain');
    const merged = mergeCsv(parsed, base.assets);
    expect(merged.unmatchedRows).toBe(1);
    const chiller = merged.assets.find((a) => a.name === 'Chiller 2')!;
    expect(chiller.load).toBe(72);
    expect(chiller.kw).toBeCloseTo(72 * 0.611, 1);
    const blast = merged.assets.find((a) => a.id === 1)!;
    expect(blast.name).toBe('Blast Freezer 1'); // fuzzy match "Blast Freezer#1" -> keeps existing name
    expect(blast.load).toBe(88);
    expect(merged.warnings.some((w) => /converted to kW/.test(w))).toBe(true);
  });

  it('falls back to positional columns and imputes blanks with the median', () => {
    const res = parseCsv('Blender,Line,80,60,2,30,1\nMixer,Line,,55,4,22,1');
    expect(res.headerFound).toBe(false);
    expect(res.rows.length).toBe(2);
    const base = getPreset('pet-plant');
    const merged = mergeCsv(res, base.assets);
    expect(merged.assets[0].load).toBe(80);
    expect(merged.assets[1].load).toBe(80); // median of [80]
    expect(merged.warnings.some((w) => /median/.test(w))).toBe(true);
  });

  it('parses the tab-delimited campus sample with OEE as load and Current amps', () => {
    const text = readFileSync(resolve(process.cwd(), 'public', 'samples', 'campus_power_messy.csv'), 'utf8');
    const res = parseCsv(text);
    expect(res.delimiter).toBe('\t');
    expect(res.rows.length).toBe(5);
    const lib = res.rows.find((r) => r.name === 'Library AC')!;
    expect(lib.active).toBe(0);
    expect(lib.load).toBe(70);
    const base = getPreset('civic-campus');
    const merged = mergeCsv(res, base.assets);
    const rack = merged.assets.find((a) => a.id === 1)!;
    expect(rack.load).toBe(86);
    expect(rack.kw).toBeCloseTo(79 * 0.611, 1);
  });

  it('reads "Load kW" as power kW, not as a load percentage', () => {
    const res = parseCsv('Machine;Zone;Load kW;Temp;Scrap;Status\nPress A;Line 1;42;60;2;1');
    expect(res.rows.length).toBe(1);
    expect(res.rows[0].kw).toBe(42);
    expect(res.rows[0].load).toBeUndefined();
    // A plain "Load %" column still maps to load.
    const res2 = parseCsv('Machine;Load %;Power kW;Temp\nPress A;75 %;30 kW;60');
    expect(res2.rows[0].load).toBe(75);
    expect(res2.rows[0].kw).toBe(30);
  });

  it('merges the Biratnagar Works log into the Works preset', () => {
    const text = readFileSync(resolve(process.cwd(), 'public', 'samples', 'factory', 'works_shift_messy.csv'), 'utf8');
    const res = parseCsv(text);
    expect(res.rows.length).toBe(6);
    const merged = mergeCsv(res, getPreset('works').assets);
    expect(merged.matched).toBe(5);
    expect(merged.assets.find((a) => a.name === 'Injection Moulder')!.load).toBe(88);
    expect(merged.assets.find((a) => a.name === 'Printing Line')!.kw).toBe(30);
  });
});

describe('painting and reconciliation', () => {
  it('creates, extends and erases assets', () => {
    const grid = new Uint8Array(GRID * GRID);
    const hints: Record<number, 'red' | 'cool' | 'manual'> = {};
    const r1 = paintCell(grid, 2, 2, 'red', null, []);
    expect(r1.created).toBe(true);
    expect(r1.activeId).toBe(1);
    expect(r1.kind).toBe('red');
    hints[1] = 'red';
    let g = r1.grid;
    let assets = reconcileAssets(g, [], hints);
    expect(assets[0].kind).toBe('red');
    // dragging the active machine onto the next cell grows it instead of creating a new one
    const r2 = paintCell(g, 3, 2, 'red', r1.activeId, assets);
    expect(r2.grid[2 * GRID + 3]).toBe(1);
    expect(r2.created).toBe(false);
    g = r2.grid;
    const r3 = paintCell(g, 4, 2, 'cool', null, assets);
    expect(r3.activeId).toBe(2);
    expect(r3.created).toBe(true);
    expect(r3.kind).toBe('cool');
    hints[2] = 'cool';
    g = r3.grid;
    assets = reconcileAssets(g, assets, hints);
    expect(assets.map((a) => a.id)).toEqual([1, 2]);
    expect(assets[0].kind).toBe('red');
    expect(assets[1].kind).toBe('cool');
    const r4 = paintCell(g, 4, 2, 'floor', null, assets);
    expect(r4.grid[2 * GRID + 4]).toBe(0);
    const r5 = paintCell(g, 5, 5, 'wall', null, assets);
    expect(r5.grid[5 * GRID + 5]).toBe(WALL);
    // erasing the only cell of asset 2 drops it on reconcile
    expect(reconcileAssets(r4.grid, assets, hints).map((a) => a.id)).toEqual([1]);
  });

  it('caps asset creation at 40', () => {
    const grid = new Uint8Array(GRID * GRID);
    const assets: Asset[] = [];
    for (let i = 0; i < 41; i++) {
      const x = i % GRID;
      const y = Math.floor(i / GRID);
      const r = paintCell(grid, x, y, 'cool', null, assets);
      if (r.created) {
        expect(r.activeId).toBe(i + 1);
        assets.push(...reconcileAssets(r.grid, assets).filter((a) => !assets.some((b) => b.id === a.id)));
      }
      if (i === 40) expect(r.created).toBe(false);
    }
    expect(assets.length).toBe(40);
  });
});

describe('DDA raycast + render', () => {
  it('hits a wall at the expected perpendicular distance', () => {
    const map = Array.from({ length: 18 }, (_, y) => Array.from({ length: 18 }, (_, x) => (x === 0 || y === 0 || x === 17 || y === 17 ? WALL : 0)));
    const hit = castRay(map, 8.5, 8.5, 1, 0, 64);
    expect(hit.hit).toBe(true);
    expect(hit.tileId).toBe(WALL);
    expect(hit.dist).toBeCloseTo(8.5, 5);
    const diag = castRay(map, 8.5, 8.5, 1, 1, 64);
    expect(diag.dist).toBeCloseTo(8.5 * Math.SQRT2, 4);
    const los = losClear(map, 2.5, 2.5, 5.5, 5.5);
    expect(los).toBe(true);
  });

  it('renders a 56x32 frame with solid pixels and a center probe', () => {
    const pet = getPreset('pet-plant');
    const map = gridToMap18(pet.grid);
    const assets = new Map(pet.assets.map((a) => [a.id, { risk: a.risk, burn: a.burn, active: a.active, kind: a.kind }]));
    const frame = renderDDA({ map, assets, maxBurn: 5000 }, { x: 8.5, y: 8.5, yaw: 0 }, 56, 32, 'risk');
    expect(frame.width).toBe(56);
    expect(frame.height).toBe(32);
    expect(frame.data.length).toBe(56 * 32 * 4);
    let opaque = 0;
    for (let i = 3; i < frame.data.length; i += 4) if (frame.data[i] === 255) opaque++;
    expect(opaque).toBe(56 * 32);
    expect(frame.hitTile).not.toBe(NaN);
    // Center column must not remain ceiling/floor gradient at the horizon: a wall or machine is hit.
    expect(frame.hitTile).not.toBe(0);
  });

  it('renderDDA center hit matches castRay', () => {
    const c = compileCartridge({ title: 'T', grid: getPreset('civic-campus').grid, assets: getPreset('civic-campus').assets, rail: getPreset('civic-campus').rail, params: DEFAULT_PARAMS, source: 'preset' });
    const map = gridToMap18(c.grid);
    const p = c.rail[10];
    const frame = renderDDA({ map, assets: new Map(), maxBurn: 1 }, { x: p.x, y: p.y, yaw: p.yaw });
    const hit = castRay(map, p.x, p.y, Math.cos(p.yaw), Math.sin(p.yaw), 64);
    expect(frame.hitTile).toBe(hit.hit ? hit.tileId : 0);
    expect(frame.hitDist).toBeCloseTo(hit.dist, 6);
  });
});

describe('DOM smoke of shipped card', () => {
  it('the A4 print sheet references the SVG card', () => {
    const html = readFileSync(resolve(process.cwd(), 'templates', 'sketch-card-a4.html'), 'utf8');
    const dom = new JSDOM(html);
    const img = dom.window.document.querySelector('img');
    expect(img?.getAttribute('src')).toBe('sketch-card-a4.svg');
  });
});

describe('grid helpers', () => {
  it('map18 round-trips the 16x16 grid with locked border', () => {
    const pet = getPreset('pet-plant');
    const map = gridToMap18(pet.grid);
    expect(map.length).toBe(MAP);
    for (let i = 0; i < MAP; i++) {
      expect(map[0][i]).toBe(WALL);
      expect(map[MAP - 1][i]).toBe(WALL);
      expect(map[i][0]).toBe(WALL);
      expect(map[i][MAP - 1]).toBe(WALL);
    }
    expect(map[1][1]).toBe(pet.grid[0]);
    expect(map[16][16]).toBe(pet.grid[255]);
  });

  it('components4 finds 4-connected regions only', () => {
    const g = new Uint8Array(GRID * GRID);
    g[0] = 1; // (0,0)
    g[GRID + 1] = 1; // (1,1) diagonal only -> NOT connected
    g[2 * GRID + 1] = 1; // (1,2) below (1,1) -> joins (1,1) only
    const comps = components4(g, (v) => v === 1);
    expect(comps.length).toBe(2);
    expect(comps[0]).toEqual([0]);
    expect(comps[1]).toEqual([GRID + 1, 2 * GRID + 1].sort((a, b) => a - b));
  });

  it('createRaster returns an opaque white raster', () => {
    const r = createRaster(4, 3);
    expect(r.data.length).toBe(48);
    expect(r.data[0]).toBe(255);
    expect(r.data[3]).toBe(255);
  });
});
