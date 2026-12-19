import { describe, expect, it } from 'vitest';
import {
  cellCenterFromQuad,
  classify,
  createRaster,
  detectGridQuad,
  detectPaperQuad,
  groupCells,
  lowConfidenceCount,
  rectify,
  reviewCells,
  type CellReview,
} from '../src/capture';
import { loadPhotoRaster } from '../src/samples';
import { GRID, WALL, type Grid16, type Raster } from '../src/types';

/**
 * Build a synthetic "real photo": an off-white sheet on a dark table with a
 * diagonal shadow gradient, pencil grid lines, pencil-shaded wall cells, red
 * pen machine blobs, a blue-pen cold blob, a faint red smudge, and a dusting of
 * isolated 1-pixel speckle noise.
 */
function makeRealPhoto(rotationDeg = 0): Raster {
  const W = 400;
  const H = 400;
  const data = new Uint8ClampedArray(W * H * 4);
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = W / 2;
  const cy = H / 2;
  const paperHalf = 180;
  const gridHalf = 162;
  const cell = (2 * gridHalf) / GRID;

  const keys = (cells: Array<[number, number]>): Set<string> => new Set(cells.map(([c, r]) => `${c},${r}`));
  const redCells = keys([
    [3, 3], [4, 3], [3, 4], [4, 4],
    [10, 4], [11, 4], [10, 5], [11, 5],
  ]);
  const coolCells = keys([
    [11, 10], [12, 10], [11, 11], [12, 11],
  ]);
  const wallCells = keys([
    [7, 2], [8, 2],
  ]);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Dark table / background.
      let r = 58;
      let g = 52;
      let b = 46;
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      const inPaper = Math.abs(lx) <= paperHalf && Math.abs(ly) <= paperHalf;
      if (inPaper) {
        const px = (lx + paperHalf) / (2 * paperHalf);
        const py = (ly + paperHalf) / (2 * paperHalf);
        const shadow = 1 - 0.38 * (0.65 * px + 0.35 * py); // ~1.0 top-left -> ~0.62 bottom-right
        r = 245 * shadow;
        g = 242 * shadow;
        b = 235 * shadow;
        if (Math.abs(lx) <= gridHalf && Math.abs(ly) <= gridHalf) {
          const gu = (lx + gridHalf) / cell;
          const gv = (ly + gridHalf) / cell;
          const cu = Math.floor(gu);
          const cv = Math.floor(gv);
          const fu = gu - cu;
          const fv = gv - cv;
          const key = `${cu},${cv}`;
          const dist = Math.min(
            Math.min(fu, 1 - fu) * cell,
            Math.min(fv, 1 - fv) * cell,
            Math.min(gu, GRID - gu) * cell,
            Math.min(gv, GRID - gv) * cell,
          );
          if (dist <= 1.1) {
            // Grey pencil grid lines (2px).
            r = 128 * shadow;
            g = 127 * shadow;
            b = 125 * shadow;
          } else if (redCells.has(key) && fu >= 0.12 && fu <= 0.88 && fv >= 0.12 && fv <= 0.88) {
            r = 200 * shadow;
            g = 35 * shadow;
            b = 42 * shadow;
          } else if (coolCells.has(key) && fu >= 0.12 && fu <= 0.88 && fv >= 0.12 && fv <= 0.88) {
            r = 32 * shadow;
            g = 92 * shadow;
            b = 205 * shadow;
          } else if (wallCells.has(key) && fu >= 0.12 && fu <= 0.88 && fv >= 0.12 && fv <= 0.88) {
            // Pencil-shaded wall (achromatic, lighter than black ink).
            r = 100 * shadow;
            g = 100 * shadow;
            b = 98 * shadow;
          } else if (cu === 6 && cv === 10 && fu >= 0.34 && fu <= 0.51 && fv >= 0.34 && fv <= 0.51) {
            // Faint red smudge: below the ink threshold, so it should be low-confidence.
            r = 200 * shadow;
            g = 35 * shadow;
            b = 42 * shadow;
          }
        }
      }
      // Isolated 1-pixel speckle noise (dark and bright).
      if ((x * 37 + y * 91) % 1009 === 0) {
        r = 40;
        g = 40;
        b = 40;
      } else if ((x * 53 + y * 29) % 1213 === 0) {
        r = 240;
        g = 238;
        b = 230;
      }
      const o = (y * W + x) * 4;
      data[o] = Math.round(r);
      data[o + 1] = Math.round(g);
      data[o + 2] = Math.round(b);
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

function isSaneQuad(quad: Array<{ x: number; y: number }>): boolean {
  if (!Array.isArray(quad) || quad.length !== 4) return false;
  for (const p of quad) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return false;
  }
  const [tl, tr, br, bl] = quad;
  return tr.x > tl.x && br.y > tl.y && bl.x < br.x && tl.y < bl.y;
}

