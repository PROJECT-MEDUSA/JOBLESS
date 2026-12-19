// Tests for AI triage + deterministic patch pricing (task: "triage"). Gateway calls are mocked.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPreset } from '../src/presets';
import { applyFixToAsset } from '../src/export';
import { previewPlaybook } from '../src/ui/shift-lab';
import type { Cartridge } from '../src/types';
import type {
  ParameterPatch,
  TriageResponse,
  VerifiedIntervention,
} from '../src/state/types';
import {
  TRIAGE_TIMEOUT_MS,
  aiTriage,
  buildTriageInput,
  guardTriage,
  toVerifiedInterventions,
  verifyPatch,
} from '../src/ai/triage';

const CART: Cartridge = getPreset('pet-plant');
const ASSET1 = CART.assets.find((a) => a.id === 1)!;
const ASSET2 = CART.assets.find((a) => a.id === 2)!;

function playbookPatch(asset: typeof ASSET1): ParameterPatch {
  const next = applyFixToAsset(asset);
  const patch: ParameterPatch = {};
  if (next.load !== asset.load) patch.load = next.load;
  if (next.temp !== asset.temp) patch.temp = next.temp;
  if (next.scrap !== asset.scrap) patch.scrap = next.scrap;
  if (next.kw !== asset.kw) patch.kw = next.kw;
  if (next.active !== asset.active) patch.active = next.active;
  return patch;
}

function wireFor(asset: typeof ASSET1, rank: number, extra: Partial<TriageResponse['interventions'][number]> = {}) {
  const patch = playbookPatch(asset);
  return {
    rank,
    asset_id: asset.id,
    title: `Fix ${asset.name}`,
    root_cause: `${asset.name} is outside the safe band.`,
    action_steps: ['Dial load to 68%', 'Clean heat exchanger'],
    nepali_summary: 'लोड घटाउनुहोस् र हिटर सफा गर्नुहोस्।',
    parameter_patch: Object.entries(patch).map(([field, value]) => ({
      asset_id: asset.id,
      field: field as 'load' | 'temp' | 'scrap' | 'kw' | 'active',
      value: value as number,
    })),
    ...extra,
  };
}

function stubBrowser(extra: Record<string, unknown> = {}): void {
  vi.stubGlobal('window', { ...extra });
}

function mockFetch(handler: (url: string, init?: RequestInit) => unknown): ReturnType<typeof vi.fn> {
  const fn = vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(url, init)));
  vi.stubGlobal('fetch', fn);
  return fn;
}

function gatewayOk(data: unknown, extra: Record<string, unknown> = {}): unknown {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ ok: true, data, model: 'test-text', elapsedMs: 5, ...extra }),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('buildTriageInput', () => {
  it('builds grounded facts and candidate patches from the PET preset', () => {
    const input = buildTriageInput(CART, [
      { assetName: 'Blow Moulder 1', note: 'valve leak near heater band', quote: 'भल्भ लिक' },
    ]);

    expect(input.facts.length).toBeGreaterThan(0);
    expect(input.facts.length).toBeLessThanOrEqual(40);
    expect(input.facts.some((f) => f.ref === 'Data!T17')).toBe(true);

    // Assets 1-3 are actionable on the PET preset; Label Line (id 4) is inside the safe band.
    expect(input.candidates.map((c) => c.asset_id)).toEqual([1, 2, 3]);
    for (const c of input.candidates) {
      const asset = CART.assets.find((a) => a.id === c.asset_id)!;
      const preview = previewPlaybook(asset, CART.params, 100);
      expect(preview.changed).toBe(true);
      expect(preview.savedHr).toBeGreaterThan(0);
      expect(c.name).toBe(asset.name);
      expect(typeof c.driver).toBe('string');
      expect(c.engine_action.length).toBeGreaterThan(0);
      expect(c.before).toEqual({
        load: asset.load,
        temp: asset.temp,
        scrap: asset.scrap,
        kw: asset.kw,
        active: asset.active,
      });
      const next = applyFixToAsset(asset);
      expect(c.after).toEqual({
        load: next.load,
        temp: next.temp,
        scrap: next.scrap,
        kw: next.kw,
        active: next.active,
      });
      expect(c.burn).toBe(preview.beforeBurn);
      expect(c.risk).toBe(preview.beforeRisk);
    }

    // Candidates are ordered by hourly saving, biggest first.
    const saved = input.candidates.map(
      (c) => previewPlaybook(CART.assets.find((a) => a.id === c.asset_id)!, CART.params, 100).savedHr,
    );
    expect(saved).toEqual([...saved].sort((a, b) => b - a));

    expect(input.log_findings).toEqual([
      { asset_name: 'Blow Moulder 1', notes: 'valve leak near heater band', quote: 'भल्भ लिक' },
    ]);
  });

  it('omits log_findings when no notes are supplied and caps candidates at 6', () => {
    expect(buildTriageInput(CART).log_findings).toBeUndefined();

    const many: Cartridge = {
      ...CART,
      assets: Array.from({ length: 9 }, (_, i) => ({
        ...ASSET1,
        id: i + 1,
        name: `Blow Moulder ${i + 1}`,
      })),
    };
    const input = buildTriageInput(many);
    expect(input.candidates).toHaveLength(6);
  });
});

