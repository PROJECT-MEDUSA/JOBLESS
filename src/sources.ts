import type { Params } from './types';

/** Operating-hour basis shared by the ROI rows, Fix & Compare and the workbook. */
export const ANNUAL_HOURS = 2496;
export const ANNUAL_HOURS_NOTE = '48 h/week × 52 weeks';

export const FIELD_SAMPLE_NOTE =
  "Field-sample composite for a small Biratnagar packaging unit (Dec 2026): figures rounded at the owner's request — not a named company. Edit every number to your own plant.";

export interface SourceRef {
  id: string;
  label: string;
  detail: string;
  url?: string;
  accessed: string;
}

export interface ParamMeta {
  key: keyof Params;
  label: string;
  unit: string;
  sourceId: string;
  note: string;
}

/**
 * Every external or assumed figure the cost model multiplies. Figures were
 * checked on 2026-12-17; anything marked "verify" should be re-checked against
 * the latest NEA tariff order before it is presented as current.
 */
export const SOURCES: SourceRef[] = [
  {
    id: 'nea-tariff-2078',
    label: 'NEA industrial time-of-day tariff (ERC consumer tariff order 2078)',
    detail:
      'Industrial 11 kV time-of-day energy charge, wet season (Baishakh–Mangsir): peak NPR 10.50/kWh (17:00–23:00), normal NPR 8.55/kWh (05:00–17:00), off-peak NPR 5.40/kWh (23:00–05:00); demand charge NPR 250/kVA/month. Dry season (Paush–Chaitra) drops the off-peak band (23:00–05:00 billed at normal). The model uses the normal-hour rate NPR 8.55/kWh as a flat tariff. Set by the Electricity Regulatory Commission (Nepal) at its 140th meeting on 2078/07/08 BS (25 Oct 2021), effective for consumption from 1 Mangsir 2078 (17 Nov 2021); the ERC charge-order page listed no later NEA consumer tariff order as of 25 Nov 2026. Verify with latest NEA tariff order.',
    url: 'https://erc.gov.np/erc-notice-file/Notices-202602151535381532.pdf',
    accessed: '2026-12-17',
  },
  {
    id: 'nea-tariff-crosscheck',
    label: 'NEA Annual Report FY 2025/26, Appendix 4 (transcription) + secondary summary',
    detail:
      'Cross-check of the schedule: NEA Annual Report FY 2025/26 Appendix 4 (PDF pp.179–184, printed pp.169–174) reprints the same tariff table — at 132 kV industrial ToD, Baishakh–Mangsir is NPR 10.00/kWh peak (17:00–23:00), NPR 8.20 normal, NPR 4.65 off-peak (23:00–05:00); 33 kV is NPR 10.20 / 8.40 / 5.25; 11 kV is NPR 10.50 / 8.55 / 5.40. Official NEA page: https://www.nea.org.np/pages/consumer-tariff-rates (not directly retrievable from this network on 2026-12-17). Verify with latest NEA tariff order.',
    url: 'https://transparentgov.ai/wiki/data-erc-retail-tariffs/',
    accessed: '2026-12-17',
  },
  {
    id: 'field-sample',
    label: 'Sample plant data (field-sample composite, Dec 2026)',
    detail: FIELD_SAMPLE_NOTE,
    accessed: '2026-12-17',
  },
  {
    id: 'annualisation',
    label: 'Annualisation basis',
    detail:
      '2,496 operating hours per year = 48 h/week × 52 weeks (single 8-hour shift, 6 days a week, no holiday allowance). Used by savedWeek = savedHr × 48 and savedYear = savedHr × 2,496.',
    accessed: '2026-12-17',
  },
  {
    id: 'playbook',
    label: 'Operational playbook (deterministic, in-repo)',
    detail:
      'Maintenance actions are selected deterministically by topMetric() in src/types.ts (offline / temp / load / scrap / power) from zone + asset id; expected effect comes from previewPlaybook() in src/ui/shift-lab.ts (load capped at 68%, temp at 58–62 °C, scrap at 1.0–1.4%, kW × 0.85 when above 20 kW). Generic engineering practice, not a cited external source and not an LLM output.',
    accessed: '2026-12-17',
  },
];

export const PARAM_META: ParamMeta[] = [
  {
    key: 'downtimeNprHr',
    label: 'Downtime cost',
    unit: 'NPR/hr',
    sourceId: 'field-sample',
    note: 'Lost contribution per hour of unplanned stop — owner estimate, rounded; edit to your own plant (Data!T6).',
  },
  {
    key: 'tariffNprKwh',
    label: 'Electricity tariff',
    unit: 'NPR/kWh',
    sourceId: 'nea-tariff-2078',
    note: 'NEA 11 kV industrial normal-hour ToD energy charge, wet season (peak 10.50 / normal 8.55 / off-peak 5.40); flat-rate approximation — edit to your bill (Data!T7).',
  },
  {
    key: 'unitsPerHr',
    label: 'Line output',
    unit: 'units/hr',
    sourceId: 'field-sample',
    note: 'Good units per hour at normal run, rounded; edit to your own line (Data!T8).',
  },
  {
    key: 'unitMarginNpr',
    label: 'Unit margin',
    unit: 'NPR/unit',
    sourceId: 'field-sample',
    note: 'Contribution margin per good unit (not sale price), rounded; edit to your own product (Data!T9).',
  },
];

export function sourceById(id: string): SourceRef | undefined {
  return SOURCES.find((s) => s.id === id);
}

/**
 * Sources for a specific cartridge, with the tariff line telling the truth
 * about the rate actually used in Data!T7 (8.55 = NEA normal-hour ToD;
 * anything else is flagged as a sample placeholder to replace).
 */
export function sourcesFor(cart: { params?: { tariffNprKwh?: number } }): SourceRef[] {
  const tariff = Number(cart?.params?.tariffNprKwh);
  return SOURCES.map((s) => {
    if (s.id !== 'nea-tariff-2078') return { ...s };
    if (!Number.isFinite(tariff)) return { ...s };
    const used = Number.isInteger(tariff) ? String(tariff) : String(Math.round(tariff * 100) / 100);
    const isNea = Math.abs(tariff - 8.55) < 0.005;
    const lead = isNea
      ? `THIS WORKBOOK USES NPR ${used}/kWh (Data!T7) — the NEA 11 kV industrial normal-hour ToD energy charge, wet season, used flat.`
      : `THIS WORKBOOK USES NPR ${used}/kWh (Data!T7) — a sample placeholder, not a verified tariff. Replace it with your own bill before presenting figures as current.`;
    return { ...s, detail: `${lead} ${s.detail}` };
  });
}