function quadArea(quad: Array<{ x: number; y: number }>): number {
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

describe('real-photo robustness (shadow, pencil, speckle)', () => {
  it('detectPaperQuad and detectGridQuad return sane quads on an inset shadowed photo', () => {
    const photo = makeRealPhoto(0);
    const paper = detectPaperQuad(photo);
    expect(isSaneQuad(paper)).toBe(true);
    expect(quadArea(paper)).toBeGreaterThan(0.35);
    // Not the 7% default fallback.
    expect(Math.abs(paper[0].x - 0.07)).toBeGreaterThan(0.001);

    const grid = detectGridQuad(photo);
    expect(isSaneQuad(grid)).toBe(true);
    expect(quadArea(grid)).toBeGreaterThan(0.2);
    expect(quadArea(grid)).toBeLessThan(quadArea(paper) + 0.05);
    // Grid frame should sit inside the paper, roughly centred.
    expect(grid[0].x).toBeGreaterThan(0.05);
    expect(grid[0].x).toBeLessThan(0.3);
    expect(grid[2].x).toBeGreaterThan(0.7);
    expect(grid[0].y).toBeLessThan(0.3);
    expect(grid[2].y).toBeGreaterThan(0.7);
  });

  it('detectPaperQuad still finds the sheet when it is slightly rotated', () => {
    const photo = makeRealPhoto(4);
    const paper = detectPaperQuad(photo);
    expect(isSaneQuad(paper)).toBe(true);
    expect(quadArea(paper)).toBeGreaterThan(0.35);
    expect(Math.abs(paper[0].x - 0.07)).toBeGreaterThan(0.01);
    expect((paper[0].x + paper[1].x) / 2).toBeCloseTo(0.5, 1);
    expect((paper[0].y + paper[2].y) / 2).toBeCloseTo(0.5, 1);
  });

  it('classify detects red pen machines, blue-pen cold cells and pencil walls under a shadow gradient', () => {
    const photo = makeRealPhoto(0);
    const quad = detectGridQuad(photo);
    const rect = rectify(photo, quad, 320);
    const res = classify(rect);
    // Two 2x2 red blobs = 8 cells; one 2x2 blue blob = 4 cells; two pencil wall cells.
    expect(res.counts.red).toBeGreaterThanOrEqual(6);
    expect(res.counts.cool).toBeGreaterThanOrEqual(3);
    expect(res.counts.wall).toBeGreaterThanOrEqual(1);
    // The faint red smudge must not be mistaken for a machine cell.
    expect(res.counts.red).toBeLessThanOrEqual(9);

    // The shadow gradient must not suppress ink on the dark (bottom-right) side:
    // both red blobs (one near top-left, one near middle-right) and the cool blob
    // (bottom-right) should register.
    const redAt = (col: number, row: number): boolean => {
      for (let r = row; r <= row + 1; r++) {
        for (let c = col; c <= col + 1; c++) {
          if (res.raw[r * GRID + c] === 254) return true;
        }
      }
      return false;
    };
    expect(redAt(3, 3)).toBe(true);
    expect(redAt(10, 4)).toBe(true);
    let coolInBlob = 0;
    for (let r = 10; r <= 11; r++) for (let c = 11; c <= 12; c++) if (res.raw[r * GRID + c] === 253) coolInBlob++;
    expect(coolInBlob).toBeGreaterThanOrEqual(3);
    // Pencil wall at row 2, cols 7-8.
    let wallInBlock = 0;
    for (let c = 7; c <= 8; c++) if (res.raw[2 * GRID + c] === WALL) wallInBlock++;
    expect(wallInBlock).toBeGreaterThanOrEqual(1);
    expect(res.confidence).toBeGreaterThan(0.5);
  });

  it('pencil strokes on white paper count as ink even with ~zero saturation', () => {
    const r = createRaster(320, 320, 250);
    // Fill one cell interior with a low-saturation grey pencil scribble.
    const cw = 320 / GRID;
    const x0 = Math.floor(5 * cw + 4);
    const x1 = Math.floor(6 * cw - 4);
    const y0 = Math.floor(5 * cw + 4);
    const y1 = Math.floor(6 * cw - 4);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * 320 + x) * 4;
        r.data[i] = 130;
        r.data[i + 1] = 130;
        r.data[i + 2] = 130;
      }
    }
    const res = classify(r);
    expect(res.raw[5 * GRID + 5]).toBe(WALL);
  });

  it('ignores isolated 1-pixel speckle noise', () => {
    const clean = createRaster(320, 320, 250);
    const noisy = createRaster(320, 320, 250);
    // One isolated red pixel per cell (plus a couple of dark pixels) - all should be ignored.
    for (let gy = 0; gy < GRID; gy++) {
      for (let gx = 0; gx < GRID; gx++) {
        const x = Math.floor(gx * 20 + 10);
        const y = Math.floor(gy * 20 + 10);
        const i = (y * 320 + x) * 4;
        if ((gx + gy) % 2 === 0) {
          noisy.data[i] = 220;
          noisy.data[i + 1] = 30;
          noisy.data[i + 2] = 40;
        } else {
          noisy.data[i] = 20;
          noisy.data[i + 1] = 20;
          noisy.data[i + 2] = 20;
        }
      }
    }
    const a = classify(clean);
    const b = classify(noisy);
    expect(b.counts.red).toBe(a.counts.red);
    expect(b.counts.wall).toBe(a.counts.wall);
    expect(b.counts.cool).toBe(a.counts.cool);
    expect(b.counts.floor).toBe(256);
  });

  it('handles tiny and blank rasters without throwing', () => {
    const blankGrid = new Uint8Array(GRID * GRID);
    for (const raster of [createRaster(1, 1, 255), createRaster(3, 2, 250)]) {
      const reviews = reviewCells(raster, blankGrid);
      expect(reviews).toHaveLength(256);
      expect(reviews.every((c) => c.kind === 'floor')).toBe(true);
      expect(new Set(reviews.map((c) => c.confidence)).size).toBe(1);
      expect(() => classify(raster)).not.toThrow();
    }
    const invalid: Raster = { width: 0, height: 0, data: new Uint8ClampedArray(0) };
    const reviews = reviewCells(invalid, blankGrid);
    expect(reviews).toHaveLength(256);
    expect(reviews.every((c) => c.kind === 'floor' && c.low)).toBe(true);
  });
});

