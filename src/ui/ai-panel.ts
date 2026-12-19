/**
 * Optional AI panel: renders AI state and forwards user intents through
 * handlers. Text is set via textContent.
 */

export interface AiPanelHandlers {
  onAsk?(question: string): void;
  onUseAiGrid?(assets: number): void;
  onApplyPlaybook?(): void;
  onDownloadReport?(markdown: string): void;
  onToggleVoice?(): void;
}

export interface AiPanelHandle {
  update(state: {
    aiAvailable: boolean;
    sketch?: { proposed: number; confidence: number; note: string } | null;
    explain?: { answer: string; refs: string[]; aiUsed: boolean } | null;
    playbook?: { actions: string[]; rationale: string; aiUsed: boolean } | null;
    report?: { markdown: string } | null;
    status?: string;
  }): void;
  setStatus(text: string): void;
  destroy(): void;
}

type AiState = Parameters<AiPanelHandle['update']>[0];
type StatusKind = 'ready' | 'offline' | 'error';
type Tag = keyof HTMLElementTagNameMap;

const MAX_QUESTION = 500;
const clampText = (value: string): string => value.trim().slice(0, MAX_QUESTION);

function make<K extends Tag>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeButton(id: string, label: string, primary = false): HTMLButtonElement {
  const button = make('button', primary ? 'ai-btn primary' : 'ai-btn', label);
  button.id = id;
  button.type = 'button';
  return button;
}

function makeSection(id: string, title: string): { details: HTMLDetailsElement; body: HTMLDivElement } {
  const details = make('details', 'ai-sec');
  details.id = id;
  const summary = make('summary', 'ai-sum', title);
  const body = make('div', 'ai-sec-body');
  details.append(summary, body);
  return { details, body };
}

function inferStatus(text: string): StatusKind {
  if (/offline|deterministic/i.test(text)) return 'offline';
  if (/error|fail|timeout|exception/i.test(text)) return 'error';
  if (/unavailable/i.test(text)) return 'offline';
  return 'ready';
}

