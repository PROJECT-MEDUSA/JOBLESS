/**
 * Shared state types and AI gateway wire shapes.
 * Type-only module (no runtime imports).
 */
import type { Asset, Cartridge, Grid16, Params, SourceKind } from '../types';
import type { PlaybookResult } from '../ui/shift-lab';

export type Step = 'capture' | 'twin' | 'shift' | 'export';

/** Working document behind the compiled Cartridge (moved out of main.ts). */
export interface Doc {
  title: string;
  grid: Grid16;
  assets: Asset[];
  params: Params;
  kindHints: Record<number, Asset['kind']>;
  source: SourceKind;
  warnings: string[];
  presetId: string | null;
}

/** Asset fields the AI reader / triage agent is allowed to patch (never derived fields). */
export type LogField = 'load' | 'temp' | 'scrap' | 'kw' | 'active';

export type ParameterPatch = Partial<Pick<Asset, 'load' | 'temp' | 'scrap' | 'kw' | 'active'>>;

/** One human-reviewable field change produced by the paper-slip vision reader. */
export interface CapturedLogDiff {
  machineId: number;
  field: LogField;
  label: string;
  unit: string;
  before: number;
  after: number;
  /** 0..1 per-field confidence from the vision model. */
  confidence: number;
  /** Verbatim text from the paper (original script), shown next to the field. */
  quote: string;
  applied: boolean;
}

/** One AI-proposed intervention AFTER the deterministic engine has priced it. */
export interface VerifiedIntervention {
  id: string;
  rank: number;
  assetId: number;
  title: string;
  rootCause: string;
  actionSteps: string[];
  nepaliSummary: string;
  parameterPatch: ParameterPatch;
  /** true only when the patch is valid and produces a strictly positive engine saving. */
  verified: boolean;
  verifiedSavedHr: number;
  verifiedSavedYear: number;
  beforeBurn: number;
  afterBurn: number;
  riskBefore: number;
  riskAfter: number;
  /** Why the engine accepted or rejected the patch (shown on the card). */
  engineReason: string;
}

export interface JudgeState {
  active: boolean;
  builtAt: string;
  step: 1 | 2 | 3;
  done: { capture: boolean; fix: boolean; export: boolean };
}

/** Read-only snapshot of the live plant, exposed through src/state/plant.ts. */
export interface PlantState {
  doc: Doc;
  cart: Cartridge;
  viewCart: Cartridge;
  revision: number;
  step: Step;
  stress: number;
  selectedId: number | null;
  lastFixApplied: PlaybookResult | null;
  aiCaptures: CapturedLogDiff[];
  interventions: VerifiedIntervention[];
  judge: JudgeState;
}

// ---------------------------------------------------------------------------
// AI gateway wire shapes (server/ai-proxy.mjs -> src/ai/logvision.ts, triage.ts)
// ---------------------------------------------------------------------------

/** One extracted paper field: value (ASCII digits / string / null) + confidence + verbatim quote. */
export interface VisionField {
  value: number | string | null;
  confidence: number; // 0..1
  quote: string;
}

export interface LogVisionEntryWire {
  asset_name: VisionField;
  asset_id: VisionField;
  load_pct: VisionField;
  temp_c: VisionField;
  scrap_pct: VisionField;
  kw: VisionField;
  downtime_min: VisionField;
  status: VisionField;
  notes: VisionField;
}

export interface LogVisionEventWire {
  kind: 'diesel_fallback' | 'power_spike' | 'valve_leak' | 'other';
  asset_name: VisionField;
  magnitude: VisionField;
  unit: VisionField;
  note: VisionField;
}

/** `task: "logvision"` response (data field of the gateway envelope). */
export interface LogVisionResponse {
  doc_type: 'shift_log' | 'maintenance_slip' | 'floor_sketch' | 'unknown';
  language: 'en' | 'ne' | 'ne-roman' | 'mixed' | 'unknown';
  shift: { date: VisionField; shift_name: VisionField; supervisor: VisionField };
  entries: LogVisionEntryWire[];
  events: LogVisionEventWire[];
  overall_confidence: number; // 0..1
  warnings?: string[];
}

export interface TriagePatchWire {
  asset_id: number;
  field: LogField;
  value: number;
}

export interface TriageInterventionWire {
  rank: number;
  asset_id: number;
  title: string;
  root_cause: string;
  action_steps: string[];
  nepali_summary: string;
  parameter_patch: TriagePatchWire[];
  evidence_quotes?: string[];
  confidence?: number;
}

/** `task: "triage"` response (data field of the gateway envelope). */
export interface TriageResponse {
  interventions: TriageInterventionWire[];
}

/** Offline sample slip file shape (public/samples/slips/*.json). */
export interface SlipSampleFile {
  id: string;
  label: string;
  source: 'offline-sample';
  response: LogVisionResponse;
}
