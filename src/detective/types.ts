/**
 * Shift Loss Detective — shared types.
 *
 * The detective is a deliberately small, honest workflow:
 *   slip photo -> AI/OCR draft -> supervisor review & approval
 *   -> deterministic cost maths (plain code, shown formulas)
 *   -> comparison against an explicitly supplied baseline
 *   -> ONE supported anomaly + ONE cautious investigation suggestion.
 *
 * Rule: anything the model extracts is a DRAFT with confidence + verbatim
 * quote. Only supervisor-approved values are used for money maths, and any
 * missing cost input is `null` = "unknown" (never invented).
 */
import type { VisionField } from '../state/types';

/** Structural alias so the pure engine can read wire fields without importing AI code. */
export type VisionFieldLike = VisionField;

export type MachineFieldKey = 'machine' | 'runtimeMin' | 'outputUnits' | 'rejectedUnits' | 'energyKwh';

/**
 * Stop-segment reasons. Controllable reasons (breakdown, material_wait,
 * changeover) are PRICED into downtime loss. External reasons (power_cut,
 * planned) are shown as minutes but NEVER priced. Unclassified minutes are
 * unpriced and block supervisor approval until classified.
 */
export type StopReason = 'breakdown' | 'material_wait' | 'changeover' | 'power_cut' | 'planned' | 'unclassified';

export interface StopSegment {
  reason: StopReason;
  minutes: number;
}

/** One supervisor edit of an extracted value, logged from → to. */
export interface FieldAuditEntry {
  /** Field key, e.g. "rejectedUnits" or "stops[0].reason". */
  field: string;
  by: string;
  at: string;
  from: number | string | null;
  to: number | string | null;
}

/** OCR quote provenance tier (see engine.quoteTier). */
export type QuoteTier = 'verified' | 'two-pass agreed' | 'pass-1 only' | 'unverified';