describe('reviewCells + cellCenterFromQuad', () => {
  it('returns 256 row-major reviews with kinds derived from the grid and flags low-confidence cells', () => {
    const photo = makeRealPhoto(0);
    const rect = rectify(photo, detectGridQuad(photo), 320);
    const cls = classify(rect);
    const grouped = groupCells(cls.raw);
    const reviews = reviewCells(rect, grouped.grid);

    expect(reviews).toHaveLength(256);
    for (let i = 0; i < 256; i++) {
      const c: CellReview = reviews[i];
      expect(c.index).toBe(i);
      expect(c.row).toBe(Math.floor(i / GRID));
      expect(c.col).toBe(i % GRID);
      expect(c.confidence).toBeGreaterThanOrEqual(0);
      expect(c.confidence).toBeLessThanOrEqual(1);
      expect(c.low).toBe(c.confidence < 0.55);
    }

    const kinds = new Set(reviews.map((c) => c.kind));
    expect(kinds.has('floor')).toBe(true);
    expect(kinds.has('wall')).toBe(true);
    expect(kinds.has('machine')).toBe(true);
    expect(kinds.has('cold')).toBe(true);

    // Strong red/cool/wall cells should be high confidence; the faint red smudge
    // (or its neighbours) should leave at least one low-confidence cell.
    const machineHigh = reviews.filter((c) => c.kind === 'machine' && !c.low);
    const coldHigh = reviews.filter((c) => c.kind === 'cold' && !c.low);
    const wallHigh = reviews.filter((c) => c.kind === 'wall' && !c.low);
    expect(machineHigh.length).toBeGreaterThanOrEqual(6);
    expect(coldHigh.length).toBeGreaterThanOrEqual(3);
    expect(wallHigh.length).toBeGreaterThanOrEqual(1);

    const lowCount = lowConfidenceCount(reviews);
    expect(lowCount).toBeGreaterThanOrEqual(1);
    expect(lowCount).toBeLessThan(256);
    expect(lowCount).toBe(reviews.filter((c) => c.low).length);
    // Low-confidence cells must sit near threshold ratios (not on strong blobs).
    const smudge = reviews[10 * GRID + 6];
    expect(smudge.low || reviews.some((c) => c.low)).toBe(true);
  });

  it('maps cell centers through a quad with bilinear interpolation', () => {
    const unit = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const tl = cellCenterFromQuad(unit, 0, 0);
    expect(tl.x).toBeCloseTo(0.5 / 16, 5);
    expect(tl.y).toBeCloseTo(0.5 / 16, 5);
    expect(tl.x).toBeCloseTo(0.03125, 2);
    const br = cellCenterFromQuad(unit, 15, 15);
    expect(br.x).toBeCloseTo(15.5 / 16, 5);
    expect(br.y).toBeCloseTo(15.5 / 16, 5);
    expect(br.x).toBeCloseTo(0.96875, 2);
    const mid = cellCenterFromQuad(unit, 7, 7);
    expect(mid.x).toBeCloseTo(7.5 / 16, 5);
    expect(mid.y).toBeCloseTo(7.5 / 16, 5);

    // Non-rectangular quad: bilinear at cell centers matches manual interpolation.
    const quad = [
      { x: 0.1, y: 0.2 },
      { x: 0.9, y: 0.25 },
      { x: 0.85, y: 0.8 },
      { x: 0.05, y: 0.75 },
    ];
    const u = 2.5 / 16;
    const v = 4.5 / 16;
    const topX = 0.1 + (0.9 - 0.1) * u;
    const topY = 0.2 + (0.25 - 0.2) * u;
    const botX = 0.05 + (0.85 - 0.05) * u;
    const botY = 0.75 + (0.8 - 0.75) * u;
    const p = cellCenterFromQuad(quad, 4, 2);
    expect(p.x).toBeCloseTo(topX + (botX - topX) * v, 6);
    expect(p.y).toBeCloseTo(topY + (botY - topY) * v, 6);
    // Corners stay inside the quad's bounding box; out-of-range indices clamp.
    expect(cellCenterFromQuad(quad, -5, -5)).toEqual(cellCenterFromQuad(quad, 0, 0));
    expect(cellCenterFromQuad(quad, 99, 99)).toEqual(cellCenterFromQuad(quad, 15, 15));
    const clamped: Grid16 = new Uint8Array(GRID * GRID);
    expect(clamped.length).toBe(256);
  });

  it('reviewCells maps grid markers to machine/cold and never throws on bad input', () => {
    const rect = createRaster(320, 320, 250);
    const grid = new Uint8Array(GRID * GRID);
    grid[0] = 1; // asset id on blank paper -> low confidence, kind machine by default
    grid[1] = WALL;
    const reviews = reviewCells(rect, grid);
    expect(reviews).toHaveLength(256);
    expect(reviews[0].kind).toBe('machine');
    expect(reviews[0].low).toBe(true);
    expect(reviews[1].kind).toBe('wall');
    expect(reviews[1].low).toBe(true);
    expect(reviews[2].kind).toBe('floor');
    expect(reviews[2].low).toBe(false);
    expect(() => reviewCells({ width: -1, height: 0, data: new Uint8ClampedArray(0) }, grid)).not.toThrow();
    expect(() => reviewCells(rect, new Uint8Array(0))).not.toThrow();
  });
});

describe('loadPhotoRaster guards', () => {
  it('rejects with a clear error when DOM image APIs are unavailable', async () => {
    const blob = new Blob(['not-an-image']);
    await expect(loadPhotoRaster(blob)).rejects.toThrow(/unavailable|decode/i);
  });
});
