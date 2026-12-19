import { GRID, WALL, RED_MARK, COOL_MARK, type Grid16, type Raster } from '../types';
import { rasterToCanvas } from '../capture';
import { aiRequest } from './client';
import { guardEnum, guardNumber, type AiEnvelope } from './types';

export interface AiSketchCell {
  row: number;
  col: number;
  kind: 'floor' | 'wall' | 'machine' | 'cold';
  confidence: number;
}

export interface AiSketchResult {
  grid: Grid16 | null;
  cells: AiSketchCell[];
  confidence: number;
  aiUsed: boolean;
  notes: string[];
  error?: string;
}

interface SketchPayload {
  cells?: AiSketchCell[];
  confidence?: number;
}

const SKETCH_KINDS = ['floor', 'wall', 'machine', 'cold'] as const;

const REJECTED_NOTES = 'AI sketch read rejected by guardrails';
const PROVENANCE_NOTE = 'AI-proposed — review and accept';

function rejected(error?: string): AiSketchResult {
  return {
    grid: null,
    cells: [],
    confidence: 0,
    aiUsed: false,
    notes: [REJECTED_NOTES],
    error: error || REJECTED_NOTES,
  };
}

/**
 * Optional AI sketch reader. Produces a *candidate* Grid16 only — it never
 * touches deterministic state. ui-integration must show the grid as a
 * suggestion the user explicitly accepts ("Use AI grid"). Never throws.
 */
export async function aiReadSketch(
  raster: Raster,
  opts: { maxCells?: number } = {},
): Promise<AiSketchResult> {
  let dataUrl = '';
  try {
    if (typeof document === 'undefined') {
      return rejected('AI sketch read unavailable: no browser document');
    }
    const canvas = document.createElement('canvas');
    rasterToCanvas(raster, canvas);
    dataUrl = canvas.toDataURL('image/png');
  } catch (err) {
    return rejected(err instanceof Error ? err.message : 'AI sketch raster conversion failed');
  }

  let envelope: AiEnvelope<SketchPayload>;
  try {
    envelope = await aiRequest<SketchPayload>('sketch', {
      image: dataUrl,
      size: GRID,
      facts: [
        { label: 'grid', value: '16x16' },
        { label: 'legend', value: '0 floor, 1 wall, 2 machine, 3 cold' },
      ],
    });
  } catch (err) {
    return rejected(err instanceof Error ? err.message : 'AI sketch request failed');
  }

  if (!envelope || envelope.ok !== true) {
    return rejected(envelope?.error || 'AI sketch request did not return ok');
  }

  const rawCells: unknown[] = Array.isArray(envelope.data?.cells)
    ? (envelope.data.cells as unknown[])
    : [];
  if (rawCells.length === 0) return rejected(REJECTED_NOTES);

  const limitRaw = typeof opts.maxCells === 'number' && Number.isFinite(opts.maxCells)
    ? Math.max(0, Math.floor(opts.maxCells))
    : GRID * GRID;

  const seen = new Set<number>();
  const valid: AiSketchCell[] = [];
  let invalid = 0;

  for (const entry of rawCells) {
    if (!entry || typeof entry !== 'object') {
      invalid++;
      continue;
    }
    const e = entry as Record<string, unknown>;
    const row = e.row;
    const col = e.col;
    if (
      !Number.isInteger(row) || !Number.isInteger(col) ||
      (row as number) < 0 || (row as number) >= GRID ||
      (col as number) < 0 || (col as number) >= GRID
    ) {
      invalid++;
      continue;
    }
    const kind = guardEnum(e.kind, SKETCH_KINDS);
    if (kind === null) {
      invalid++;
      continue;
    }
    const key = (row as number) * GRID + (col as number);
    if (seen.has(key)) {
      invalid++;
      continue;
    }
    if (valid.length >= limitRaw) {
      invalid++;
      continue;
    }
    seen.add(key);
    valid.push({
      row: row as number,
      col: col as number,
      kind,
      confidence: guardNumber(e.confidence, 0, 1) ?? 0,
    });
  }

  // Guardrails: too few usable cells, or too high a fraction of the response
  // was junk, reject the whole AI proposal rather than trusting a partial read.
  if (valid.length < 8 || (rawCells.length > 0 && invalid / rawCells.length > 0.25)) {
    return rejected(REJECTED_NOTES);
  }

  const grid = new Uint8Array(GRID * GRID);
  let confSum = 0;
  for (const cell of valid) {
    const value = cell.kind === 'wall'
      ? WALL
      : cell.kind === 'machine'
        ? RED_MARK
        : cell.kind === 'cold'
          ? COOL_MARK
          : 0;
    grid[cell.row * GRID + cell.col] = value;
    confSum += cell.confidence;
  }

  return {
    grid,
    cells: valid,
    confidence: confSum / valid.length,
    aiUsed: true,
    notes: [PROVENANCE_NOTE],
  };
}

/** One-line, human-readable summary of an AI sketch result (plain text). */
export function aiSketchToSummary(r: AiSketchResult): string {
  const cells = Array.isArray(r?.cells) ? r.cells : [];
  let machines = 0;
  let walls = 0;
  for (const c of cells) {
    if (c.kind === 'machine') machines++;
    else if (c.kind === 'wall') walls++;
  }
  if (!r || !r.aiUsed || !r.grid) {
    return 'AI sketch unavailable — review before applying';
  }
  const confidence = typeof r.confidence === 'number' && Number.isFinite(r.confidence)
    ? r.confidence
    : 0;
  return `AI proposed ${machines} machines, ${walls} walls, ${Math.round(confidence * 100)}% mean confidence — review before applying`;
}