export interface CropRect {
  /** Percent of the slip image, 0..100. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CropMap = Partial<Record<MachineFieldKey, CropRect>>;

/** One editable machine row in the review table. `null` = unreadable / not recorded = unknown. */
export interface ShiftMachineRow {
  key: string;
  machine: string;
  runtimeMin: number | null;
  outputUnits: number | null;
  rejectedUnits: number | null;
  /** Optional: only when the slip records a kWh meter reading. null = not recorded. */
  energyKwh: number | null;
  /** 0..1 per-field extraction confidence; 0 when the field is missing. */
  confidence: Record<MachineFieldKey, number>;
  /** Verbatim text from the paper (original script) for each field. */
  quotes: Record<MachineFieldKey, string>;
  crops?: CropMap;
  /** Fields the supervisor edited by hand. */
  corrected: MachineFieldKey[];
  /**
   * Optional stop segments. When present, downtime minutes = sum of stops;
   * only controllable reasons are priced. When absent, downtime falls back to
   * (shift length − runtime) and is priced as before.
   */
  stops?: StopSegment[];
  /** From → to log of supervisor edits (extends `corrected`). */
  audit?: FieldAuditEntry[];
  /** Per-field OCR quote tier after an optional second look. */
  quoteTiers?: Partial<Record<MachineFieldKey, QuoteTier>>;
}

export type DraftSource = 'synthetic-sample' | 'live-ai' | 'manual';

export interface ShiftDraft {
  source: DraftSource;
  /** Human label shown wherever the data is used, e.g. "Synthetic sample slip — NOT a real factory log". */
  sourceLabel: string;
  imageUrl: string | null;
  date: string;
  shiftName: string;
  supervisor: string;
  shiftLengthMin: number | null;
  machines: ShiftMachineRow[];
  notes: string[];
  overallConfidence: number;
  warnings: string[];
  approved: boolean;
  approvedAt: string | null;
  /** Baseline-match tags (optional). `dataset` enforces provenance: no mixing. */
  sku?: string;
  line?: string;
  dataset?: string;
  /** Slip provenance from the reader: handwritten / degraded photo. */
  slip_meta?: { handwritten?: boolean; degraded?: boolean };
  /** Set when a second look disagreed — supervisor must confirm before approval. */
  needs_supervisor?: boolean;
}

/** Cost & timing inputs. `null` = unknown — the UI must show "unknown" and ask, never guess. */
export interface CostInputs {
  /** NPR per kWh. */
  tariffNprKwh: number | null;
  /** NPR lost margin per rejected unit. */
  unitMarginNpr: number | null;
  /** NPR per hour the line is stopped (contribution margin). */
  downtimeNprHr: number | null;
  /** Scheduled shift length in minutes. */
  shiftLengthMin: number | null;
}

export interface SnapshotMachine {
  machine: string;
  runtimeMin: number | null;
  outputUnits: number | null;
  rejectedUnits: number | null;
  energyKwh: number | null;
  /** Optional stop segments (same semantics as the draft row). */
  stops?: StopSegment[];
}

/** A baseline or previously confirmed shift, explicitly supplied by the user. */
export interface ShiftSnapshot {
  label: string;
  origin: 'saved-confirmed' | 'synthetic-sample' | 'manual';
  shiftLengthMin: number | null;
  machines: SnapshotMachine[];
  /** Baseline-match tags (optional). */
  sku?: string;
  line?: string;
  dataset?: string;
  shiftName?: string;
}

/**
 * Baseline match key. A prior shift matches only when its tags agree; the
 * `dataset` tag is a provenance lock — 'synthetic-demo' compares only to
 * 'synthetic-demo', and 'user-upload' is permanently read-through (never a
 * baseline).
 */
export interface BaselineKey {
  sku?: string;
  line?: string;
  dataset?: string;
  shiftName?: string;
}

export interface MachineCalc {
  machine: string;
  runtimeMin: number | null;
  outputUnits: number | null;
  rejectedUnits: number | null;
  energyKwh: number | null;
  /** rejected / (output + rejected) * 100 — output = GOOD units; gross = output + rejected. */
  rejectRatePct: number | null;
  /** Sum of stop minutes when stops exist, else shiftLengthMin - runtimeMin (clamped at 0). */
  downtimeMin: number | null;
  /** Stop minutes with controllable reasons (priced). Fallback downtime counts as controllable. */
  controllableDowntimeMin: number | null;
  /** Stop minutes with external reasons (power_cut, planned) — shown, NEVER priced. */
  externalDowntimeMin: number | null;
  /** Unclassified stop minutes — unpriced; blocks approval until classified. */
  unclassifiedDowntimeMin: number | null;
  /** rejectedUnits * unitMarginNpr */
  rejectedLossNpr: number | null;
  /** (controllableDowntimeMin / 60) * downtimeNprHr */
  downtimeLossNpr: number | null;
  /** energyKwh * tariffNprKwh — the energy cost change term (optional; null = unknown, never 0). */
  energyLossNpr: number | null;
  /** Sum of the known terms above; null when no term is known. */
  totalLossNpr: number | null;
  /** Human labels of what is unknown for this machine. */
  missing: string[];
  /** True only when every term (reject, downtime, energy) is known. */
  complete: boolean;
}

export interface CostBreakdown {
  machines: MachineCalc[];
  /** Sum of machine totals (known parts only); null when nothing is computable. */
  totalLossNpr: number | null;
  /** True only when every machine is complete. */
  complete: boolean;
  /** Cost inputs that are still unknown (labels), e.g. ["Unit margin (NPR/unit)"]. */
  missingInputs: string[];
}

export type AnomalyKind =
  | 'reject_rate'
  | 'downtime'
  | 'output'
  | 'none'
  | 'below-materiality'
  | 'needs-approval'
  | 'needs-baseline'
  | 'insufficient-data';

export interface AnomalyConfidence {
  /** 0..1 heuristic — NOT a statistical probability. */
  score: number;
  label: 'high' | 'medium' | 'low';
  /** Plain-language explanation of how the score was derived. */
  basis: string;
}

export interface AnomalyResult {
  kind: AnomalyKind;
  machine: string | null;
  /** Twin asset id when the machine name matches the loaded plant (for the map highlight). */
  assetId: number | null;
  headline: string;
  metricLabel: string;
  unit: string;
  current: number | null;
  baseline: number | null;
  delta: number | null;
  /** Relative change in %; null when baseline is 0 or unknown. */
  deltaPct: number | null;
  /** Extra cost vs baseline (current − baseline); null when a cost input is unknown. */
  costDeltaNpr: number | null;
  costDeltaFormula: string | null;
  costDeltaUnknownReason: string | null;
  /** Pre-registered claim-rule assessment (present when >= 3 matching priors were used). */
  claim?: {
    /** Number of matching prior baselines behind the rolling median. */
    n: number;
    crossing: boolean;
    /** null when cost inputs are incomplete (metric-only, cost unknown). */
    material: boolean | null;
  };
  /** Human-readable substitution lines, e.g. "Reject rate now = 372 ÷ (4320 + 372) = 7.93%". */
  formulaLines: string[];
  /** Provenance line: which slip vs which baseline. */
  source: string;
  /** Verbatim text from the paper supporting the anomaly (empty when none). */
  evidenceQuote: string;
  confidence: AnomalyConfidence;
  unknowns: string[];
  thresholds: { rejectDeltaPp: number; downtimeDeltaMin: number; outputShortfallPct: number };
}

export interface InvestigationSuggestion {
  /** One cautious, supervisor-facing investigation step. Never an instruction to change settings. */
  text: string;
  /** Always-present safety note. */
  safety: string;
}

// ---------------------------------------------------------------------------
// Slip wire shape (synthetic sample JSON + optional live AI task "shiftloss")
// ---------------------------------------------------------------------------

export interface DetectiveSlipMachineWire {
  machine: VisionField;
  runtime_min: VisionField;
  output_units: VisionField;
  rejected_units: VisionField;
  energy_kwh: VisionField;
  crops?: CropMap;
  /** Optional stop segments read from the slip (reason may be unclassified). */
  stops?: Array<{ reason?: string; minutes?: number }>;
  /** Per-field OCR quote tier after an optional second look. */
  quote_tiers?: Partial<Record<MachineFieldKey, QuoteTier>>;
}

export interface DetectiveSlipWire {
  doc_type: 'shift_log' | 'unknown';
  language: string;
  shift: {
    date: VisionField;
    shift_name: VisionField;
    supervisor: VisionField;
    shift_length_min: VisionField;
  };
  machines: DetectiveSlipMachineWire[];
  notes: string[];
  overall_confidence: number;
  warnings?: string[];
  /** Reader provenance: handwritten slip / degraded photo (second-look triggers). */
  slip_meta?: { handwritten?: boolean; degraded?: boolean };
  /** True when a second look disagreed — supervisor must confirm before approval. */
  needs_supervisor?: boolean;
}

/** One field where pass-1 and pass-2 disagreed. */
export interface SecondLookDispute {
  machine: string;
  field: string;
  /** Candidate value from pass 1 (number for numeric fields, text for text fields). */
  pass1: number | string | null;
  /** Candidate value from pass 2 (number for numeric fields, text for text fields). */
  pass2: number | string | null;
}

export interface SecondLookReconciliation {
  /** Merged wire: agreed values kept, disagreed values nulled. */
  wire: DetectiveSlipWire;
  disputes: SecondLookDispute[];
  needsSupervisor: boolean;
  /** ONE Nepali confirmation question when supervisor input is needed. */
  question: string | null;
}

export interface DetectiveSampleFile {
  id: string;
  label: string;
  source: 'synthetic-sample';
  disclaimer: string;
  /** Relative URL of the synthetic slip image shown as the source picture. */
  image: string;
  response: DetectiveSlipWire;
  /** Baseline-match tags carried into the draft (provenance lock). */
  sku?: string;
  line?: string;
  dataset?: string;
  /** Relative URLs of the synthetic baseline files for the rolling-median demo. */
  baselines?: string[];
}
