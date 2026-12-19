// Typed shift-log intake (P3.5): deterministic parser + the guard/draft seam it feeds.
import { describe, expect, it } from 'vitest';
import { parseTypedSlip, typedSlipToWire, normalizeDigits } from '../src/detective/textparse';
import { draftFromSlip } from '../src/detective/engine';
import { guardDetectiveSlip } from '../src/ai/shiftloss';

const NAMES = ['Blow Moulder 1', 'Filler 2', 'Labeler 3', 'Packer 4'];

describe('typed shift-log parser (pure, deterministic, offline)', () => {
  it('reads a labelled line and keeps the typed phrase as the quote', () => {
    const slip = parseTypedSlip('Blow Moulder 1: runtime 428 min, output 4320, rejected 372, energy 310 kWh');
    expect(slip).not.toBeNull();
    expect(slip!.machines).toHaveLength(1);
    const m = slip!.machines[0];
    expect(m).toMatchObject({ machine: 'Blow Moulder 1', runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 310 });
    expect(m.quote).toContain('runtime 428 min');
    expect(m.confidence).toBe(0.9);
    expect(slip!.warnings).toEqual([]);
    expect(slip!.overallConfidence).toBeLessThanOrEqual(0.9);
    expect(slip!.language).toBe('en');
  });

  it('handles thousands separators, units and mixed order', () => {
    const slip = parseTypedSlip('Filler 2: energy 280 kWh, rejected 120 pcs, output 4,320 units, run time 440 minutes');
    const m = slip!.machines[0];
    expect(m).toMatchObject({ runtimeMin: 440, outputUnits: 4320, rejectedUnits: 120, energyKwh: 280 });
  });

  it('splits several machines from known names — including one messy paragraph', () => {
    const lines = parseTypedSlip(
      'Blow Moulder 1: runtime 428 min, output 4320, rejected 372, energy 310 kWh\nFiller 2: runtime 440, output 5100, rejected 120, energy 280',
      NAMES,
    );
    expect(lines!.machines.map((m) => m.machine)).toEqual(['Blow Moulder 1', 'Filler 2']);

    const paragraph = parseTypedSlip(
      'night shift: Blow Moulder 1 runtime 428 min output 4320 rejected 372 energy 310 kWh. Filler 2 runtime 440 output 5100 rejected 120 energy 280 kWh. machine ok.',
      NAMES,
    );
    expect(paragraph!.machines.map((m) => m.machine)).toEqual(['Blow Moulder 1', 'Filler 2']);
    expect(paragraph!.machines[1]).toMatchObject({ runtimeMin: 440, outputUnits: 5100, rejectedUnits: 120, energyKwh: 280 });
  });

  it('keeps rows whose names are not in the twin as their own rows', () => {
    const slip = parseTypedSlip(
      'Blow Moulder 1: runtime 428, output 4320, rejected 372, energy 310\nFiller 2: runtime 440, output 5100, rejected 120, energy 280',
      ['Blow Moulder 1', 'Capsule Press'],
    );
    expect(slip!.machines.map((m) => m.machine)).toEqual(['Blow Moulder 1', 'Filler 2']);
    expect(slip!.machines[1]).toMatchObject({ runtimeMin: 440, outputUnits: 5100, rejectedUnits: 120, energyKwh: 280 });
  });

  it('normalises Devanagari digits to the same numbers as ASCII', () => {
    expect(normalizeDigits('४३२०')).toBe('4320');
    const ascii = parseTypedSlip('Blow Moulder 1: runtime 428, output 4320, rejected 372, energy 310');
    const dev = parseTypedSlip('Blow Moulder 1: runtime ४२८, output ४३२०, rejected ३७२, energy ३१०');
    expect(dev!.machines[0]).toMatchObject({
      runtimeMin: ascii!.machines[0].runtimeMin,
      outputUnits: ascii!.machines[0].outputUnits,
      rejectedUnits: ascii!.machines[0].rejectedUnits,
      energyKwh: ascii!.machines[0].energyKwh,
    });
    expect(dev!.language).toBe('mixed');
  });

  it('never invents a missing field: energy stays null with a warning', () => {
    const slip = parseTypedSlip('Blow Moulder 1: runtime 428, output 4320, rejected 372');
    expect(slip).not.toBeNull();
    expect(slip!.machines[0].energyKwh).toBeNull();
    expect(slip!.warnings.some((w) => /energy not found/i.test(w))).toBe(true);
    expect(slip!.machines[0].confidence).toBe(0.9);
  });

  it('returns null for junk, empty text and unlabelled partial numbers (no guessing)', () => {
    expect(parseTypedSlip('')).toBeNull();
    expect(parseTypedSlip('   \n  ')).toBeNull();
    expect(parseTypedSlip('hello world, machine is fine')).toBeNull();
    expect(parseTypedSlip('??? 123 !!!')).toBeNull();
    // Two bare numbers are NOT mapped to a guessed column order.
    expect(parseTypedSlip('Blow Moulder 1, 428, 4320')).toBeNull();
    const partial = parseTypedSlip('Blow Moulder 1: runtime 428, output 4320, 999');
    expect(partial).not.toBeNull();
    expect(partial!.machines[0]).toMatchObject({ runtimeMin: 428, outputUnits: 4320, rejectedUnits: null, energyKwh: null });
  });

  it('maps a complete positional (CSV-ish) row and says it assumed the order', () => {
    const slip = parseTypedSlip('Blow Moulder 1, 428, 4320, 372, 310');
    expect(slip!.machines[0]).toMatchObject({ runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 310 });
    expect(slip!.machines[0].confidence).toBe(0.7);
    expect(slip!.warnings.some((w) => /assumed column order/i.test(w))).toBe(true);
  });

  it('reads optional header fields without touching the machine rows', () => {
    const slip = parseTypedSlip(
      'Shift: Morning\nDate: 2026-12-18\nSupervisor: Ramesh\nShift length: 8 hours\nBlow Moulder 1: runtime 428, output 4320, rejected 372, energy 310',
    );
    expect(slip).toMatchObject({ shiftName: 'Morning', date: '2026-12-18', supervisor: 'Ramesh', shiftLengthMin: 480 });
    expect(slip!.machines).toHaveLength(1);
    expect(slip!.machines[0]).toMatchObject({ runtimeMin: 428, energyKwh: 310 });
    // "8 hours" is consumed whole — no leftover fragment becomes a bogus row warning.
    expect(slip!.warnings.some((w) => /no numbers found/i.test(w))).toBe(false);
  });

  it('keeps the first of a duplicated field and rejects out-of-range values', () => {
    const dup = parseTypedSlip('Blow Moulder 1: runtime 428, output 100, output 200, energy 310');
    expect(dup!.machines[0].outputUnits).toBe(100);
    expect(dup!.warnings.some((w) => /more than one/i.test(w))).toBe(true);

    const bad = parseTypedSlip('Blow Moulder 1: runtime 5000, output 4320, rejected 372');
    expect(bad!.machines[0].runtimeMin).toBeNull();
    expect(bad!.warnings.some((w) => /out of range/i.test(w))).toBe(true);
  });

  it('never reads scientific notation as a truncated number', () => {
    const labelled = parseTypedSlip('Blow Moulder 1: runtime 428, output 4320, rejected 372, energy 1e9');
    expect(labelled!.machines[0].energyKwh).toBeNull();
    expect(labelled!.warnings.some((w) => /scientific notation/i.test(w))).toBe(true);
    // Positional rows with a sci-notation cell are refused rather than shifted.
    expect(parseTypedSlip('Blow Moulder 1, 428, 4320, 372, 1e9')).toBeNull();
    // Plain numbers followed by a unit still read.
    const units = parseTypedSlip('Blow Moulder 1: runtime 428min, output 4320units, rejected 372pcs, energy 310kWh');
    expect(units!.machines[0]).toMatchObject({ runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 310 });
  });

  it('refuses extra, missing or out-of-range columns in a positional row', () => {
    expect(parseTypedSlip('Blow Moulder 1, 428, 4320, 372, 310, 99')).toBeNull();
    expect(parseTypedSlip('Blow Moulder 1, 428, 4320, 372')).toBeNull();
    // runtime 5000 min is impossible, so the assumed column order cannot be trusted
    expect(parseTypedSlip('Blow Moulder 1, 5000, 4320, 372, 310')).toBeNull();
  });

  it('never lets a twin machine name hijack another word, number or longer name', () => {
    const row = 'Blow Moulder 1: runtime 428, output 4320, rejected 372, energy 310';
    for (const names of [['1'], ['Press'], ['put'], ['Moulder'], ['310']]) {
      const slip = parseTypedSlip(row, names);
      expect(slip!.machines).toHaveLength(1);
      expect(slip!.machines[0]).toMatchObject({
        machine: 'Blow Moulder 1',
        runtimeMin: 428,
        outputUnits: 4320,
        rejectedUnits: 372,
        energyKwh: 310,
      });
    }
    const longer = parseTypedSlip('Blow Moulder 12: runtime 1, output 2, rejected 3, energy 4', ['Blow Moulder 1']);
    expect(longer!.machines[0].machine).toBe('Blow Moulder 12');
    const compressor = parseTypedSlip('Compressor: runtime 1, output 2, rejected 3, energy 4', ['Press']);
    expect(compressor!.machines[0].machine).toBe('Compressor');
  });

  it('drops a value whose label could mean more than one field', () => {
    const slip = parseTypedSlip('Blow Moulder 1: runtime 428, power output 4320, rejected 372, energy 310');
    expect(slip!.machines[0].outputUnits).toBeNull();
    expect(slip!.machines[0].energyKwh).toBe(310);
    expect(slip!.warnings.some((w) => /more than one field/i.test(w))).toBe(true);
  });

  it('accepts a typed name that merely contains a label keyword, but not a bare label', () => {
    const runner = parseTypedSlip('Runner 1: runtime 1, output 2, rejected 3, energy 4');
    expect(runner!.machines[0]).toMatchObject({ machine: 'Runner 1', runtimeMin: 1, outputUnits: 2, rejectedUnits: 3, energyKwh: 4 });
    expect(parseTypedSlip('runtime 428, output 4320, rejected 372, energy 310')).toBeNull();
    expect(parseTypedSlip('output: 4320, rejected 372, energy 310')).toBeNull();
  });

  it('skips a name made of control characters instead of inventing "Machine 1"', () => {
    expect(parseTypedSlip('\u0007: runtime 1, output 2, rejected 3, energy 4')).toBeNull();
  });

  it('warns once when more than twelve rows are typed', () => {
    const text = Array.from({ length: 15 }, (_, i) => `Machine ${i + 1}: runtime 100, output 200, rejected 10, energy 20`).join('\n');
    const slip = parseTypedSlip(text);
    expect(slip!.machines).toHaveLength(12);
    expect(slip!.warnings.filter((w) => /Only the first 12/i.test(w))).toHaveLength(1);
  });

  it('feeds the existing guard -> draft seam as an unapproved draft', () => {
    const slip = parseTypedSlip('Blow Moulder 1: runtime 428 min, output 4320, rejected 372, energy 310 kWh');
    const wire = guardDetectiveSlip(typedSlipToWire(slip!));
    expect(wire).not.toBeNull();
    expect(wire!.doc_type).toBe('shift_log');
    expect(wire!.machines).toHaveLength(1);
    expect(wire!.machines[0].runtime_min.value).toBe(428);
    expect(wire!.machines[0].machine.value).toBe('Blow Moulder 1');

    const draft = draftFromSlip(wire!, {
      source: 'manual',
      sourceLabel: 'Typed text — parsed draft, review before approving',
      imageUrl: null,
    });
    expect(draft.approved).toBe(false);
    expect(draft.source).toBe('manual');
    expect(draft.sourceLabel).toBe('Typed text — parsed draft, review before approving');
    expect(draft.machines).toHaveLength(1);
    expect(draft.machines[0]).toMatchObject({ runtimeMin: 428, outputUnits: 4320, rejectedUnits: 372, energyKwh: 310 });
  });
});
