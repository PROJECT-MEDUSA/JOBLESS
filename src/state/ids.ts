/** DOM ids shared between the shell markup and the UI modules. */
export const IDS = {
  // 03 Shift & What-If — AI triage panel
  aiTriagePanel: 'ai-triage-panel',
  aiTriageMount: 'ai-triage-mount',
  aiTriageStatus: 'ai-triage-status',
  aiTriageCards: 'ai-triage-cards',
  aiTriageApplyTop: 'btn-ai-apply-top',

  // JUDGE MODE — 3-step guided overlay (complements #judge-ribbon)
  judgeSteps: 'judge-steps',
  judgeStep1: 'js-1',
  judgeStep2: 'js-2',
  judgeStep3: 'js-3',
  judgeToggle: 'js-toggle',
  judgeExit: 'btn-judge-exit',
} as const;

export type DomId = (typeof IDS)[keyof typeof IDS];

/** Per-card ids inside #ai-triage-cards. */
export const triageCardId = (i: number): string => `ai-triage-card-${i}`;

/** Per-step ids inside #judge-steps. */
export const judgeStepId = (n: 1 | 2 | 3): string => IDS[`judgeStep${n}` as 'judgeStep1' | 'judgeStep2' | 'judgeStep3'];