describe('verifyPatch', () => {
  it('accepts the playbook-like patch and matches previewPlaybook exactly', () => {
    const preview = previewPlaybook(ASSET1, CART.params, 100);
    const patch: ParameterPatch = { load: 68, temp: 60, scrap: 1.2, kw: 61 };
    const res = verifyPatch(ASSET1, CART.params, patch);

    expect(res.verified).toBe(true);
    expect(res.beforeBurn).toBe(preview.beforeBurn);
    expect(res.afterBurn).toBe(preview.afterBurn);
    expect(res.savedHr).toBe(preview.savedHr);
    expect(res.savedHr).toBeGreaterThan(0);
    expect(res.savedYear).toBe(preview.savedHr * 2496);
    expect(res.riskBefore).toBe(preview.beforeRisk);
    expect(res.riskAfter).toBe(preview.afterRisk);
    expect(res.reason).toMatch(/^Engine: burn NPR \d+ → \d+\/hr, −\d+\/hr \(−\d+\.\d%\)$/);
  });

  it('accepts the derived playbook patch for every actionable PET asset', () => {
    for (const id of [1, 2, 3]) {
      const asset = CART.assets.find((a) => a.id === id)!;
      const preview = previewPlaybook(asset, CART.params, 100);
      const res = verifyPatch(asset, CART.params, playbookPatch(asset));
      expect(res.verified).toBe(true);
      expect(res.savedHr).toBe(preview.savedHr);
    }
  });

  it('accepts turning an active asset off via the active field', () => {
    const res = verifyPatch(ASSET1, CART.params, { active: 0 });
    expect(res.verified).toBe(true);
    expect(res.afterBurn).toBe(0);
    expect(res.savedHr).toBe(res.beforeBurn);
    expect(res.riskAfter).toBe(0);
  });

  it('rejects a no-op patch', () => {
    const res = verifyPatch(ASSET1, CART.params, { load: ASSET1.load });
    expect(res.verified).toBe(false);
    expect(res.savedHr).toBe(0);
    expect(res.savedYear).toBe(0);
    expect(res.afterBurn).toBe(res.beforeBurn);
    expect(res.reason).toMatch(/No change/);
  });

  it('rejects unknown fields and empty/non-object patches', () => {
    const unknownField = verifyPatch(ASSET1, CART.params, {
      load: 68,
      zone: 'Forming',
    } as unknown as ParameterPatch);
    expect(unknownField.verified).toBe(false);
    expect(unknownField.reason).toMatch(/not patchable/);

    expect(verifyPatch(ASSET1, CART.params, {}).verified).toBe(false);
    expect(
      verifyPatch(ASSET1, CART.params, null as unknown as ParameterPatch).verified,
    ).toBe(false);
  });

  it('rejects out-of-range and non-numeric values', () => {
    const cases: Array<[ParameterPatch, RegExp]> = [
      [{ load: 150 }, /outside/],
      [{ load: -1 }, /outside/],
      [{ temp: 200 }, /outside/],
      [{ temp: -40 }, /outside/],
      [{ scrap: 101 }, /outside/],
      [{ kw: 900 }, /outside/],
      [{ active: 2 } as unknown as ParameterPatch, /active must be 0 or 1/],
      [{ active: 0.5 } as unknown as ParameterPatch, /active must be 0 or 1/],
      [{ load: Number.NaN }, /finite number/],
      [{ load: '68' as unknown as number }, /finite number/],
    ];
    for (const [patch, reason] of cases) {
      const res = verifyPatch(ASSET1, CART.params, patch);
      expect(res.verified).toBe(false);
      expect(res.savedHr).toBe(0);
      expect(res.reason).toMatch(reason);
    }
  });

  it('rejects a patch that increases engine burn', () => {
    const res = verifyPatch(ASSET1, CART.params, { load: 100 });
    expect(res.verified).toBe(false);
    expect(res.savedHr).toBe(0);
    expect(res.afterBurn).toBeGreaterThan(res.beforeBurn);
    expect(res.reason).toMatch(/no saving/);
  });
});

