import { describe, expect, it } from 'vitest';
import {
  BUILD_REVEAL_DEFAULT_MS,
  BUILD_REVEAL_MAX_MS,
  BUILD_REVEAL_MIN_MS,
  buildRevealStagger,
  buildRevealWeights,
  resolveRevealTarget,
} from '../src/twin';

const KEYS = ['progress', 'tiles', 'machines', 'rail', 'camera', 'halo'] as const;

describe('P3.7 build reveal timeline (pure)', () => {
  it('defaults to a 6.5 s reveal (inside the 6–8 s spec) and clamps odd durations', () => {
    expect(BUILD_REVEAL_DEFAULT_MS).toBe(6500);
    expect(BUILD_REVEAL_DEFAULT_MS).toBeGreaterThanOrEqual(6000);
    expect(BUILD_REVEAL_DEFAULT_MS).toBeLessThanOrEqual(8000);
    // A too-short / too-long / non-finite duration never breaks the weights.
    for (const d of [0, -100, 10, NaN, Infinity, 1e9]) {
      const w = buildRevealWeights(BUILD_REVEAL_MIN_MS, d);
      for (const k of KEYS) {
        expect(w[k]).toBeGreaterThanOrEqual(0);
        expect(w[k]).toBeLessThanOrEqual(1);
      }
    }
    expect(buildRevealWeights(BUILD_REVEAL_MAX_MS + 5000, BUILD_REVEAL_MAX_MS).done).toBe(true);
  });

  it('starts at 0 and ends at 1 with done=false until the end', () => {
    const start = buildRevealWeights(0, 6500);
    for (const k of KEYS) expect(start[k]).toBe(0);
    expect(start.done).toBe(false);

    const mid = buildRevealWeights(6499, 6500);
    expect(mid.done).toBe(false);
    expect(mid.camera).toBeGreaterThan(0.99);
    expect(mid.camera).toBeLessThan(1);

    const end = buildRevealWeights(6500, 6500);
    for (const k of KEYS) expect(end[k]).toBe(1);
    expect(end.done).toBe(true);

    const after = buildRevealWeights(99999, 6500);
    for (const k of KEYS) expect(after[k]).toBe(1);
    expect(after.done).toBe(true);
  });

  it('is monotonic and clamped 0..1 across the whole timeline', () => {
    const dur = 6500;
    let prev = buildRevealWeights(0, dur);
    for (let i = 1; i <= 400; i++) {
      const w = buildRevealWeights((dur * i) / 400, dur);
      for (const k of KEYS) {
        expect(w[k]).toBeGreaterThanOrEqual(prev[k] - 1e-12);
        expect(w[k]).toBeGreaterThanOrEqual(0);
        expect(w[k]).toBeLessThanOrEqual(1);
      }
      prev = w;
    }
    // Negative / NaN elapsed never yields negative weights.
    for (const bad of [-500, -0.001, NaN]) {
      const w = buildRevealWeights(bad, dur);
      for (const k of KEYS) expect(w[k]).toBe(0);
      expect(w.done).toBe(false);
    }
  });

  it('follows the segment windows: tiles 0–40%, machines 30–70%, rail 60–80%, camera 70–100%', () => {
    const at = (p: number) => buildRevealWeights(p * 6500, 6500);
    // 20%: only tiles are moving.
    const w20 = at(0.2);
    expect(w20.tiles).toBeCloseTo(0.5, 6);
    expect(w20.machines).toBe(0);
    expect(w20.rail).toBe(0);
    expect(w20.camera).toBe(0);
    expect(w20.halo).toBe(0);
    // 40%: tiles complete; machines started at 30% (25% through 30–70%).
    const w40 = at(0.4);
    expect(w40.tiles).toBe(1);
    expect(w40.machines).toBeCloseTo(0.25, 6);
    expect(w40.rail).toBe(0);
    // 50%: machines halfway, rail not yet.
    const w50 = at(0.5);
    expect(w50.machines).toBeCloseTo(0.5, 6);
    expect(w50.rail).toBe(0);
    // 70%: machines done, rail 50% (60–80%), camera just starting, halo just starting.
    const w70 = at(0.7);
    expect(w70.machines).toBe(1);
    expect(w70.rail).toBeCloseTo(0.5, 6);
    expect(w70.camera).toBeCloseTo(0, 6);
    expect(w70.halo).toBeCloseTo(0, 6);
    // 80%: rail done, camera 1/3, halo 2/3.
    const w80 = at(0.8);
    expect(w80.rail).toBe(1);
    expect(w80.camera).toBeCloseTo(1 / 3, 6);
    expect(w80.halo).toBeCloseTo(2 / 3, 6);
    // 85%: halo full, camera 50%.
    const w85 = at(0.85);
    expect(w85.halo).toBe(1);
    expect(w85.camera).toBeCloseTo(0.5, 6);
  });

  it('reduced motion returns the final state immediately (still done)', () => {
    for (const elapsed of [0, 1, 250, 6500, 99999]) {
      const w = buildRevealWeights(elapsed, 6500, true);
      for (const k of KEYS) expect(w[k]).toBe(1);
      expect(w.done).toBe(true);
    }
    // Even with a nonsensical duration.
    const w = buildRevealWeights(0, NaN, true);
    for (const k of KEYS) expect(w[k]).toBe(1);
    expect(w.done).toBe(true);
  });

  it('honours a custom durationMs (e.g. 4000 ms)', () => {
    const w = buildRevealWeights(2000, 4000);
    expect(w.progress).toBeCloseTo(0.5, 6);
    expect(w.tiles).toBe(1);
    expect(w.machines).toBeCloseTo(0.5, 6);
    expect(w.rail).toBe(0);
    expect(w.camera).toBe(0);
    expect(w.done).toBe(false);
  });

  it('stagger helper delays later items, stays monotonic and clamps 0..1', () => {
    expect(buildRevealStagger(0, 0)).toBe(0);
    expect(buildRevealStagger(0, 1)).toBe(0);
    expect(buildRevealStagger(1, 0)).toBe(1);
    expect(buildRevealStagger(1, 1)).toBe(1);
    // First item starts immediately; last item waits for half the segment (default stagger 0.5).
    expect(buildRevealStagger(0.1, 0)).toBeCloseTo(0.2, 6);
    expect(buildRevealStagger(0.4, 1)).toBe(0);
    expect(buildRevealStagger(0.5, 1)).toBe(0);
    expect(buildRevealStagger(0.75, 1)).toBeCloseTo(0.5, 6);
    expect(buildRevealStagger(0.5, 0)).toBe(1);
    // Monotonic in progress for any order.
    for (const order of [0, 0.25, 0.5, 0.75, 1]) {
      let prev = -1;
      for (let i = 0; i <= 100; i++) {
        const v = buildRevealStagger(i / 100, order, 0.55);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        prev = v;
      }
    }
    // Out-of-range / NaN inputs stay clamped.
    expect(buildRevealStagger(-1, 0)).toBe(0);
    expect(buildRevealStagger(2, 2)).toBe(1);
    expect(buildRevealStagger(NaN, NaN)).toBe(0);
    expect(buildRevealStagger(0.5, 0.5, 5)).toBeLessThanOrEqual(1);
  });

  it('resolveRevealTarget handles valid, missing, null and empty cases', () => {
    const has = (id: number) => id === 1 || id === 3;
    expect(resolveRevealTarget(3, has, 1)).toBe(3);
    expect(resolveRevealTarget(2, has, 1)).toBe(1); // unknown id -> worst offender
    expect(resolveRevealTarget(null, has, 1)).toBe(1);
    expect(resolveRevealTarget(undefined, has, 1)).toBe(1);
    expect(resolveRevealTarget(NaN, has, 1)).toBe(1);
    expect(resolveRevealTarget(null, has, null)).toBeNull(); // no cartridge/assets -> no-op
    expect(resolveRevealTarget(3, () => false, 3)).toBeNull();
  });
});
