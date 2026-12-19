import { describe, expect, it } from 'vitest';
import { getPreset } from '../src/presets';
import { ALERT_THRESHOLDS, computeAlerts, computeSensitivity } from '../src/ui/analysis';
import { deriveAssets } from '../src/types';

describe('plant alerts', () => {
  it('flags the PET Blow Moulder 1 as critical and stays deterministic', () => {
    const cart = getPreset('pet-plant');
    const alerts = computeAlerts(cart);
    const risk = alerts.find((a) => a.id === 'risk-1');
    expect(risk).toBeTruthy();
    expect(risk!.level).toBe('critical');
    expect(risk!.title).toBe(`Risk 65.3 ≥ ${ALERT_THRESHOLDS.risk}`);
    // Sorted critical first.
    expect(alerts[0].level).toBe('critical');
    // Sample tariff is called out honestly.
    expect(alerts.some((a) => a.id === 'tariff-sample')).toBe(true);
    // Never more than 8, and every alert has a title + detail.
    expect(alerts.length).toBeLessThanOrEqual(8);
    for (const a of alerts) {
      expect(a.title.length).toBeGreaterThan(4);
      expect(a.detail.length).toBeGreaterThan(8);
    }
  });

  it('does not call the NEA 8.55 tariff a placeholder (Works preset)', () => {
    const alerts = computeAlerts(getPreset('works'));
    expect(alerts.some((a) => a.id === 'tariff-sample')).toBe(false);
  });

  it('reports no threshold alerts once every line is fixed', () => {
    const cart = getPreset('pet-plant');
    // Simulate the playbook: load 68, temp 58-62, scrap 1.0-1.4, kw x0.85.
    const fixed = cart.assets.map((a) => ({
      ...a,
      load: Math.min(a.load, 68),
      temp: a.temp > 64 ? 58 + (a.id % 3) * 2 : a.temp,
      scrap: a.scrap > 1.6 ? 1 + (a.id % 3) * 0.2 : a.scrap,
      kw: a.kw > 20 ? Math.round(a.kw * 0.85) : a.kw,
    }));
    const alerts = computeAlerts({ ...cart, assets: fixed });
    expect(alerts.filter((a) => a.level !== 'info')).toEqual([]);
  });
});

describe('sensitivity ±30%', () => {
  it('matches a direct recomputation and sorts by swing', () => {
    const cart = getPreset('pet-plant');
    const s = computeSensitivity(cart, 30);
    expect(s.base).toBe(7671);
    expect(s.rows.length).toBe(4);
    // Sorted by largest swing first.
    for (let i = 1; i < s.rows.length; i++) expect(s.rows[i - 1].swing).toBeGreaterThanOrEqual(s.rows[i].swing);
    // Tariff: energy = ROUND(kW * tariff) per row, so +30% must raise total burn.
    const tariff = s.rows.find((r) => r.key === 'tariffNprKwh')!;
    const direct = deriveAssets(cart.assets, { ...cart.params, tariffNprKwh: 12.5 * 1.3 }, 100).reduce((a, x) => a + x.burn, 0);
    expect(tariff.burnHigh).toBe(direct);
    expect(tariff.burnHigh).toBeGreaterThan(s.base);
    // Downtime: 30% of risk cost, computed row by row.
    const dt = s.rows.find((r) => r.key === 'downtimeNprHr')!;
    const directDt = deriveAssets(cart.assets, { ...cart.params, downtimeNprHr: 2500 * 1.3 }, 100).reduce((a, x) => a + x.burn, 0);
    expect(dt.burnHigh).toBe(directDt);
    // Stacked all-four must bracket the base.
    expect(s.stackedHigh).toBeGreaterThan(s.base);
    expect(s.stackedLow).toBeLessThan(s.base);
  });

  it('handles the zero-margin campus preset without dividing by zero', () => {
    const s = computeSensitivity(getPreset('civic-campus'), 30);
    expect(s.base).toBe(3851);
    const margin = s.rows.find((r) => r.key === 'unitMarginNpr')!;
    expect(margin.swing).toBe(0);
    expect(Number.isFinite(s.stackedHigh)).toBe(true);
  });
});