describe('toVerifiedInterventions', () => {
  it('maps wire interventions to engine-verified interventions, sorted by rank', () => {
    const wire: TriageResponse = {
      interventions: [
        wireFor(ASSET2, 2, { evidence_quotes: ['Capsule Press noisy'], confidence: 0.8 }),
        wireFor(ASSET1, 1, { evidence_quotes: ['भल्भ लिक'], confidence: 0.9 }),
      ],
    };
    const out = toVerifiedInterventions(wire, CART, CART.params);
    expect(out).toHaveLength(2);
    expect(out.map((o) => o.id)).toEqual(['ai-fix-1', 'ai-fix-2']);
    expect(out.map((o) => o.assetId)).toEqual([1, 2]);
    expect(out.map((o) => o.rank)).toEqual([1, 2]);

    const first = out[0];
    const preview1 = previewPlaybook(ASSET1, CART.params, 100);
    expect(first.title).toBe('Fix Blow Moulder 1');
    expect(first.rootCause).toContain('Blow Moulder 1');
    expect(first.actionSteps).toEqual(['Dial load to 68%', 'Clean heat exchanger']);
    expect(first.nepaliSummary).toContain('लोड');
    expect(first.parameterPatch).toEqual(playbookPatch(ASSET1));
    expect(first.verified).toBe(true);
    expect(first.verifiedSavedHr).toBe(preview1.savedHr);
    expect(first.verifiedSavedYear).toBe(preview1.savedHr * 2496);
    expect(first.beforeBurn).toBe(preview1.beforeBurn);
    expect(first.afterBurn).toBe(preview1.afterBurn);
    expect(first.riskBefore).toBe(preview1.beforeRisk);
    expect(first.riskAfter).toBe(preview1.afterRisk);
    expect(first.engineReason).toMatch(/^Engine: burn NPR/);

    const second = out[1];
    const preview2 = previewPlaybook(ASSET2, CART.params, 100);
    expect(second.verified).toBe(true);
    expect(second.verifiedSavedHr).toBe(preview2.savedHr);
  });

  it('discards unknown asset ids, empty patches and foreign-asset patch items', () => {
    const wire: TriageResponse = {
      interventions: [
        {
          ...wireFor(ASSET1, 1),
          asset_id: 999,
          parameter_patch: [{ asset_id: 999, field: 'load', value: 68 }],
        },
        { ...wireFor(ASSET2, 2), parameter_patch: [] },
        {
          ...wireFor(ASSET1, 3),
          asset_id: 3,
          parameter_patch: [{ asset_id: 1, field: 'load', value: 68 }],
        },
      ],
    };
    const out = toVerifiedInterventions(wire, CART, CART.params);
    expect(out).toEqual([]);
  });

  it('keeps an unverified proposal so the UI can explain why Apply is disabled', () => {
    const wire: TriageResponse = {
      interventions: [
        {
          ...wireFor(ASSET1, 1),
          parameter_patch: [{ asset_id: 1, field: 'load', value: ASSET1.load }],
        },
        wireFor(ASSET2, 2),
      ],
    };
    const out = toVerifiedInterventions(wire, CART, CART.params);
    expect(out).toHaveLength(2);
    expect(out[0].verified).toBe(false);
    expect(out[0].verifiedSavedHr).toBe(0);
    expect(out[0].verifiedSavedYear).toBe(0);
    expect(out[0].engineReason).toMatch(/No change/);
    expect(out[1].verified).toBe(true);
  });

  it('returns [] for malformed wire input', () => {
    expect(toVerifiedInterventions(null as unknown as TriageResponse, CART, CART.params)).toEqual([]);
    expect(
      toVerifiedInterventions({ interventions: 'nope' } as unknown as TriageResponse, CART, CART.params),
    ).toEqual([]);
  });
});

