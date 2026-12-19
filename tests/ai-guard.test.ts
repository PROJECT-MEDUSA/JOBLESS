// Unit tests for the pure guards in src/ai/types.ts. No DOM, no gateway.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_TASKS,
  clampText,
  guardEnum,
  guardFacts,
  guardNumber,
  getAiConfig,
} from '../src/ai/types';

afterEach(() => {
  vi.unstubAllGlobals();
  // Defensive cleanup: a guard that regresses must not leave the realm polluted.
  delete (Object.prototype as Record<string, unknown>).polluted;
});

describe('AI_TASKS', () => {
  it('is the exact seven-task whitelist', () => {
    expect([...AI_TASKS]).toEqual([
      'sketch',
      'explain',
      'playbook',
      'log',
      'report',
      'voice',
      'shiftloss',
    ]);
    expect(AI_TASKS).toHaveLength(7);
    expect(new Set(AI_TASKS).size).toBe(7);
  });
});

describe('clampText', () => {
  it('strips control characters, trims and truncates', () => {
    expect(clampText('  a\u0001b\u007fc  ', 80)).toBe('abc');
    expect(clampText('\tLine & <A>\r\n now  ', 80)).toBe('Line & <A> now');
    expect(clampText('x'.repeat(100), 10)).toBe('x'.repeat(10));
  });

  it('handles nullish/non-string inputs and non-positive limits', () => {
    expect(clampText(null, 10)).toBe('');
    expect(clampText(undefined, 10)).toBe('');
    expect(clampText(123, 10)).toBe('123');
    expect(clampText('abc', 0)).toBe('');
    expect(clampText('abc', -1)).toBe('');
    expect(clampText('abc', Number.NaN)).toBe('');
    expect(clampText('abc', Number.POSITIVE_INFINITY)).toBe('');
  });
});

describe('guardNumber', () => {
  it('accepts finite numbers and numeric strings inside the range', () => {
    expect(guardNumber(42, 0, 100)).toBe(42);
    expect(guardNumber('42', 0, 100)).toBe(42);
    expect(guardNumber(' 12.5 ', 0, 100)).toBe(12.5);
    expect(guardNumber(0, 0, 100)).toBe(0);
    expect(guardNumber(100, 0, 100)).toBe(100);
  });

  it('rejects NaN, Infinity, empty strings, booleans and out-of-range values', () => {
    expect(guardNumber(Number.NaN, 0, 100)).toBeNull();
    expect(guardNumber(Number.POSITIVE_INFINITY, 0, 100)).toBeNull();
    expect(guardNumber(Number.NEGATIVE_INFINITY, 0, 100)).toBeNull();
    expect(guardNumber('-Infinity', 0, 100)).toBeNull();
    expect(guardNumber('', 0, 100)).toBeNull();
    expect(guardNumber('   ', 0, 100)).toBeNull();
    expect(guardNumber('12abc', 0, 100)).toBeNull();
    expect(guardNumber(true, 0, 100)).toBeNull();
    expect(guardNumber(null, 0, 100)).toBeNull();
    expect(guardNumber(-1, 0, 100)).toBeNull();
    expect(guardNumber(101, 0, 100)).toBeNull();
  });
});

describe('guardEnum', () => {
  const allowed = ['id', 'name', 'load'] as const;

  it('accepts only exact members of the whitelist', () => {
    expect(guardEnum('id', allowed)).toBe('id');
    expect(guardEnum('name', allowed)).toBe('name');
    expect(guardEnum('invented', allowed)).toBeNull();
    expect(guardEnum(1, allowed)).toBeNull();
    expect(guardEnum(null, allowed)).toBeNull();
  });

  it('rejects prototype-pollution keys', () => {
    expect(guardEnum('__proto__', allowed)).toBeNull();
    expect(guardEnum('constructor', allowed)).toBeNull();
    expect(guardEnum('prototype', allowed)).toBeNull();
    expect(guardEnum('toString', allowed)).toBeNull();
  });
});

describe('guardFacts', () => {
  it('returns [] for non-arrays', () => {
    expect(guardFacts(null)).toEqual([]);
    expect(guardFacts('facts')).toEqual([]);
    expect(guardFacts({ 0: { label: 'x', value: 1 } })).toEqual([]);
  });

  it('drops bad entries and sanitises the survivors', () => {
    const facts = guardFacts([
      { label: '  burn\u0001 ', value: ' 123 ', unit: ' NPR/hr ', ref: ' Data!L6 ' },
      { label: 'num', value: 12.5 },
      { label: 'bad-number', value: Number.NaN },
      { label: '', value: 1 },
      null,
      [],
      { label: 'array-value', value: [1, 2] },
      { label: null, value: 1 },
    ]);

    expect(facts).toEqual([
      { label: 'burn', value: '123', unit: 'NPR/hr', ref: 'Data!L6' },
      { label: 'num', value: 12.5 },
    ]);
  });

  it('clamps over-long strings and caps the list at 40', () => {
    const facts = guardFacts([
      {
        label: 'L'.repeat(200),
        value: 'V'.repeat(500),
        unit: 'U'.repeat(100),
        ref: 'R'.repeat(400),
      },
      ...Array.from({ length: 50 }, (_, i) => ({ label: `f${i}`, value: i })),
    ]);

    expect(facts).toHaveLength(40);
    expect(facts[0].label).toHaveLength(80);
    expect(facts[0].value).toHaveLength(200);
    expect(facts[0].unit).toHaveLength(32);
    expect(facts[0].ref).toHaveLength(160);
  });

  it('does not pollute Object.prototype with hostile keys', () => {
    const hostile = JSON.parse(
      '[' +
        '{"label":"__proto__","value":"polluted"},' +
        '{"label":"constructor","value":"x"},' +
        '{"label":"prototype","value":"y"},' +
        '{"label":"ok","value":1,"__proto__":{"polluted":true}}' +
        ']',
    ) as unknown[];
    const facts = guardFacts(hostile);

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);
    expect(facts).toHaveLength(4);
    expect(facts[0].label).toBe('__proto__');
    expect(facts[3].label).toBe('ok');
  });
});

describe('getAiConfig', () => {
  it('uses safe defaults when there is no window (SSR)', () => {
    vi.stubGlobal('window', undefined);
    expect(getAiConfig()).toEqual({
      endpoint: 'http://127.0.0.1:8787',
      timeoutMs: 15000,
      enabled: false,
    });
  });

  it('honours a window endpoint override and flags', () => {
    vi.stubGlobal('window', {
      __PT_AI_ENDPOINT__: '  http://localhost:9999///  ',
      __PT_AI_DISABLED__: false,
    });
    expect(getAiConfig()).toEqual({
      endpoint: 'http://localhost:9999',
      timeoutMs: 15000,
      enabled: true,
    });
  });

  it('respects __PT_AI_DISABLED__ and ignores non-string endpoints', () => {
    vi.stubGlobal('window', { __PT_AI_DISABLED__: true });
    expect(getAiConfig()).toEqual({
      endpoint: 'http://127.0.0.1:8787',
      timeoutMs: 15000,
      enabled: false,
    });

    vi.stubGlobal('window', { __PT_AI_ENDPOINT__: 123, __PT_AI_DISABLED__: false });
    expect(getAiConfig().endpoint).toBe('http://127.0.0.1:8787');
    expect(getAiConfig().enabled).toBe(true);
  });
});