export function mountAiPanel(host: HTMLElement, handlers: AiPanelHandlers = {}): AiPanelHandle {
  const root = make('div', 'ai-panel');
  const cleanups: Array<() => void> = [];

  const on = (target: HTMLElement, type: string, fn: () => void): void => {
    target.addEventListener(type, fn);
    cleanups.push(() => target.removeEventListener(type, fn));
  };

  // Header ------------------------------------------------------------------
  const head = make('header', 'ai-head');
  const eyebrow = make('span', 'ai-eyebrow', 'OPTIONAL AI LAYER · DETERMINISTIC CORE');
  const status = make('span', 'ai-status', 'AI OFFLINE · DETERMINISTIC MODE');
  status.id = 'ai-status';
  status.dataset.state = 'offline';
  status.setAttribute('role', 'status');
  head.append(eyebrow, status);
  root.append(head);

  // Sketch reading ----------------------------------------------------------
  const sketch = makeSection('ai-sec-sketch', 'Sketch reading');
  const sketchLine = make('p', 'ai-note', 'AI can propose a grid — you review and accept.');
  const sketchMeta = make('div', 'ai-meta');
  const sketchNote = make('p', 'ai-note ai-note-sub');
  sketchNote.id = 'ai-sketch-note';
  const sketchAccept = makeButton('ai-sketch-accept', 'Use AI grid', true);
  sketchAccept.disabled = true;
  sketch.body.append(sketchLine, sketchMeta, sketchNote, sketchAccept);
  root.append(sketch.details);

  // Ask about the numbers ---------------------------------------------------
  const ask = makeSection('ai-sec-ask', 'Ask about the numbers');
  const question = make('textarea', 'ai-input');
  question.id = 'ai-question';
  question.rows = 2;
  question.maxLength = MAX_QUESTION;
  question.placeholder = 'e.g. Why is this line the bottleneck?';
  question.setAttribute('aria-label', 'Question about the numbers');
  const askRow = make('div', 'ai-row');
  const askButton = makeButton('ai-ask', 'Ask', true);
  const count = make('span', 'ai-count', `0/${MAX_QUESTION}`);
  askRow.append(askButton, count);
  const answer = make('div', 'ai-answer');
  answer.id = 'ai-answer';
  answer.hidden = true;
  const answerText = make('p', 'ai-answer-text');
  answerText.id = 'ai-answer-text';
  const refs = make('div', 'ai-refs');
  const flag = make('span', 'ai-flag', 'AI USED');
  flag.hidden = true;
  answer.append(answerText, refs, flag);
  ask.body.append(question, askRow, answer);
  root.append(ask.details);

  // Playbook reason ---------------------------------------------------------
  const play = makeSection('ai-sec-playbook', 'Playbook reason');
  const actions = make('ul', 'ai-actions');
  const rationale = make('p', 'ai-rationale');
  const apply = makeButton('ai-apply', 'Apply playbook');
  apply.disabled = true;
  play.body.append(actions, rationale, apply);
  root.append(play.details);

  // Shift brief -------------------------------------------------------------
  const brief = makeSection('ai-sec-report', 'Shift brief');
  const reportButton = makeButton('ai-report', 'Download brief (.md)');
  reportButton.disabled = true;
  const reportNote = make('p', 'ai-note', 'The Shift brief button downloads a deterministic Markdown brief offline; AI only adds grounded prose when a local gateway is running.');
  brief.body.append(reportButton, reportNote);
  root.append(brief.details);

  // Voice question ----------------------------------------------------------
  const voice = makeSection('ai-sec-voice', 'Voice question');
  const voiceButton = makeButton('ai-voice', 'Enable voice');
  voiceButton.setAttribute('aria-pressed', 'false');
  const voiceHint = make('p', 'ai-note', 'Speak a question instead of typing. Only sent to the local gateway when you enable voice.');
  voice.body.append(voiceButton, voiceHint);
  root.append(voice.details);

  let reportMarkdown: string | null = null;
  let sketchAssets = 0;
  let voiceOn = false;

  const paintStatus = (text: string, kind?: StatusKind): void => {
    status.textContent = text;
    status.dataset.state = kind ?? inferStatus(text);
  };

  // Events ------------------------------------------------------------------
  on(question, 'input', () => {
    count.textContent = `${clampText(question.value).length}/${MAX_QUESTION}`;
  });
  on(askButton, 'click', () => {
    handlers.onAsk?.(clampText(question.value));
  });
  on(sketchAccept, 'click', () => {
    handlers.onUseAiGrid?.(sketchAssets);
  });
  on(apply, 'click', () => {
    handlers.onApplyPlaybook?.();
  });
  on(reportButton, 'click', () => {
    if (reportMarkdown !== null) handlers.onDownloadReport?.(reportMarkdown);
  });
  on(voiceButton, 'click', () => {
    voiceOn = !voiceOn;
    voiceButton.setAttribute('aria-pressed', String(voiceOn));
    voiceButton.textContent = voiceOn ? 'Disable voice' : 'Enable voice';
    handlers.onToggleVoice?.();
  });

  const update = (state: AiState): void => {
    if (state.status !== undefined) paintStatus(state.status);
    else paintStatus(
      state.aiAvailable ? 'AI READY' : 'AI OFFLINE · DETERMINISTIC MODE',
      state.aiAvailable ? 'ready' : 'offline',
    );

    const reading = state.sketch;
    if (reading) {
      sketchAssets = reading.proposed;
      // Accept either a 0–1 ratio or an already-scaled percentage.
      const confidence = reading.confidence <= 1
        ? Math.round(reading.confidence * 100)
        : Math.round(reading.confidence);
      sketchMeta.textContent = `Proposed ${reading.proposed} machine${reading.proposed === 1 ? '' : 's'} · ${confidence}% confidence`;
      sketchNote.textContent = reading.note || '';
      sketchAccept.disabled = false;
    } else {
      sketchAssets = 0;
      sketchMeta.textContent = '';
      sketchNote.textContent = '';
      sketchAccept.disabled = true;
    }

    const explain = state.explain;
    if (explain) {
      answerText.textContent = explain.answer || '';
      refs.replaceChildren(...explain.refs.map((ref) => make('span', 'ai-ref', ref)));
      flag.hidden = !explain.aiUsed;
      answer.hidden = false;
    } else {
      answerText.textContent = '';
      refs.replaceChildren();
      flag.hidden = true;
      answer.hidden = true;
    }

    const playbook = state.playbook;
    if (playbook) {
      actions.replaceChildren(...playbook.actions.map((action) => make('li', 'ai-action', action)));
      rationale.textContent = playbook.rationale || '';
      apply.disabled = false;
    } else {
      actions.replaceChildren();
      rationale.textContent = '';
      apply.disabled = true;
    }

    const report = state.report;
    reportMarkdown = report?.markdown ?? null;
    reportButton.disabled = reportMarkdown === null;
    reportNote.textContent = reportMarkdown
      ? `Brief ready · ${reportMarkdown.length} characters of Markdown.`
      : 'The Shift brief button downloads a deterministic Markdown brief offline; AI only adds grounded prose when a local gateway is running.';
  };

  const setStatus = (text: string): void => paintStatus(text);

  const destroy = (): void => {
    cleanups.forEach((off) => off());
    cleanups.length = 0;
    root.remove();
  };

  update({ aiAvailable: false });
  host.append(root);

  return { update, setStatus, destroy };
}
