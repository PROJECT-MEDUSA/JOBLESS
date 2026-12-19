/**
 * Read-only bridge to the live plant state, used by the UI panels and the
 * judge overlay. main.ts registers the provider once at boot.
 */
import type { CapturedLogDiff, JudgeState, PlantState, VerifiedIntervention } from './types';

export type PlantProvider = () => PlantState;

let provider: PlantProvider | null = null;

/** Registered once by main.ts at boot. */
export function setPlantProvider(fn: PlantProvider | null): void {
  provider = fn;
}

/** Current read-only plant snapshot, or null before boot. */
export function plantSnapshot(): PlantState | null {
  return provider ? provider() : null;
}

export function emptyJudgeState(): JudgeState {
  return { active: false, builtAt: '', step: 1, done: { capture: false, fix: false, export: false } };
}

/**
 * AI-captured diffs + engine-verified interventions for the current plant.
 * Reset on preset / CSV / capture changes (main.ts calls resetAiState()).
 */
export const aiState: { captures: CapturedLogDiff[]; interventions: VerifiedIntervention[] } = {
  captures: [],
  interventions: [],
};

export function resetAiState(): void {
  aiState.captures = [];
  aiState.interventions = [];
}