describe('guardTriage', () => {
  const valid = wireFor(ASSET1, 1);
  const second = wireFor(ASSET2, 2);

  it('accepts 2-3 interventions and clamps strings/numbers', () => {
    const raw = {
      interventions: [
        {
          ...valid,
          title: 'T'.repeat(300),
          root_cause: 'R'.repeat(500),
          action_steps: Array.from({ length: 10 }, (_, i) => `step ${i} ${'x'.repeat(300)}`),
          nepali_summary: 'ने'.repeat(500),
          confidence: 2.5,
          evidence_quotes: Array.from({ length: 10 }, () => 'q'.repeat(300)),
          parameter_patch: [
            { asset_id: 1, field: 'load', value: 150 },
            { asset_id: 1, field: 'temp', value: -100 },
            { asset_id: 1, field: 'scrap', value: 500 },
            { asset_id: 1, field: 'kw', value: 999 },
            { asset_id: 1, field: 'active', value: 5 },
            { asset_id: 1, field: 'zone', value: 1 },
          ],
        },
        {
          ...second,
          confidence: -1,
          parameter_patch: [{ asset_id: 2, field: 'load', value: -10 }],
        },
        wireFor(CART.assets[2], 3),
        wireFor(CART.assets[3], 4),
      ],
    };
    const g = guardTriage(raw);
    expect(g).not.toBeNull();
    expect(g!.interventions).toHaveLength(3); // capped at 3
    expect(g!.interventions.map((i) => i.rank)).toEqual([1, 2, 3]);

    const first = g!.interventions[0];
    expect(first.title).toHaveLength(120);
    expect(first.root_cause).toHaveLength(300);
    expect(first.action_steps).toHaveLength(6);
    expect(first.action_steps[0]).toHaveLength(160);
    expect(first.nepali_summary).toHaveLength(400);
    expect(first.evidence_quotes).toHaveLength(5);
    expect(first.evidence_quotes![0]).toHaveLength(200);
    expect(first.confidence).toBe(1);

    const patch = Object.fromEntries(first.parameter_patch.map((p) => [p.field, p.value]));
    expect(patch.load).toBe(100);
    expect(patch.temp).toBe(-25);
    expect(patch.scrap).toBe(100);
    expect(patch.kw).toBe(500);
    expect(patch.active).toBe(1);
    expect(patch.zone).toBeUndefined();

    expect(g!.interventions[1].parameter_patch[0].value).toBe(0);
    expect(g!.interventions[1].confidence).toBe(0);
  });

  it('clamps active down to 0 when the model sends a negative value', () => {
    const g = guardTriage({
      interventions: [
        { ...valid, parameter_patch: [{ asset_id: 1, field: 'active', value: -3 }] },
        { ...second, parameter_patch: [{ asset_id: 2, field: 'active', value: 0.2 }] },
      ],
    });
    expect(g).not.toBeNull();
    expect(g!.interventions[0].parameter_patch[0].value).toBe(0);
    expect(g!.interventions[1].parameter_patch[0].value).toBe(0);
  });

  it('rejects malformed, empty, single-item and patchless responses', () => {
    expect(guardTriage(null)).toBeNull();
    expect(guardTriage({})).toBeNull();
    expect(guardTriage({ interventions: 'nope' })).toBeNull();
    expect(guardTriage({ interventions: [] })).toBeNull();
    expect(guardTriage({ interventions: [valid] })).toBeNull(); // needs 2-3
    expect(
      guardTriage({
        interventions: [
          { ...valid, parameter_patch: [] },
          { ...second, parameter_patch: [] },
        ],
      }),
    ).toBeNull();
    expect(
      guardTriage({
        interventions: [
          null,
          { ...valid, parameter_patch: [{ asset_id: 1, field: 'bogus', value: 5 }] },
        ],
      }),
    ).toBeNull();
    expect(guardTriage({ interventions: [valid, second, 'junk'] })).not.toBeNull();
  });
});

