/**
 * Judge mode checklist overlay (3 steps), rendered inside `.twin-overlay-tl`
 * below the ribbon. Hidden when judge mode is off.
 */
import { IDS } from '../state/ids';

export interface JudgeStepsState {
  step: 1 | 2 | 3;
  done: { capture: boolean; fix: boolean; export: boolean };
  collapsed?: boolean;
  captureMetric?: string;
  fixMetric?: string;
  exportMetric?: string;
}

export interface JudgeStepsHandlers {
  onExit(): void;
  onToggle?(): void;
}

const STEP_DEFS: Array<{ n: 1 | 2 | 3; id: string; label: string; hint: string }> = [
  { n: 1, id: IDS.judgeStep1, label: 'Capture Live Paper Input', hint: 'photo → JSON → diff' },
  { n: 2, id: IDS.judgeStep2, label: 'Verify AI Fix in 3D', hint: 'RISK / BURN → verified fix' },
  { n: 3, id: IDS.judgeStep3, label: 'Export Macro-Free .xlsx', hint: 'download & open in Excel' },
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Create or update the 3-step checklist inside `parent` (usually .twin-overlay-tl). */
export function renderJudgeSteps(parent: HTMLElement, state: JudgeStepsState, handlers: JudgeStepsHandlers): HTMLElement {
  let root = parent.querySelector<HTMLElement>(`#${IDS.judgeSteps}`);
  if (!root) {
    root = el('div', 'judge-steps');
    root.id = IDS.judgeSteps;
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Judge mode checklist');
    parent.appendChild(root);
  }
  root.classList.toggle('collapsed', !!state.collapsed);
  root.replaceChildren();

  const doneCount = [state.done.capture, state.done.fix, state.done.export].filter(Boolean).length;

  // Header: title + collapse toggle
  const head = el('div', 'judge-steps-head');
  const title = el('span', 'judge-steps-title', `JUDGE MODE · ${doneCount}/3`);
  const mini = el('div', 'judge-steps-mini');
  const toggle = el('button', undefined, state.collapsed ? 'Show' : 'Hide');
  toggle.id = IDS.judgeToggle;
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(!state.collapsed));
  toggle.title = 'Collapse / expand the 3-step checklist';
  toggle.onclick = () => handlers.onToggle?.();
  mini.append(toggle);
  head.append(title, mini);
  root.append(head);

  // Steps
  const list = el('div', 'jstep-list');
  const metrics: Record<1 | 2 | 3, string | undefined> = {
    1: state.captureMetric,
    2: state.fixMetric,
    3: state.exportMetric,
  };
  for (const def of STEP_DEFS) {
    const done = !!state.done[def.n === 1 ? 'capture' : def.n === 2 ? 'fix' : 'export'];
    const active = !done && state.step === def.n;
    const row = el('div', 'jstep');
    row.id = def.id;
    row.dataset.done = done ? '1' : '0';
    row.dataset.active = active ? '1' : '0';
    const n = el('span', 'jstep-n', done ? '✓' : String(def.n));
    const body = el('div', 'jstep-body');
    const label = el('span', 'jstep-l', def.label);
    const metric = el('span', 'jstep-m', done ? metrics[def.n] || 'done' : active ? 'next' : def.hint);
    body.append(label, metric);
    row.append(n, body);
    list.append(row);
  }
  root.append(list);

  // Footer: hint + exit
  const foot = el('div', 'judge-steps-foot');
  const hint = el('span', 'judge-steps-hint', state.step === 1 ? 'Step 1 · read a paper slip or build the judge floor' : state.step === 2 ? 'Step 2 · apply a verified fix, watch the twin cool' : 'Step 3 · export, open in Excel, edit a cell');
  const exit = el('button', undefined, 'Exit judge');
  exit.id = IDS.judgeExit;
  exit.type = 'button';
  exit.onclick = () => handlers.onExit();
  foot.append(hint, exit);
  root.append(foot);

  return root;
}

/** Remove the checklist overlay (judge mode off). */
export function removeJudgeSteps(): void {
  document.querySelector(`#${IDS.judgeSteps}`)?.remove();
}