describe('aiTriage', () => {
  beforeEach(() => stubBrowser());

  const wire: TriageResponse = { interventions: [wireFor(ASSET1, 1), wireFor(ASSET2, 2)] };

  it('posts {task:"triage", input} and returns the guarded response', async () => {
    const input = buildTriageInput(CART);
    const fetchMock = mockFetch(() => gatewayOk(wire));
    const result = await aiTriage(input);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:8787/ai');
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body)) as { task: string; input: typeof input };
    expect(body.task).toBe('triage');
    expect(body.input.candidates).toHaveLength(3);
    expect(body.input.facts.length).toBeGreaterThan(0);

    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.response?.interventions).toHaveLength(2);
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('uses a 12 s default client timeout', async () => {
    expect(TRIAGE_TIMEOUT_MS).toBe(12000);
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const pending = aiTriage(buildTriageInput(CART));
    await vi.advanceTimersByTimeAsync(11999);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    expect(result.response).toBeNull();
    expect(result.error).toMatch(/timed out after 12000 ms/);
  });

  it('returns ok:false without throwing on network failure and gateway errors', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('gateway down'))));
    const offline = await aiTriage(buildTriageInput(CART));
    expect(offline.ok).toBe(false);
    expect(offline.response).toBeNull();
    expect(offline.error).toContain('gateway down');

    vi.unstubAllGlobals();
    stubBrowser();
    mockFetch(() => ({
      ok: false,
      status: 502,
      json: () => Promise.resolve({ ok: false, error: 'boom' }),
    }));
    const httpErr = await aiTriage(buildTriageInput(CART));
    expect(httpErr.ok).toBe(false);
    expect(httpErr.error).toContain('HTTP 502');
  });

  it('returns ok:false when the response is rejected by the guard', async () => {
    mockFetch(() => gatewayOk({ interventions: [] }));
    const res = await aiTriage(buildTriageInput(CART));
    expect(res.ok).toBe(false);
    expect(res.response).toBeNull();
    expect(res.error).toMatch(/rejected/);
  });

  it('short-circuits when there are no candidates and respects disabled/SSR', async () => {
    const fetchMock = mockFetch(() => gatewayOk(wire));
    const noCandidates = await aiTriage({ facts: [], candidates: [] });
    expect(noCandidates.ok).toBe(false);
    expect(noCandidates.error).toMatch(/No triage candidates/);
    expect(fetchMock).not.toHaveBeenCalled();

    stubBrowser({ __PT_AI_DISABLED__: true });
    const disabled = await aiTriage(buildTriageInput(CART));
    expect(disabled.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubGlobal('window', undefined);
    const ssr = await aiTriage(buildTriageInput(CART));
    expect(ssr.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// Type-level sanity: the mapped shape is exactly the frozen VerifiedIntervention.
const _typeCheck: VerifiedIntervention | null = toVerifiedInterventions(
  { interventions: [wireFor(ASSET1, 1), wireFor(ASSET2, 2)] },
  CART,
  CART.params,
)[0] ?? null;
void _typeCheck;
