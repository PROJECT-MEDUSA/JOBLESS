import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';
import './styles.css';
import './ui/ai-styles.css';
import './styles/01-tokens.css';
import './styles/02-topbar.css';
import './styles/03-capture.css';
import './styles/04-twin-dock.css';
import './styles/05-twin-hud.css';
import './styles/06-drawer.css';
import './styles/07-shift.css';
import './styles/08-copilot.css';
import './styles/09-workbook.css';
import './styles/10-wb-grid.css';
import './styles/11-detective.css';
import './styles/12-polish.css';
import './styles/13-human-skin.css';

import { SHELL_HTML } from './shell';

import { cornerSnap, groupCells, gridToMap18, lowConfidenceCount, reviewCells, scanPhaseAt } from './capture';
import { riskColor, rgbCss, type LensMode } from './colors';
import { compileCartridge, mergeSeedAssets, triagePointer } from './compiler';
import { mergeCsv, parseCsv } from './csv';
import { renderDDA, type DdaScene } from './dda';
import { buildXlsx, applyFixToAsset, downloadWorkbook, ExportValidationError, preflightCartridge, verifyWorkbookParity, type WorkbookImage } from './export';
import { composeCaptionedStill, composeMachineStrip, type StripItem } from './twin-images';
import { evaluateWorkbook } from './formula-eval';
import { paintCell, reconcileAssets, type PaintTool } from './paint';
import { getPreset, getPresets } from './presets';
import { buildRail, stepFromT } from './rail';
import {
  analyzeCapture,
  assetUrl,
  cameraSupported,
  csvSampleByKey,
  imageToRaster,
  loadImage,
  loadPhotoRaster,
  sourceByKey,
  startCamera,
  type CaptureAnalysis,
} from './samples';
import { auditAdd, auditClear, auditList } from './audit';
import { setPlantProvider, aiState, resetAiState } from './state/plant';
import type { Doc, VerifiedIntervention } from './state/types';
import { renderJudgeSteps, removeJudgeSteps } from './judge/overlay';
import { bindTwinView } from './ui/twin-view';
import type { TriageHandle } from './ui/triage-card';
import type { DetectiveHandle } from './ui/detective';
import { looksLikeXlsx, pastedTableToCsv, xlsxToCsv } from './import';
import { initPwa, isStandalone } from './pwa';
// Optional AI layer — small client is always available; heavy modules load on demand.
import { aiHealth, isAiEnabled } from './ai/client';
import type { AiDiscoveryResult } from './ai/discovery';
import type { AiSketchResult } from './ai/sketch';
import type { AiPanelHandle } from './ui/ai-panel';
const aiLoaders = {
  sketch: () => import('./ai/sketch'),
  explain: () => import('./ai/explain'),
  playbook: () => import('./ai/playbook'),
  log: () => import('./ai/log'),
  report: () => import('./ai/report'),
  voice: () => import('./ai/voice'),
  panel: () => import('./ui/ai-panel'),
  triage: () => import('./ui/triage-card'),
};
import { ANNUAL_HOURS_NOTE, FIELD_SAMPLE_NOTE, PARAM_META, SOURCES, sourceById, sourcesFor } from './sources';
import { loadTemplate } from './template';
import type { CameraShot, CameraState, TwinHandle, TwinView } from './twin';
import { paintGrid } from './ui/grid-canvas';
import {
  previewPlaybook,
  renderCopilot,
  renderDiagnosticBrief,
  renderFixCompareView,
  renderShockView,
  type PlaybookResult,
  type ShockKind,
} from './ui/shift-lab';
import { renderParityView, renderReadinessView, renderSheetOther, renderWorkbookTable, type ExportViewState, type WorkbookView } from './ui/workbook-view';
import { buildBriefHtml } from './ui/brief';
import { renderAlerts, renderSensitivity } from './ui/analysis';
import { renderCardNumbers } from './ui/card-numbers';
import {
  DEFAULT_PARAMS,
  GRID,
  MAX_ASSETS,
  WALL,
  clamp,
  defaultAssetForSeed,
  deriveAssets,
  sanitizeText,
  worstOffender,
  type Asset,
  type AssetKind,
  type Cartridge,
  type Grid16,
  type Params,
  type Point,
  type Raster,
} from './types';

// ---------------------------------------------------------------------------
// DOM + format helpers
// ---------------------------------------------------------------------------

function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as unknown as T;
}
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] =>
  Array.from(root.querySelectorAll(sel));

const esc = (v: unknown): string =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
const fmt1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);

const kindColor = (k: AssetKind): string => (k === 'red' ? '#FF4D00' : k === 'cool' ? '#B8B6B0' : '#FFB020');

const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';

// ---------------------------------------------------------------------------
// Skeleton mount
// ---------------------------------------------------------------------------

const app = $('#app');
app.innerHTML = SHELL_HTML;

// ---------------------------------------------------------------------------
// Element refs
// ---------------------------------------------------------------------------

const studioEl = $<HTMLElement>('.studio');
const edCanvas = $<HTMLCanvasElement>('#editor');
const ddaCanvas = $<HTMLCanvasElement>('#dda');
const ddaCtx = ddaCanvas.getContext('2d')!;
const ddaLow = document.createElement('canvas');
ddaLow.width = 56;
ddaLow.height = 32;
const ddaLowCtx = ddaLow.getContext('2d')!;
const timeline = $<HTMLInputElement>('#timeline');
const stressInput = $<HTMLInputElement>('#stress');
const helpDialog = $<HTMLDialogElement>('#help-overlay');
const capCanvas = $<HTMLCanvasElement>('#cap-canvas');
const capCtx = capCanvas.getContext('2d')!;
const capPreview = $<HTMLCanvasElement>('#cap-preview');
const capTitle = $<HTMLInputElement>('#cap-title');
const capLoading = $('#cap-loading');

// ---------------------------------------------------------------------------
// Document + derived state
// ---------------------------------------------------------------------------

type Step = 'capture' | 'twin' | 'shift' | 'export';
type RightTab = 'inspect' | 'paint' | 'xray';

let doc!: Doc;
let cart!: Cartridge;
let viewCart!: Cartridge;
let revision = 0;
let currentStep: Step = 'twin';
let drawerOpen = false;
let displayedBurnHr: number | null = null;
let burnAnimRaf = 0;

let lens: LensMode = 'risk';
let stress = 100;
let selectedId: number | null = null;
let paintTool: PaintTool = 'red';
let paintActive: number | null = null;
let clearArmAt = 0;
let clearUndo: { grid: Grid16; assets: Asset[]; kindHints: Record<number, AssetKind>; title: string } | null = null;
let strokeAssets: Asset[] = [];
let strokeChanged = false;
let painting = false;
let hoverCell: { x: number; y: number } | null = null;

let railVisible = true;
let labelsVisible = true;
let twin: TwinHandle | null = null;
let frameState: CameraState = { x: 1.35, y: 1.35, yaw: 0, pitch: 0, mode: 'rail' };
let lastXray = 0;
let lastHud = 0;
let exporting = false;
let lastExport: ExportViewState | null = null;
let lastParity: { ok: boolean; checked: number; mismatches: number } | null = null;

// Judge path: provenance + guided "next action" chrome. The judge card is a
// prepared sample (not drawn live by a judge), so every label says so.
let judgeActive = false;
let judgeBuiltAt = '';
let judgeNext: 'fix' | 'export' = 'fix';
const judgeDone = { capture: false, fix: false, export: false };
let judgeCollapsed = false;
let triageHandle: TriageHandle | null = null;
let detectiveHandle: DetectiveHandle | null = null;
let twinBinding: { destroy(): void } | null = null;
const judgeGlowed: HTMLElement[] = [];
const JUDGE_EXPORT_ID = 'judge-floor-catalyst-2026';
const JUDGE_EXPORT_TITLE = 'Judge Floor · Catalyst 2026 (built live from prepared card)';

let shockKind: ShockKind | null = null;
let lastFixApplied: PlaybookResult | null = null;
let wbSel = { row: 6, col: 'L' };
let explodedOn = false;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const SHOT_ORDER: CameraShot[] = ['hero', 'bottleneck', 'cutaway', 'walk'];

// Live webcam state (capture bay)
let camStream: { stop(): void } | null = null;
let camVideo: HTMLVideoElement | null = null;
let camTimer = 0;
let camRaf = 0;
let camActive = false;

// Scan overlay theatre state
let capScanRaf = 0;
let capScanHideTimer = 0;
let capScanStart = 0;

// Ghost overlay + workbook parity + audit/capture-review state
let ghostOn = false;
let parityRunning = false;
type CellReview = ReturnType<typeof reviewCells>[number];
let capReviews: CellReview[] = [];
let capCorrected = 0;
let capReviewAt = 0;
let strokeCellCount = 0;
const paramLogged: Record<string, number> = {};

// Optional AI layer state. aiAvailable is only ever flipped by an explicit
// health probe — it stays false on plain offline loads and in e2e (no gateway),
// so no AI handler ever issues a request there.
let aiAvailable = false;
let aiMode: 'hosted' | 'local' | 'offline' = 'offline';
let aiHandle: AiPanelHandle | null = null;
let aiProbePromise: Promise<void> | null = null;
let pendingAiSketch: AiSketchResult | null = null;
let aiSketchSeq = 0;
const aiPanelState: {
  sketch: { proposed: number; confidence: number; note: string } | null;
  explain: { answer: string; refs: string[]; aiUsed: boolean } | null;
  playbook: { actions: string[]; rationale: string; aiUsed: boolean } | null;
  report: { markdown: string } | null;
} = { sketch: null, explain: null, playbook: null, report: null };

// ---------------------------------------------------------------------------
// Helpers: toasts, stage routing, drawer, logs
// ---------------------------------------------------------------------------

function toast(message: string, kind: '' | 'warn' | 'err' = ''): void {
  const wrap = $('#toasts');
  const node = document.createElement('div');
  node.className = `toast ${kind}`.trim();
  node.textContent = message;
  wrap.appendChild(node);
  while (wrap.children.length > 3) wrap.firstElementChild?.remove();
  window.setTimeout(() => {
    node.classList.add('out');
    window.setTimeout(() => node.remove(), 240);
  }, 2600);
}

// ---------------------------------------------------------------------------
// Paper <-> Twin before/after wipe (only when the twin was built from a sketch)
// ---------------------------------------------------------------------------

const wipeEl = $('#wipe');
const wipeImg = $<HTMLImageElement>('#wipe-img');
const wipeHandle = $('#wipe-handle');
let wipeOn = false;
let wipeDrag = false;
let wipePct = 50;

function wipeAvailable(): boolean {
  return !!cap.img && doc.source === 'offline-cv';
}

function setWipePct(pct: number): void {
  wipePct = clamp(pct, 4, 96);
  wipeEl.style.setProperty('--wp', `${wipePct}%`);
  wipeHandle.setAttribute('aria-valuenow', String(Math.round(wipePct)));
}

function setWipe(on: boolean): void {
  if (on && !wipeAvailable()) return;
  wipeOn = on;
  if (on && cap.img) {
    if (wipeImg.src !== cap.img.src) wipeImg.src = cap.img.src;
    setWipePct(wipePct);
  }
  wipeEl.hidden = !on;
  const tog = $('#tog-wipe');
  tog.classList.toggle('on', on);
  tog.classList.toggle('active', on);
  tog.setAttribute('aria-pressed', String(on));
  wipeDrag = false;
}

function toggleWipe(): void {
  if (!wipeAvailable()) {
    toast('Build a twin from a sketch first — then wipe between paper and model.', 'warn');
    return;
  }
  const next = !wipeOn;
  if (next) syncPlay(false);
  setWipe(next);
}

function syncWipeUi(): void {
  const can = wipeAvailable();
  $('#tog-wipe').hidden = !can;
  // Pre-load the sketch into the wipe layer so opening it never flashes empty.
  if (can && cap.img && wipeImg.src !== cap.img.src) wipeImg.src = cap.img.src;
  if (!can && wipeOn) setWipe(false);
}

function wipeFromPointer(e: PointerEvent): void {
  const r = wipeEl.getBoundingClientRect();
  if (r.width <= 0) return;
  setWipePct(((e.clientX - r.left) / r.width) * 100);
}

wipeEl.addEventListener('pointerdown', (e) => {
  wipeDrag = true;
  try {
    wipeEl.setPointerCapture(e.pointerId);
  } catch {
    /* pointer capture is best-effort */
  }
  wipeFromPointer(e);
});
wipeEl.addEventListener('pointermove', (e) => {
  if (wipeDrag) wipeFromPointer(e);
});
const endWipeDrag = (e: PointerEvent): void => {
  wipeDrag = false;
  try {
    wipeEl.releasePointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
};
wipeEl.addEventListener('pointerup', endWipeDrag);
wipeEl.addEventListener('pointercancel', endWipeDrag);
wipeEl.addEventListener('dblclick', () => setWipePct(50));
wipeHandle.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    setWipePct(wipePct - 4);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    setWipePct(wipePct + 4);
  } else if (e.key === 'Escape') {
    setWipe(false);
  }
});
$('#tog-wipe').addEventListener('click', toggleWipe);

// ---------------------------------------------------------------------------
// Formula Cam — step through the Excel chain (Energy -> Scrap -> Risk -> Burn)
// ---------------------------------------------------------------------------

const FCAM_STEPS: { col: string; note: string }[] = [
  { col: 'N', note: 'Energy = ROUND(Power kW × Tariff)' },
  { col: 'O', note: 'Scrap loss = ROUND(Scrap % × units/hr × margin)' },
  { col: 'P', note: 'Risk cost = ROUND(Risk % × downtime NPR/hr)' },
  { col: 'L', note: 'Burn = IF(offline, 0, Energy + Scrap loss + Risk cost)' },
];
let fcamTimer = 0;
let fcamStep = -1;
let fcamAssetId: number | null = null;

function setFcamButton(on: boolean): void {
  const btn = $('#btn-fcam');
  btn.classList.toggle('cam-on', on);
  const ico = btn.querySelector<HTMLElement>('.fcam-ico');
  const lbl = btn.querySelector<HTMLElement>('.fcam-lbl');
  if (ico || lbl) {
    if (ico) ico.textContent = on ? '■' : '▶';
    if (lbl) lbl.textContent = on ? 'Stop cam' : 'Formula Cam';
  } else {
    btn.textContent = on ? '■ Stop cam' : '▶ Formula Cam';
  }
}

function stopFormulaCam(rerender = false): void {
  if (fcamTimer) {
    window.clearTimeout(fcamTimer);
    fcamTimer = 0;
  }
  fcamStep = -1;
  fcamAssetId = null;
  setFcamButton(false);
  $('#wb-chain').classList.remove('fcam-live');
  if (rerender && cart) renderWorkbookPreview();
}

function fcamTick(): void {
  if (!cart || fcamStep >= FCAM_STEPS.length) {
    stopFormulaCam(true);
    return;
  }
  const step = FCAM_STEPS[fcamStep];
  wbSel.col = step.col;
  renderWorkbookPreview();
  const chain = $('#wb-chain');
  chain.classList.add('fcam-live');
  chain.textContent = `${fcamStep + 1}/${FCAM_STEPS.length} · ${step.note}  →  ${chain.textContent ?? ''}`;
  const cell = document.querySelector<HTMLElement>(`#wb-grid td[data-row="${wbSel.row}"][data-col="${step.col}"]`);
  if (cell) {
    cell.classList.add('cell-live');
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // re-trigger the pulse on each step
    window.setTimeout(() => cell.classList.remove('cell-live'), 950);
  }
  fcamStep++;
  if (fcamStep >= FCAM_STEPS.length) {
    fcamTimer = window.setTimeout(() => {
      const traced = cart?.assets.find((a) => a.id === fcamAssetId)?.name ?? 'machine';
      stopFormulaCam(true);
      toast(`Formula Cam traced ${traced}: Energy → Scrap → Risk → Burn match the twin to the rupee.`);
    }, 2400);
    fcamStep = FCAM_STEPS.length; // hold on the final Burn step until the timer fires
    return;
  }
  fcamTimer = window.setTimeout(fcamTick, 1650);
}

function startFormulaCam(): void {
  if (!cart) return;
  stopFormulaCam(false);
  wbView = 'data';
  const arr = [...cart.assets].sort((a, b) => a.id - b.id);
  if (!arr.length) {
    toast('No machines to trace yet — paint or capture a plan first.', 'warn');
    return;
  }
  const target = arr.find((a) => a.id === selectedId) ?? worstOffender(cart.assets) ?? arr[0];
  if (target.id !== selectedId) selectAsset(target.id);
  const idx = arr.findIndex((a) => a.id === target.id);
  wbSel = { row: 6 + Math.max(0, idx), col: FCAM_STEPS[0].col };
  fcamAssetId = target.id;
  fcamStep = 0;
  setFcamButton(true);
  fcamTick();
}

$('#btn-fcam').addEventListener('click', () => {
  if (fcamStep >= 0) stopFormulaCam(true);
  else startFormulaCam();
});

function setStep(step: Step): void {
  if (step !== 'export' && fcamStep >= 0) stopFormulaCam(false);
  if (step !== 'twin' && stageMode) setStageMode(false);
  currentStep = step;
  studioEl.dataset.mode = step;
  const order: Step[] = ['capture', 'twin', 'shift', 'export'];
  const idx = order.indexOf(step);

  $$('#steps li').forEach((li) => {
    const s = li.dataset.step as Step;
    const i = order.indexOf(s);
    li.classList.toggle('active', s === step);
    li.classList.toggle('done', i < idx);
  });

  for (const s of order) {
    const stageEl = $<HTMLElement>(`#stage-${s}`);
    const active = s === step;
    stageEl.hidden = !active;
    stageEl.classList.toggle('is-active', active);
    if (active) stageEl.scrollTop = 0;
  }

  if (step === 'twin') {
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  } else if (step === 'capture') {
    if (cap.raster) startCapScan();
  } else if (step === 'shift') {
    renderCopilotPanel();
    renderAssumptions();
    renderAudit();
  } else if (step === 'export') {
    if (cart) {
      syncRecalcInputs();
      void runParity();
    }
    // Mounts the lazy Excel-bridge panel; it only probes on its own when the
    // bridge was reachable before (no console noise when the bridge is off).
    void ensureExcelPanel();
  }
  if (step !== 'capture') stopLiveCamera(true);
}

function setDrawerOpen(open: boolean): void {
  drawerOpen = open;
  studioEl.classList.toggle('drawer-collapsed', !open);
  studioEl.classList.toggle('drawer-open', open);
  const btn = $('#btn-drawer');
  btn.setAttribute('aria-expanded', String(open));
  btn.classList.toggle('active', open);
  btn.classList.toggle('on', open);
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

let stageMode = false;
function setStageMode(on: boolean): void {
  stageMode = on;
  document.body.classList.toggle('stage-mode', on);
  const btn = document.querySelector<HTMLButtonElement>('#btn-stage');
  if (btn) {
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.innerHTML = on ? 'Exit stage <kbd>P</kbd>' : 'Stage <kbd>P</kbd>';
  }
  if (on) setDrawerOpen(false);
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function setRTab(tab: RightTab): void {
  $$('#rtabs .rtab').forEach((b) => {
    const on = b.dataset.rtab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  const panels = $$('.rtab-panel');
  if (panels.some((p) => p.dataset.rpanel)) {
    panels.forEach((p) => p.classList.toggle('active', p.dataset.rpanel === tab));
  } else {
    const order: RightTab[] = ['inspect', 'paint', 'xray'];
    panels.forEach((p, i) => p.classList.toggle('active', order[i] === tab));
  }
  const panelHost = document.querySelector<HTMLElement>('.rtab-panels');
  if (panelHost) panelHost.scrollTop = 0;
  if (tab === 'xray') refreshXray();
}

function renderCopilotPanel(): void {
  if (!cart) return;
  renderCopilot(document, cart, stress, {
    onSelect: (id) => {
      selectAsset(id);
    },
    onApply: (id) => {
      const res = applyPlaybook(id);
      if (!res) return;
      if (!res.changed) {
        toast(`${res.name} is already inside the safe band.`, 'warn');
        return;
      }
      toast(`Playbook applied to ${res.name} · saves NPR ${fmt(res.savedHr)}/hr (NPR ${fmt(res.savedYear)}/yr)`);
      renderCopilotPanel();
    },
    onApplyAll: (ids) => {
      let savedHr = 0;
      let savedYear = 0;
      let applied = 0;
      for (const id of ids) {
        const res = applyPlaybook(id);
        if (res && res.changed) {
          applied++;
          savedHr += res.savedHr;
          savedYear += res.savedYear;
        }
      }
      if (!applied) {
        toast('Every line in the plan is already inside the safe band.', 'warn');
        return;
      }
      toast(`Plan applied · ${applied} line${applied === 1 ? '' : 's'} fixed · −NPR ${fmt(savedHr)}/hr (−NPR ${fmt(savedYear)}/yr)`);
      renderCopilotPanel();
    },
  });
}

function logLine(text: string, kind: '' | 'warn' | 'err' = ''): void {
  const log = $('#csv-log');
  const line = document.createElement('div');
  line.className = `line ${kind}`.trim();
  line.textContent = text;
  log.appendChild(line);
  while (log.children.length > 14) log.firstElementChild?.remove();
  log.scrollTop = log.scrollHeight;
}

function clearLog(): void {
  $('#csv-log').innerHTML = '';
}

// ---------------------------------------------------------------------------
// Audit trail · assumptions & sources · parity proof
// ---------------------------------------------------------------------------

function logAudit(kind: string, label: string, detail?: string): void {
  try {
    auditAdd(kind as Parameters<typeof auditAdd>[0], label, detail);
  } catch {
    /* audit is best-effort — never block the user action */
  }
  renderAudit();
}

// ---------------------------------------------------------------------------
// Optional AI layer — every network path is opt-in and fails soft. No request
// is made unless the page explicitly configured a gateway or the user asked
// for an AI action. This keeps the core and e2e console-error-free.
// ---------------------------------------------------------------------------

/**
 * URL opt-in for the optional local AI gateway. Called once at boot, before
 * any `isAiEnabled()` / `window.__PT_AI_ENDPOINT__` read.
 *   ?ai=1 (or bare ?ai / ?ai=) -> http://127.0.0.1:8787
 *   ?ai=<url>                  -> that URL (percent-decoded)
 * Only http://127.0.0.1 or http://localhost origins are accepted; anything
 * else is ignored silently. No `ai` param -> zero side effects, so a plain
 * page load never sets the endpoint and never contacts the gateway.
 * An endpoint already set on `window` (e.g. from devtools) is left untouched.
 */
function applyAiOptIn(): void {
  if (typeof window === 'undefined' || typeof location === 'undefined') return;
  try {
    const params = new URLSearchParams(location.search);
    if (!params.has('ai')) return;
    const existing = window.__PT_AI_ENDPOINT__;
    if (typeof existing === 'string' && existing.trim()) return;
    const raw = params.get('ai') ?? '';
    let candidate = 'http://127.0.0.1:8787';
    if (raw && raw !== '1') {
      const decoded = decodeURIComponent(raw).trim();
      let parsed: URL;
      try {
        parsed = new URL(decoded);
      } catch {
        return;
      }
      if (parsed.protocol !== 'http:' || parsed.username || parsed.password) return;
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return;
      candidate = parsed.origin;
    }
    window.__PT_AI_ENDPOINT__ = candidate;
  } catch {
    /* malformed query — leave AI off */
  }
}

function syncAiPanel(status?: string): void {
  aiHandle?.update({
    aiAvailable,
    sketch: aiPanelState.sketch,
    explain: aiPanelState.explain,
    playbook: aiPanelState.playbook,
    report: aiPanelState.report,
    ...(status ? { status } : {}),
  });
}

function probeAiHealth(): Promise<void> {
  if (aiProbePromise) return aiProbePromise;
  aiProbePromise = (async () => {
    // AI is opt-in: no explicit endpoint means no probe, no network, no console noise.
    const optedIn = typeof window !== 'undefined' && Boolean(window.__PT_AI_ENDPOINT__);
    if (!isAiEnabled() || !optedIn) {
      aiAvailable = false;
    } else {
      try {
        const health = await aiHealth(1200);
        aiAvailable = health.ok === true;
      } catch {
        aiAvailable = false;
      }
    }
    syncAiPanel(aiAvailable ? 'AI READY' : 'AI OFFLINE · DETERMINISTIC MODE');
  })();
  return aiProbePromise;
}

/**
 * Boot-time endpoint discovery (local ?ai= gateway -> hosted /api proxy ->
 * offline). Never throws; every probe is short and guarded inside
 * discoverAiEndpoint so a static preview stays console-error-free.
 */
async function initAiDiscovery(): Promise<void> {
  let res: AiDiscoveryResult;
  try {
    const { discoverAiEndpoint } = await import('./ai/discovery');
    res = await discoverAiEndpoint();
  } catch {
    res = { endpoint: null, mode: 'offline' };
  }
  if (typeof window === 'undefined') return;
  const existing = window.__PT_AI_ENDPOINT__;
  if (res.endpoint && !(typeof existing === 'string' && existing.trim())) {
    window.__PT_AI_ENDPOINT__ = res.endpoint;
  }
  aiMode = res.mode;
  aiAvailable = res.mode !== 'offline';
  syncAiPanel(aiAvailable ? 'AI READY' : 'AI OFFLINE · DETERMINISTIC MODE');
  try {
    window.dispatchEvent(new CustomEvent('pt-ai-mode', { detail: res }));
  } catch {
    /* CustomEvent unavailable — the pill keeps its boot value */
  }
}

function showAiSketchNote(text: string | null): void {
  const note = document.querySelector<HTMLElement>('#stage-capture #ai-sketch-note');
  const noteText = document.querySelector<HTMLElement>('#stage-capture #ai-sketch-note-text');
  const accept = document.querySelector<HTMLButtonElement>('#stage-capture #ai-grid-accept');
  if (noteText) noteText.textContent = text ?? '';
  if (note) note.hidden = !text;
  if (accept) accept.hidden = !text;
}

function maybeProposeAiGrid(): void {
  if (!aiAvailable || !isAiEnabled()) return;
  // The hosted proxy serves `shiftloss` + `agent` only; on hosted the sketch grid
  // stays deterministic (no request, no console 400).
  if (aiMode === 'hosted') return;
  const rectified = cap.analysis?.rectified;
  if (!rectified) return;
  const seq = ++aiSketchSeq;
  // Fire-and-forget: #cap-seeds has already been painted by renderCapSide().
  void aiLoaders.sketch().then((m) => m.aiReadSketch(rectified))
    .then((res) => {
      if (seq !== aiSketchSeq || !res.grid || !res.aiUsed) return;
      const cells = Array.isArray(res.cells) ? res.cells : [];
      const machines = cells.filter((c) => c && c.kind === 'machine').length;
      const pct = Math.round(res.confidence <= 1 ? res.confidence * 100 : res.confidence);
      const note = `AI proposes ${machines} machine${machines === 1 ? '' : 's'} (${pct}% confidence) — review before applying`;
      pendingAiSketch = res;
      showAiSketchNote(note);
      aiPanelState.sketch = { proposed: machines, confidence: res.confidence, note };
      syncAiPanel();
    })
    .catch(() => {
      /* optional AI — never surface a failure in the UI */
    });
}

function clearAiSketchProposal(): void {
  aiSketchSeq++;
  pendingAiSketch = null;
  showAiSketchNote(null);
  aiPanelState.sketch = null;
  syncAiPanel();
}

function applyAiGrid(): void {
  if (!pendingAiSketch?.grid) {
    toast('No AI grid proposed yet — review a sketch first.', 'warn');
    return;
  }
  try {
    // Same grid -> asset path as the deterministic capture/paint flow.
    const grouped = groupCells(new Uint8Array(pendingAiSketch.grid));
    const seeds = grouped.seeds;
    if (!seeds.length) {
      toast('The AI grid had no machines — nothing was applied.', 'warn');
      return;
    }
    const assets = mergeSeedAssets(seeds, []);
    const kindHints: Record<number, AssetKind> = {};
    for (const s of seeds) kindHints[s.id] = s.kind;
    doc.grid = grouped.grid;
    doc.assets = assets;
    doc.kindHints = kindHints;
    doc.source = 'offline-cv';
    selectedId = null;
    lastFixApplied = null;
    logAudit('correct', `Applied AI-proposed grid (${assets.length} machine${assets.length === 1 ? '' : 's'})`, doc.title);
    toast(`Applied AI grid · ${assets.length} machines · review before shipping`);
    recompile();
    clearAiSketchProposal();
  } catch {
    toast('Could not apply the AI grid — deterministic layout kept.', 'warn');
  }
}

function deterministicAskAnswer(question: string): string {
  const worst = worstOffender(viewCart.assets);
  const fact = worst
    ? `${worst.name} is the worst offender at NPR ${fmt(worst.burn)}/hr; load ${Math.round(worst.load)}%, ${Math.round(worst.temp)}°C, scrap ${fmt1(worst.scrap)}%. `
    : 'No active machines are in the current model. ';
  return `AI is unavailable, so here is the deterministic view of “${question.slice(0, 120)}”: ${fact}Burn = energy + scrap loss + risk cost — no LLM touches the arithmetic.`;
}

async function handleAsk(question: string): Promise<void> {
  const q = String(question || '').trim();
  if (!q) {
    aiHandleStatus('Type a question first');
    return;
  }
  await probeAiHealth();
  if (!aiAvailable) {
    aiPanelState.explain = { answer: deterministicAskAnswer(q), refs: [], aiUsed: false };
    syncAiPanel('Deterministic answer — AI unavailable');
    return;
  }
  aiHandleStatus('Asking AI…');
  try {
    const { aiExplainCost } = await aiLoaders.explain();
    const res = await aiExplainCost(viewCart, q, { assetId: selectedId ?? undefined, stress });
    const shaped = res as unknown as { answer?: string; refs?: string[]; aiUsed?: boolean; error?: string };
    const answer =
      typeof shaped.answer === 'string' && shaped.answer.trim()
        ? shaped.answer
        : shaped.error
          ? `AI unavailable — ${shaped.error}`
          : 'No answer returned.';
    const refs = Array.isArray(shaped.refs) ? shaped.refs.filter((r): r is string => typeof r === 'string') : [];
    const aiUsed = shaped.aiUsed === true;
    aiPanelState.explain = { answer, refs, aiUsed };
    syncAiPanel(aiUsed ? 'Grounded answer' : 'Deterministic answer — AI unavailable');
  } catch {
    aiPanelState.explain = { answer: deterministicAskAnswer(q), refs: [], aiUsed: false };
    syncAiPanel('Deterministic answer — AI unavailable');
  }
}

function aiHandleStatus(text: string): void {
  aiHandle?.setStatus(text);
}

async function handlePlaybook(): Promise<void> {
  await probeAiHealth();
  const assetId = selectedId ?? worstOffender(viewCart.assets)?.id ?? 0;
  try {
    const { aiPlaybook, deterministicPlaybook } = await aiLoaders.playbook();
    const res: { actions: string[]; rationale: string; aiUsed: boolean } = aiAvailable
      ? await aiPlaybook(viewCart, assetId, stress)
      : deterministicPlaybook(viewCart, assetId);
    aiPanelState.playbook = { actions: res.actions, rationale: res.rationale, aiUsed: res.aiUsed };
    syncAiPanel(aiAvailable && res.aiUsed ? 'AI playbook ready' : 'Deterministic playbook — AI unavailable');
    toast('AI actions are suggestions only — apply them with Apply Fix / Fix & Compare.');
  } catch {
    aiHandleStatus('Playbook suggestions unavailable');
  }
}

function briefMarkdown(res: unknown): string {
  if (typeof res === 'string') return res;
  if (res && typeof res === 'object') {
    const r = res as Record<string, unknown>;
    if (typeof r.markdown === 'string') return r.markdown;
    if (typeof r.text === 'string') return r.text;
  }
  return '';
}

function downloadBrief(markdown: string): void {
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'paper-twin-shift-brief.md';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function generateBrief(): Promise<void> {
  // The deterministic shift brief is always available offline. When a local AI
  // gateway is configured it may add grounded commentary; numbers always come
  // from the deterministic model either way.
  try {
    const { deterministicBrief, aiPlantBrief } = await aiLoaders.report();
    let result = deterministicBrief(viewCart, { includeAudit: true });
    if (isAiEnabled() && typeof window !== 'undefined' && window.__PT_AI_ENDPOINT__) {
      await probeAiHealth();
      if (aiAvailable) {
        try {
          const aiRes = await aiPlantBrief(viewCart, { includeAudit: true });
          if (aiRes && aiRes.aiUsed) result = aiRes;
        } catch {
          /* deterministic brief stays authoritative */
        }
      }
    }
    const markdown = briefMarkdown(result);
    if (!markdown) {
      toast('No shift brief was produced.', 'warn');
      return;
    }
    aiPanelState.report = { markdown };
    syncAiPanel(result.aiUsed ? 'Brief ready · AI commentary grounded' : 'Brief ready · deterministic');
    downloadBrief(markdown);
    logAudit('export', 'paper-twin-shift-brief.md', result.aiUsed ? 'Shift brief (AI commentary, grounded)' : 'Shift brief (deterministic)');
    toast('Shift brief downloaded · paper-twin-shift-brief.md');
  } catch {
    toast('Could not generate the shift brief.', 'warn');
  }
}

async function handleVoice(): Promise<void> {
  const { recordVoice, stopVoiceRecording, voiceSupported } = await aiLoaders.voice();
  const voiceBtn = document.querySelector<HTMLButtonElement>('#ai-mount #ai-voice');
  if (voiceBtn && voiceBtn.getAttribute('aria-pressed') === 'false') {
    stopVoiceRecording();
    aiHandleStatus('Voice stopped');
    return;
  }
  if (!voiceSupported()) {
    aiHandleStatus('Voice unavailable on this browser');
    toast('Voice input is not supported here.', 'warn');
    return;
  }
  aiHandleStatus('Listening…');
  try {
    const res = await recordVoice({ maxMs: 6000 });
    if (res.error || !res.text) {
      aiHandleStatus(res.error || 'No speech recognized');
      return;
    }
    const ta = document.querySelector<HTMLTextAreaElement>('#ai-mount #ai-question');
    if (ta) {
      ta.value = res.text;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    aiHandleStatus(res.aiUsed ? 'Voice question ready' : 'Voice transcription unavailable');
  } catch {
    aiHandleStatus('Voice input failed');
  }
}

async function mountAiLayer(): Promise<void> {
  void mountAiWorkbench();
  const host = document.querySelector<HTMLElement>('#ai-mount');
  if (!host) return;
  try {
    const { mountAiPanel } = await aiLoaders.panel();
    aiHandle = mountAiPanel(host, {
      onAsk: (q) => void handleAsk(q),
      onUseAiGrid: () => applyAiGrid(),
      onApplyPlaybook: () => void handlePlaybook(),
      onDownloadReport: (md) => downloadBrief(md),
      onToggleVoice: () => void handleVoice(),
    });
  } catch {
    aiHandle = null;
    return;
  }
  // Panel markup is owned by ai-panel.ts; light decoration only.
  const applyBtn = host.querySelector<HTMLButtonElement>('#ai-apply');
  if (applyBtn) {
    applyBtn.disabled = false;
    applyBtn.textContent = 'Use AI actions';
    applyBtn.title = 'Suggest actions — apply only with Apply Fix / Fix & Compare';
  }
  const voiceBtn = host.querySelector<HTMLButtonElement>('#ai-voice');
  if (voiceBtn) voiceBtn.title = (await aiLoaders.voice()).voiceHint();
  document.querySelector<HTMLButtonElement>('#ai-report-btn')?.addEventListener('click', () => void generateBrief());
  document.querySelector<HTMLButtonElement>('#stage-capture #ai-grid-accept')?.addEventListener('click', applyAiGrid);
  syncAiPanel();
  if (isAiEnabled() && typeof window !== 'undefined' && window.__PT_AI_ENDPOINT__) void probeAiHealth();
}

/** Apply an engine-verified AI intervention patch to the live plant. */
function applyVerifiedIntervention(iv: VerifiedIntervention): void {
  if (!iv.verified) {
    toast('Engine did not verify this patch — nothing applied.', 'warn');
    return;
  }
  const a = doc.assets.find((x) => x.id === iv.assetId);
  if (!a) return;
  const p = iv.parameterPatch;
  if (p.load !== undefined) a.load = clamp(p.load, 0, 100);
  if (p.temp !== undefined) a.temp = clamp(p.temp, -25, 140);
  if (p.scrap !== undefined) a.scrap = clamp(p.scrap, 0, 100);
  if (p.kw !== undefined) a.kw = clamp(p.kw, 0, 500);
  if (p.active !== undefined) a.active = p.active ? 1 : 0;
  lastFixApplied = null;
  aiState.interventions = [...aiState.interventions.filter((x) => x.id !== iv.id), iv];
  selectedId = iv.assetId;
  recompile();
  logAudit('playbook', `AI triage fix applied · ${iv.title}`, iv.engineReason);
  toast(`Verified fix applied to ${a.name} · −NPR ${fmt(iv.verifiedSavedHr)}/hr`);
  if (judgeActive) {
    judgeDone.fix = true;
    showJudgeNext('export');
  }
}

/** Top AI intervention from the last triage run, only while its saving still exists on the live plant. */
function aiTopVerifiedFix(): VerifiedIntervention | null {
  const top = triageHandle?.getTopVerified?.() ?? null;
  if (!top || !top.verified) return null;
  const a = doc.assets.find((x) => x.id === top.assetId);
  if (!a) return null;
  const prev = previewPlaybook(a, cart.params, stress);
  return prev.changed && prev.savedHr > 0 ? top : null;
}

/** Mount the Shift Loss Detective panel (photo → review → calculation → decision). */
async function mountDetectivePanel(): Promise<void> {
  const host = document.querySelector<HTMLElement>('#detective-root');
  if (!host || detectiveHandle) return;
  try {
    const { mountDetective } = await import('./ui/detective');
    detectiveHandle = mountDetective(host, {
      getMachineNames: () => doc.assets.map((a) => a.name),
      getMap: () =>
        cart
          ? { grid: cart.grid, assets: cart.assets.map((a) => ({ id: a.id, name: a.name })) }
          : null,
      resolveAssetId: (name) => {
        const n = name.trim().toLowerCase();
        if (!n) return null;
        const hit = doc.assets.find((a) => a.name.trim().toLowerCase() === n);
        if (hit) return hit.id;
        const partial = doc.assets.find((a) => {
          const k = a.name.trim().toLowerCase();
          return k.includes(n) || n.includes(k);
        });
        return partial ? partial.id : null;
      },
      onShowInTwin: (assetId) => focusAsset(assetId),
      getAiMode: () => aiMode,
      toast: (msg, kind) => toast(msg, kind),
      logAudit: (kind, label, detail) => logAudit(kind, label, detail),
    });
  } catch {
    detectiveHandle = null;
  }
}

/** Mount the workbench panels lazily (keeps the initial bundle small). */
async function mountAiWorkbench(): Promise<void> {
  const triageHost = document.querySelector<HTMLElement>('#ai-triage-mount');
  if (triageHost && !triageHandle) {
    try {
      const { mountAiTriage } = await aiLoaders.triage();
      triageHandle = mountAiTriage(triageHost, {
        getCart: () => cart ?? null,
        getNotes: () =>
          aiState.captures
            .filter((c) => c.applied)
            .map((c) => ({
              assetName: doc.assets.find((a) => a.id === c.machineId)?.name ?? `#${c.machineId}`,
              note: `${c.label} ${c.before} → ${c.after}`,
              quote: c.quote,
            })),
        onApply: (iv) => applyVerifiedIntervention(iv),
        toast: (msg, kind) => toast(msg, kind),
        logAudit: (kind, label, detail) => logAudit(kind, label, detail),
      });
    } catch {
      triageHandle = null;
    }
  }
}

function auditTime(ev: Record<string, unknown>): string {
  const raw = ev.ts ?? ev.time ?? ev.at ?? ev.timestamp ?? ev.t;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour12: false });
  }
  if (typeof raw === 'string' && raw) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d.toLocaleTimeString('en-GB', { hour12: false });
    return raw.length > 12 ? raw.slice(11, 19) : raw;
  }
  return '';
}

function renderAudit(): void {
  const list = document.querySelector<HTMLElement>('#audit-list');
  if (!list) return;
  let events: Array<Record<string, unknown>> = [];
  try {
    events = auditList() as unknown as Array<Record<string, unknown>>;
  } catch {
    events = [];
  }
  if (!events.length) {
    list.innerHTML = '<div class="audit-empty">No actions yet — capture, edits and exports are logged here.</div>';
    return;
  }
  list.innerHTML = events
    .map((ev) => {
      const kind = String(ev.kind ?? ev.type ?? 'event');
      const label = String(ev.label ?? ev.text ?? ev.message ?? '');
      const detail = ev.detail != null && String(ev.detail).length ? String(ev.detail) : '';
      const time = auditTime(ev);
      return `<div class="audit-row" data-kind="${esc(kind)}"><span class="audit-kind">${esc(kind)}</span><span class="audit-main"><b>${esc(label)}</b>${detail ? `<span class="audit-detail">${esc(detail)}</span>` : ''}</span><span class="audit-time">${esc(time)}</span></div>`;
    })
    .join('');
  list.scrollTop = list.scrollHeight;
}

window.addEventListener('pt:audit', () => renderAudit());

function sourceInfo(id: string): { url?: string; label: string } {
  let src: unknown;
  try {
    src = sourceById(id);
  } catch {
    src = undefined;
  }
  if (!src) {
    try {
      const all = SOURCES as unknown as Array<Record<string, unknown>>;
      src = Array.isArray(all) ? all.find((s) => s && s.id === id) : undefined;
    } catch {
      src = undefined;
    }
  }
  if (src && typeof src === 'object') {
    const r = src as Record<string, unknown>;
    const url = typeof r.url === 'string' && r.url ? r.url : undefined;
    const label = String(r.label ?? r.title ?? r.name ?? r.publisher ?? id);
    return { url, label };
  }
  return { label: id };
}

function fmtParamValue(key: string, v: number): string {
  if (key === 'tariffNprKwh') return String(Math.round(v * 100) / 100);
  return fmt(v);
}

function renderAssumptions(): void {
  const host = document.querySelector<HTMLElement>('#assumptions');
  if (!host || !doc) return;
  const params = (cart?.params ?? doc.params) as unknown as Record<string, number>;
  type Meta = { key: string; label: string; unit: string; sourceId: string; note?: string };
  const metaList = PARAM_META as unknown as Meta[];
  const rows = (Array.isArray(metaList) ? metaList : [])
    .map((m) => {
      const raw = params[m.key];
      const num = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
      const src = sourceInfo(String(m.sourceId));
      const note = m.note ?? src.label;
      const srcEl = src.url
        ? `<a class="assume-src" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer" title="${esc(note)}">${esc(src.label)}</a>`
        : `<span class="assume-src" title="${esc(note)}">${esc(src.label)}</span>`;
      return `<div class="assume-row" title="${esc(note)}"><span class="assume-label">${esc(m.label)}</span><span class="assume-val">${esc(fmtParamValue(m.key, num))} <i>${esc(m.unit)}</i></span>${srcEl}</div>`;
    })
    .join('');
  const notes: string[] = [];
  if (typeof ANNUAL_HOURS_NOTE === 'string' && ANNUAL_HOURS_NOTE) notes.push(ANNUAL_HOURS_NOTE);
  const fieldNote: unknown = FIELD_SAMPLE_NOTE;
  if (typeof fieldNote === 'string' && fieldNote) notes.push(fieldNote);
  host.innerHTML = `<div class="assume-rows">${rows || '<div class="assume-row"><span class="assume-label">No parameter metadata available.</span></div>'}</div>${
    notes.length ? `<div class="assume-foot">${notes.map((n) => `<span>${esc(n)}</span>`).join('')}</div>` : ''
  }`;
}

function syncParamLogged(): void {
  if (!doc) return;
  for (const p of paramInputs) paramLogged[p.id] = doc.params[p.key];
}

async function runParity(): Promise<void> {
  const out = document.querySelector<HTMLElement>('#parity-out');
  if (!out || parityRunning) return;
  parityRunning = true;
  const btn = document.querySelector<HTMLButtonElement>('#btn-parity');
  if (btn) btn.disabled = true;
  try {
    if (!cart) {
      renderParityView(out, null);
      return;
    }
    const tpl = await loadTemplate();
    const opts = { parser: new DOMParser(), audit: auditList(), sources: sourcesFor(cart) } as unknown as Parameters<typeof buildXlsx>[2];
    const res = await buildXlsx(tpl, cart, opts);
    const result = await verifyWorkbookParity(res.bytes, cart);
    lastParity = { ok: result.ok, checked: result.checked, mismatches: result.mismatches.length };
    renderParityView(out, result as unknown as Parameters<typeof renderParityView>[1]);
  } catch {
    try {
      renderParityView(out, null);
    } catch {
      /* parity view is optional */
    }
  } finally {
    parityRunning = false;
    if (btn) btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Recalc proof: re-evaluate the workbook's own Excel formulas in the browser
// ---------------------------------------------------------------------------

function syncRecalcInputs(): void {
  if (!cart) return;
  const t = document.querySelector<HTMLInputElement>('#rc-tariff');
  const l = document.querySelector<HTMLInputElement>('#rc-load');
  const k = document.querySelector<HTMLInputElement>('#rc-kw');
  const a = document.querySelector<HTMLSelectElement>('#rc-active');
  const first = cart.assets[0];
  if (t) t.value = String(cart.params.tariffNprKwh);
  if (l) l.value = String(first ? Math.round(first.load) : 0);
  if (k) k.value = String(first ? Math.round(first.kw) : 0);
  if (a) a.value = first && first.active ? '1' : '0';
}

let recalcBusy = false;
async function runRecalc(): Promise<void> {
  const out = document.querySelector<HTMLElement>('#recalc-out');
  const btn = document.querySelector<HTMLButtonElement>('#btn-recalc');
  if (!out || !cart || recalcBusy) return;
  recalcBusy = true;
  if (btn) btn.disabled = true;
  out.innerHTML = '<p class="parity-idle">Evaluating every workbook formula…</p>';
  try {
    const tariff = clamp(Number(document.querySelector<HTMLInputElement>('#rc-tariff')?.value) || 0, 0, 1e6);
    const load = clamp(Number(document.querySelector<HTMLInputElement>('#rc-load')?.value) || 0, 0, 100);
    const kw = clamp(Number(document.querySelector<HTMLInputElement>('#rc-kw')?.value) || 0, 0, 500);
    const active: 0 | 1 = document.querySelector<HTMLSelectElement>('#rc-active')?.value === '0' ? 0 : 1;
    const tpl = await loadTemplate();
    const opts = { parser: new DOMParser(), audit: auditList(), sources: sourcesFor(cart) } as unknown as Parameters<typeof buildXlsx>[2];
    const built = await buildXlsx(tpl, cart, opts);
    const overrides = { 'Data!T7': tariff, 'Data!D6': load, 'Data!G6': kw, 'Data!H6': active };
    const ev = await evaluateWorkbook(built.bytes, overrides);
    // The JS twin with the same edits — the independent reference model.
    const params = { ...cart.params, tariffNprKwh: tariff };
    const edited = cart.assets.map((a) => (a.id === 1 ? { ...a, load, kw, active } : { ...a }));
    const jsDerived = deriveAssets(edited, params, 100);
    const jsTotal = jsDerived.reduce((s, a) => s + a.burn, 0);
    const jsFixed = deriveAssets(edited.map((a) => applyFixToAsset(a)), params, 100).reduce((s, a) => s + a.burn, 0);
    const jsSaved = Math.max(0, jsTotal - jsFixed);
    const row1 = jsDerived.find((a) => a.id === 1);
    const jsWorst = worstOffender(jsDerived)?.name ?? 'No active assets';
    const num = (k: string): number => Number(ev.values.get(k));
    const rows: Array<{ ref: string; excel: string; js: string; ok: boolean }> = [
      { ref: 'Data!I6', excel: num('Data!I6').toFixed(1), js: (row1?.risk ?? 0).toFixed(1), ok: Math.abs(num('Data!I6') - (row1?.risk ?? 0)) < 0.11 },
      { ref: 'Data!L6', excel: fmt(num('Data!L6')), js: fmt(row1?.burn ?? 0), ok: Math.abs(num('Data!L6') - (row1?.burn ?? 0)) < 0.51 },
      { ref: 'Data!T17', excel: fmt(num('Data!T17')), js: fmt(jsTotal), ok: Math.abs(num('Data!T17') - jsTotal) < 0.51 },
      { ref: 'Dashboard!B5', excel: fmt(num('Dashboard!B5')), js: fmt(jsTotal), ok: Math.abs(num('Dashboard!B5') - jsTotal) < 0.51 },
      { ref: 'Dashboard!P11', excel: fmt(num('Dashboard!P11')), js: fmt(jsFixed), ok: Math.abs(num('Dashboard!P11') - jsFixed) < 0.51 },
      { ref: 'Dashboard!P12', excel: fmt(num('Dashboard!P12')), js: fmt(jsSaved), ok: Math.abs(num('Dashboard!P12') - jsSaved) < 0.51 },
      { ref: 'Data!T14', excel: String(ev.values.get('Data!T14') ?? '—'), js: jsWorst, ok: String(ev.values.get('Data!T14') ?? '') === jsWorst },
    ];
    const first = cart.assets[0];
    const changed = Boolean(
      first &&
        (Math.abs(tariff - cart.params.tariffNprKwh) > 1e-9 ||
          Math.abs(load - first.load) > 0.01 ||
          Math.abs(kw - first.kw) > 0.01 ||
          active !== first.active),
    );
    const passed = rows.filter((r) => r.ok).length;
    const allOk = ev.ok && passed === rows.length;
    out.innerHTML = `
      <div class="recalc-head ${allOk ? 'ok' : 'bad'}">
        <b>${allOk ? 'Excel formulas = JS twin' : 'MISMATCH — check the cells below'}</b>
        <span>${passed}/${rows.length} cells agree · ${ev.cellsEvaluated} formulas re-evaluated from inputs · ${ev.errors.length} error${ev.errors.length === 1 ? '' : 's'}${changed ? ' · inputs edited' : ' · baseline inputs'}</span>
      </div>
      <table class="recalc-table">
        <thead><tr><th>Cell</th><th>Excel formula result</th><th>JS model</th><th></th></tr></thead>
        <tbody>${rows
          .map((r) => `<tr class="${r.ok ? '' : 'bad'}"><td class="mono">${esc(r.ref)}</td><td class="num">${esc(r.excel)}</td><td class="num">${esc(r.js)}</td><td class="tick">${r.ok ? '✓' : '✗'}</td></tr>`)
          .join('')}</tbody>
      </table>
      ${ev.errors.length ? `<div class="recalc-errs">${ev.errors.slice(0, 3).map((e) => esc(e)).join('<br>')}</div>` : ''}`;
    logAudit('export', 'Recalc proof', `Data!T7=${tariff} · D6=${load} · G6=${kw} · H6=${active} · ${passed}/${rows.length} agree`);
  } catch (err) {
    out.innerHTML = `<div class="parity-bad"><b>Recalc failed</b> · ${esc(err instanceof Error ? err.message : String(err))}</div>`;
  } finally {
    recalcBusy = false;
    if (btn) btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Live Excel bridge (optional): open the workbook in desktop Excel, verify in
// Excel, pull edits back. The whole panel is a lazy module (src/ui/excel-panel.ts)
// so neither its code nor the bridge client sits on the initial bundle path.
// Off unless `npm run excel` is running locally.
// ---------------------------------------------------------------------------

type ExcelPanelHandle = { probe: () => Promise<void> };
let xlPanel: ExcelPanelHandle | null = null;
let xlPanelLoading: Promise<ExcelPanelHandle | null> | null = null;

// 3D stills embedded in the exported workbook (Dashboard sheet, below the charts).
const WORKBOOK_IMAGES_TITLE = "3D TWIN · RENDERED FROM THIS WORKBOOK'S 16×16 GRID — whole plant, worst machine, every machine";

/**
 * Render the 3D models to stills for the Excel workbook: hero view, bottleneck
 * close-up (captioned) and a contact sheet of every machine (captioned).
 * Returns [] without WebGL or when a render fails — the workbook still exports.
 */
async function collectWorkbookImages(): Promise<WorkbookImage[]> {
  if (!twin || !twin.snapshot || !twin.webgl || !cart) return [];
  try {
    const imgs: WorkbookImage[] = [];
    // Rendered at 2× the placed size (Retina density) and high JPEG quality so
    // the pictures stay crisp in Excel at any zoom and when printed.
    const hero = twin.snapshot({ view: 'hero', width: 1920, height: 1080, quality: 0.92 });
    if (hero) imgs.push({ dataUrl: hero.dataUrl, anchor: 'B48', widthPx: 960, heightPx: 540, name: '3D twin — whole plant' });
    const worst = worstOffender(viewCart.assets);
    const bn = twin.snapshot({ view: 'bottleneck', width: 1280, height: 720, quality: 0.92 });
    if (bn) {
      const still = await composeCaptionedStill(
        bn.dataUrl,
        1280,
        720,
        `${worst?.name ?? 'Bottleneck'} — 3D close-up`,
        worst ? `NPR ${fmt(worst.burn)}/hr · risk ${fmt1(worst.risk)}% · load ${Math.round(worst.load)}% · ${Math.round(worst.temp)}°C` : undefined,
      );
      if (still) imgs.push({ dataUrl: still.dataUrl, anchor: 'B77', widthPx: 640, heightPx: 360, name: '3D bottleneck close-up' });
    }
    const items: StripItem[] = [];
    for (const a of viewCart.assets.slice(0, 6)) {
      const s = twin.snapshot({ view: 'asset', assetId: a.id, width: 640, height: 400, quality: 0.92 });
      if (s) items.push({ dataUrl: s.dataUrl, title: a.name, sub: `NPR ${fmt(a.burn)}/hr · risk ${fmt1(a.risk)}%` });
    }
    if (items.length) {
      // 2×2 cards for small floors (≤4 machines), 3 columns for 5–6; card pixels are 2× the placed size.
      const cols = items.length <= 4 ? 2 : 3;
      const strip = await composeMachineStrip(items, cols, 640, 400, 20);
      if (strip) imgs.push({ dataUrl: strip.dataUrl, anchor: 'B97', widthPx: 960, heightPx: Math.round((960 * strip.height) / strip.width), name: '3D machines — every model' });
    }
    return imgs;
  } catch {
    return [];
  }
}

async function buildCurrentWorkbook(withImages = false): Promise<{ bytes: Uint8Array; fileName: string }> {
  const tpl = await loadTemplate();
  const images = withImages ? await collectWorkbookImages() : [];
  const opts = {
    parser: new DOMParser(),
    audit: auditList(),
    sources: sourcesFor(cart),
    images,
    imagesTitle: images.length ? WORKBOOK_IMAGES_TITLE : undefined,
  } as unknown as Parameters<typeof buildXlsx>[2];
  const res = await buildXlsx(tpl, cart, opts);
  return { bytes: res.bytes, fileName: res.fileName };
}

function ensureExcelPanel(): Promise<ExcelPanelHandle | null> {
  if (xlPanel) return Promise.resolve(xlPanel);
  if (xlPanelLoading) return xlPanelLoading;
  xlPanelLoading = (async () => {
    try {
      const mod = await import('./ui/excel-panel');
      const handle = mod.mountExcelPanel({
        getCart: () => cart ?? null,
        getDoc: () => (doc ? { params: doc.params, assets: doc.assets } : null),
        buildWorkbook: () => buildCurrentWorkbook(true),
        applyPulled: (merged) => {
          doc.params = merged.params;
          doc.assets = merged.assets;
          lastFixApplied = null;
          syncParamsInputs();
          syncParamLogged();
          recompile();
        },
        logAudit: (kind, label, detail) => logAudit(kind, label, detail),
        toast: (msg, kind) => toast(msg, kind as Parameters<typeof toast>[1]),
      });
      xlPanel = handle;
      return handle;
    } catch {
      return null;
    } finally {
      xlPanelLoading = null;
    }
  })();
  return xlPanelLoading;
}


function updateParameterFill(el: HTMLInputElement, pct: number): void {
  el.style.setProperty('--fill', `${clamp(pct, 0, 100)}%`);
}

// ---------------------------------------------------------------------------
// Printable shift receipt (#brief-sheet)
// ---------------------------------------------------------------------------

function openBrief(): void {
  const host = document.querySelector<HTMLElement>('#brief-sheet');
  const mount = document.querySelector<HTMLElement>('#brief-mount');
  if (!host || !mount || !cart) return;
  const checks = lastExport && lastExport.revision === revision && lastExport.ok
    ? { ok: lastExport.checks.filter((c) => c.ok).length, total: lastExport.checks.length }
    : null;
  mount.innerHTML = buildBriefHtml(cart, { parity: lastParity, checks });
  host.hidden = false;
  document.body.classList.add('brief-open');
  logAudit('export', 'Shift receipt (print)', cart.title);
}

function closeBrief(): void {
  const host = document.querySelector<HTMLElement>('#brief-sheet');
  if (!host) return;
  host.hidden = true;
  document.body.classList.remove('brief-open');
}

// ---------------------------------------------------------------------------
// 2D drafting grid rendering
// ---------------------------------------------------------------------------

function kindMapFor(grid?: Grid16): Map<number, AssetKind> {
  const map = new Map<number, AssetKind>();
  for (const [id, kind] of Object.entries(doc.kindHints)) map.set(Number(id), kind);
  for (const a of doc.assets) map.set(a.id, a.kind);
  if (grid) {
    for (const v of grid) if (v >= 1 && v <= MAX_ASSETS && !map.has(v)) map.set(v, 'manual');
  }
  return map;
}

function drawEditor(): void {
  paintGrid(edCanvas, doc.grid, kindMapFor(), {
    labels: true,
    selectedId,
    hover: hoverCell,
    rail: cart?.rail,
  });
}

// ---------------------------------------------------------------------------
// Rendering: plan stat, worst offender, totals, list, inspector, shift, workbook
// ---------------------------------------------------------------------------

function renderPlanStat(): void {
  let machines = 0;
  let walls = 0;
  for (const v of doc.grid) {
    if (v === WALL) walls++;
    else if (v >= 1 && v <= MAX_ASSETS) machines++;
  }
  const offline = viewCart.assets.filter((a) => !a.active).length;
  $('#plan-stat').innerHTML = `<b>${viewCart.assets.length}</b> machines · <b>${machines}</b> cells · <b>${walls}</b> walls`;
  $('#plan-meta').textContent = `16×16${doc.source === 'offline-cv' ? ' · CV' : doc.source === 'paint' ? ' · paint' : ' · preset'}${offline ? ` · ${offline} offline` : ''}`;
}

function barRow(label: string, value: number, max: number, color: string, text: string): string {
  const pct = max > 0 ? clamp((value / max) * 100, 0, 100) : 0;
  return `<div class="wbar"><span class="lbl">${esc(label)}</span><span class="track"><span class="fill" style="width:${pct.toFixed(1)}%;background:${color}"></span></span><span class="num">${esc(text)}</span></div>`;
}

function renderWorst(): void {
  const slot = $('#worst-slot');
  const w = worstOffender(viewCart.assets);
  if (!w) {
    slot.innerHTML = `<div class="worst"><div class="w-top">NO ACTIVE MACHINES</div><p class="hint" style="margin-top:6px">Paint a bottleneck or load a preset to inspect live burn and playbooks.</p></div>`;
    return;
  }
  const ptr = triagePointer(viewCart, w.nearestRailT);
  const maxBurn = Math.max(1, ...viewCart.assets.map((a) => a.burn));
  const rc = rgbCss(riskColor(w.risk));
  slot.innerHTML = `
  <div class="worst">
    <div class="w-top"><span class="w-tag">WORST OFFENDER · RANK #${w.rank}</span><span class="w-ptr">step ${ptr.step} · ${ptr.headingDeg}°</span></div>
    <div class="w-main">
      <div style="min-width:0;flex:1">
        <div class="w-name">${esc(w.name)}</div>
        <div class="w-zone">${esc(w.zone)} · ${esc(w.kind)}</div>
      </div>
      <div class="w-burn">
        <div class="val"><small>NPR</small>${fmt(w.burn)}</div>
        <div class="unit">per hour burned</div>
      </div>
    </div>
    <div class="w-bars">
      ${barRow('Risk', w.risk, 100, rc, `${fmt1(w.risk)}%`)}
      ${barRow('Energy', w.energy, maxBurn, '#FFB020', `NPR ${fmt(w.energy)}`)}
      ${barRow('Scrap', w.scrapLoss, maxBurn, '#C97B3F', `NPR ${fmt(w.scrapLoss)}`)}
      ${barRow('Risk cost', w.riskCost, maxBurn, '#FF2D0F', `NPR ${fmt(w.riskCost)}`)}
    </div>
    <div class="w-play">
      <p>${esc(w.playbook)}</p>
      <div class="w-acts">
        <button class="btn small playbook" id="btn-fix-worst" type="button" title="Apply playbook to this line">Apply playbook</button>
        <button class="btn small" id="btn-show-worst" type="button" title="Focus 3D camera on this machine">Show me</button>
      </div>
    </div>
  </div>`;
  $('#btn-show-worst').addEventListener('click', () => showAsset(w.id));
  $('#btn-fix-worst').addEventListener('click', () => {
    const res = applyPlaybook(w.id);
    if (!res) return;
    if (!res.changed) {
      toast(`${res.name} is already inside the safe band.`, 'warn');
      showAsset(w.id);
      return;
    }
    toast(`Playbook applied to ${res.name} · saves NPR ${fmt(res.savedHr)}/hr (NPR ${fmt(res.savedWeek)}/wk)`);
    showAsset(w.id);
  });
}

function animateBurnBadge(targetBurn: number): void {
  const valEl = $('#hud-burn-val');
  const badge = $('#hud-total-burn');
  badge.classList.toggle('cooled', !!lastFixApplied && lastFixApplied.savedHr > 0);
  if (burnAnimRaf) {
    cancelAnimationFrame(burnAnimRaf);
    burnAnimRaf = 0;
  }
  const from = displayedBurnHr;
  if (from == null || from === targetBurn || reduceMotion) {
    displayedBurnHr = targetBurn;
    valEl.textContent = `NPR ${fmt(targetBurn)}/hr`;
    return;
  }
  const t0 = performance.now();
  const dur = 480;
  const tick = (now: number) => {
    const p = clamp((now - t0) / dur, 0, 1);
    const eased = 1 - (1 - p) ** 3;
    const cur = from + (targetBurn - from) * eased;
    displayedBurnHr = cur;
    valEl.textContent = `NPR ${fmt(cur)}/hr`;
    if (p < 1) {
      burnAnimRaf = requestAnimationFrame(tick);
    } else {
      displayedBurnHr = targetBurn;
      burnAnimRaf = 0;
    }
  };
  burnAnimRaf = requestAnimationFrame(tick);
}

function renderHudWorst(): void {
  const slot = $('#hud-worst');
  const w = worstOffender(viewCart.assets);
  if (!w) {
    slot.innerHTML = `<div class="hw-top"><span class="hw-kicker">NO ACTIVE LINES</span></div><p class="hw-cause">Open Inspect &amp; Tools to paint machines or load a preset.</p>`;
    return;
  }
  const aiTop = aiTopVerifiedFix();
  const prev = previewPlaybook(w, viewCart.params, stress);
  const canFix = !!aiTop || (prev.changed && prev.savedHr > 0);
  const fixText = aiTop
    ? `Apply AI fix (−NPR ${fmt(aiTop.verifiedSavedHr)}/hr)`
    : prev.changed && prev.savedHr > 0
      ? `Apply Fix (−NPR ${fmt(prev.savedHr)}/hr)`
      : 'Inside Safe Band';
  slot.innerHTML = `
    <div class="hw-top">
      <span class="hw-kicker">WORST OFFENDER · #${w.rank}</span>
      <span class="hw-risk">${fmt1(w.risk)}% RISK</span>
    </div>
    <div class="hw-main">
      <span class="hw-name">${esc(w.name)}</span>
      <span class="hw-burn">NPR ${fmt(w.burn)}/hr</span>
    </div>
    <p class="hw-cause">${esc(aiTop ? `AI triage · ${aiTop.title}` : w.playbook)}</p>
    <div class="hw-acts">
      <button type="button" class="btn small hud-fix" id="btn-hud-fix" ${canFix ? '' : 'disabled'}>${fixText}</button>
      <button type="button" class="btn small ghost" id="btn-hud-focus">Focus</button>
    </div>
  `;
  $('#btn-hud-fix').addEventListener('click', () => {
    const top = aiTopVerifiedFix();
    if (top) {
      applyVerifiedIntervention(top);
      return;
    }
    const res = applyPlaybook(w.id);
    if (!res) return;
    if (!res.changed) {
      toast(`${res.name} is already inside the safe band.`, 'warn');
      return;
    }
    toast(`Fix applied to ${res.name} · saves NPR ${fmt(res.savedHr)}/hr (NPR ${fmt(res.savedYear)}/yr)`);
  });
  $('#btn-hud-focus').addEventListener('click', () => focusAsset(w.id));
}

function renderTotals(): void {
  const active = viewCart.assets.filter((a) => a.active);
  const burnHr = viewCart.assets.reduce((sum, a) => sum + a.burn, 0);
  const energy = viewCart.assets.reduce((sum, a) => sum + a.energy, 0);
  const avgRisk = active.length ? active.reduce((s, a) => s + a.risk, 0) / active.length : 0;
  const week = burnHr * 48;
  const weekTxt = week >= 100000 ? `${(week / 1000).toFixed(1)}k` : fmt(week);
  animateBurnBadge(burnHr);
  $('#totals').innerHTML = `
    <div class="total hot"><div class="t-lbl">Burn / hr</div><div class="t-val">NPR ${fmt(burnHr)}</div></div>
    <div class="total hot"><div class="t-lbl">Burn / wk</div><div class="t-val" title="NPR ${fmt(week)}">NPR ${weekTxt}</div></div>
    <div class="total cool"><div class="t-lbl">Energy / hr</div><div class="t-val">NPR ${fmt(energy)}</div></div>
  `;
  $('#intel-meta').textContent = active.length
    ? `avg risk ${fmt1(avgRisk)}%${stress !== 100 ? ` · stress ×${(stress / 100).toFixed(2)}` : ''}`
    : 'no active machines';
}

function syncWbRow(): void {
  if (!cart || selectedId == null) return;
  const arr = [...cart.assets].sort((a, b) => a.id - b.id);
  const i = arr.findIndex((a) => a.id === selectedId);
  if (i >= 0) wbSel.row = 6 + i;
}

let wbView: WorkbookView = 'data';

const WB_RANGE: Record<WorkbookView, (n: number, rail: number) => string> = {
  readme: () => 'Read Me · sheet index',
  dashboard: () => 'Dashboard · 3 native charts',
  data: (n) => `Data!A6:Q${5 + Math.max(1, n)}`,
  map: () => 'Map!A1:R18 · heat grid',
  twin: () => 'Twin View · Excel-native cutaway',
  path: (_, rail) => `Path!A2:E${rail + 1} · ${rail} pts`,
};

function syncWbPills(): void {
  $$('.sheet-pill').forEach((p) => {
    const on = p.dataset.wbv === wbView;
    p.classList.toggle('active', on);
    p.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

function renderWorkbookPreview(): void {
  if (!cart) return;
  const isData = wbView === 'data';
  renderWorkbookTable(
    {
      grid: $('#wb-grid'),
      refEl: $('#wb-ref'),
      formulaEl: $('#wb-formula'),
      chainEl: $('#wb-chain'),
      rangeEl: $('#wb-range'),
    },
    cart,
    wbSel,
    selectedId,
  );
  $<HTMLElement>('#wb-scroll').hidden = !isData;
  const tracer = document.querySelector<HTMLElement>('.wb-tracer');
  if (tracer) tracer.hidden = !isData;
  $<HTMLElement>('#btn-fcam').hidden = !isData;
  const other = $<HTMLElement>('#wb-other');
  other.hidden = isData;
  const view = wbView;
  if (twinBinding) {
    twinBinding.destroy();
    twinBinding = null;
  }
  if (view !== 'data') {
    other.innerHTML = renderSheetOther(view, cart, lastFixApplied);
    if (view === 'twin') {
      twinBinding = bindTwinView(other, () => cart ?? null, {
        onLog: (label) => logAudit('correct', 'Twin View preview', label),
      });
    }
  }
  $('#wb-range').textContent = WB_RANGE[wbView](cart.assets.length, cart.rail.length);
  syncWbPills();
}

function renderShock(): void {
  if (!cart) return;
  renderShockView($('#shock-chips'), $('#shock-readout'), cart, shockKind);
}

function renderFixCompare(): void {
  if (!viewCart) return;
  renderFixCompareView(
    $('#fix-compare'),
    viewCart,
    selectedId,
    lastFixApplied,
    stress,
    (id) => {
      const res = applyPlaybook(id);
      if (!res) return;
      if (!res.changed) {
        toast(`${res.name} is already inside the safe operating band.`, 'warn');
        return;
      }
      toast(`Playbook applied to ${res.name} · saves NPR ${fmt(res.savedHr)}/hr (NPR ${fmt(res.savedYear)}/yr)`);
    },
    (id) => showAsset(id),
  );
}

function renderList(): void {
  const list = $('#asset-list');
  const assets = [...viewCart.assets].sort((a, b) => {
    if (a.active && b.active) return (a.rank || 99) - (b.rank || 99) || a.id - b.id;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.id - b.id;
  });
  const offline = assets.filter((a) => !a.active).length;
  $('#assets-meta').textContent = `${assets.length} machine${assets.length === 1 ? '' : 's'}${offline ? ` · ${offline} offline` : ''}`;
  if (!assets.length) {
    list.innerHTML = '<div class="asset-empty">No machines yet.<br>Paint in the 16×16 tab or capture a sketch.</div>';
    return;
  }
  list.innerHTML = assets
    .map((a) => {
      const rc = rgbCss(riskColor(a.risk));
      const kc = kindColor(a.kind);
      return `<button type="button" class="asset-row ${a.id === selectedId ? 'selected' : ''} ${a.active ? '' : 'offline'} rank-${a.rank}" data-id="${a.id}" title="Focus ${esc(a.name)}">
        <span class="rank">${a.active ? `#${a.rank}` : '—'}</span>
        <span class="dot" style="background:${kc}"></span>
        <span class="a-main"><span class="a-name">${esc(a.name)}</span><span class="a-zone">${esc(a.zone)}${a.active ? '' : ' · offline'}</span></span>
        <span class="a-right"><span class="a-burn">NPR ${fmt(a.burn)}</span><span class="a-risk"><span class="mini"><i style="width:${clamp(a.risk, 0, 100)}%;background:${rc}"></i></span>${fmt1(a.risk)}%</span></span>
      </button>`;
    })
    .join('');
  $$('.asset-row', list).forEach((btn) => {
    btn.addEventListener('click', () => {
      showAsset(Number(btn.dataset.id));
    });
  });
}

function syncInspector(force = false): void {
  const a = selectedId != null ? doc.assets.find((x) => x.id === selectedId) : undefined;
  const who = $('#insp-who');
  const tag = $('#insp-tag');
  const ids = ['insp-name', 'insp-zone', 'insp-active', 'insp-load', 'insp-temp', 'insp-scrap', 'insp-kw'] as const;
  const inputs = ids.map((id) => $<HTMLInputElement | HTMLSelectElement>(`#${id}`));
  if (!a) {
    who.textContent = 'Select a machine';
    tag.textContent = '—';
    tag.className = 'tag manual';
    $<HTMLInputElement>('#insp-burn').value = '';
    $('#insp-cam').textContent = 'click a machine to fly to it';
    inputs.forEach((inp) => {
      if (inp instanceof HTMLInputElement) inp.value = '';
      inp.disabled = true;
    });
    return;
  }
  inputs.forEach((inp) => {
    inp.disabled = false;
  });
  who.innerHTML = `<span>#${a.id}</span> ${esc(a.name)}`;
  tag.textContent = a.kind;
  tag.className = `tag ${a.kind}`;
  const view = viewCart?.assets.find((x) => x.id === a.id);
  if (view) {
    $<HTMLInputElement>('#insp-burn').value = `NPR ${fmt(view.burn)} · ${fmt1(view.risk)}%`;
    $('#insp-cam').textContent = `rail step ${stepFromT(view.nearestRailT)} · T ${view.nearestRailT.toFixed(1)}`;
  }
  const setVal = (el: HTMLInputElement | HTMLSelectElement, v: string) => {
    if (!force && document.activeElement === el) return;
    el.value = v;
  };
  setVal($('#insp-name'), a.name);
  setVal($('#insp-zone'), a.zone);
  setVal($('#insp-active'), String(a.active));
  setVal($('#insp-load'), String(Math.round(a.load)));
  setVal($('#insp-temp'), String(Math.round(a.temp)));
  setVal($('#insp-scrap'), String(Math.round(a.scrap * 10) / 10));
  setVal($('#insp-kw'), String(Math.round(a.kw)));
}

function renderReadiness(): void {
  const fresh = lastExport && lastExport.revision === revision ? lastExport : null;
  const checks = fresh ? fresh.checks : preflightCartridge(cart);
  renderReadinessView(document, cart, doc.assets.length, checks, fresh);
}

function syncParamsInputs(): void {
  if (!doc) return;
  const set = (id: string, v: number) => {
    const el = $<HTMLInputElement>(`#${id}`);
    if (document.activeElement !== el) el.value = String(v);
  };
  set('p-downtime', doc.params.downtimeNprHr);
  set('p-tariff', doc.params.tariffNprKwh);
  set('p-units', doc.params.unitsPerHr);
  set('p-margin', doc.params.unitMarginNpr);
}

function renderPresetButtons(): void {
  const presets = getPresets();
  const labels: Record<string, string> = {
    'pet-plant': 'PET Line',
    'cold-chain': 'Cold Chain',
    'civic-campus': 'Campus',
    'works': 'Biratnagar Works',
  };
  $('#presets').innerHTML = presets
    .map((p, i) => {
      const meta = { label: labels[p.id] ?? p.title, sub: `${p.assets.length}M` };
      return `<button type="button" class="preset ${doc && doc.presetId === p.id ? 'active' : ''}" data-preset="${esc(p.id)}" title="${esc(p.title)} (key ${i + 1})"><span class="p-name">${esc(meta.label)}</span><span class="p-sub">${esc(meta.sub)}</span></button>`;
    })
    .join('');
  $$('#presets .preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      loadPreset(btn.dataset.preset!);
    });
  });
}

function setViewUi(v: TwinView): void {
  $$('#view-seg button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
}

function renderHeroHeader(): void {
  if (!doc || !cart) return;
  $('#hero-title').textContent = doc.title;
  const src = doc.source === 'offline-cv' ? 'CAPTURED SKETCH' : doc.source === 'paint' ? 'PAINTED FLOOR' : 'SAMPLE PLANT';
  $('#hero-source').textContent = src;
  const n = viewCart.assets.length;
  const rail = cart.rail.length;
  $('#hero-chips').textContent = `${n} machine${n === 1 ? '' : 's'} · ${rail} rail pts · ${fmt1(cart.meta.compileMs)} ms`;
}

// ---------------------------------------------------------------------------
// Recompile + apply
// ---------------------------------------------------------------------------

function recompile(): void {
  revision++;
  const built = buildRail(doc.grid, doc.assets);
  const c = compileCartridge({
    title: doc.title,
    grid: doc.grid,
    assets: doc.assets,
    rail: built.rail,
    params: doc.params,
    source: doc.source,
    warnings: [...doc.warnings, ...built.warnings],
  });
  cart = c;
  if (fcamStep >= 0) stopFormulaCam(false);
  syncWipeUi();
  doc.assets = c.assets.map((a) => ({ ...a }));
  viewCart = { ...cart, assets: deriveAssets(cart.assets, cart.params, stress) };
  if (selectedId == null || !doc.assets.some((a) => a.id === selectedId)) {
    selectedId = worstOffender(viewCart.assets)?.id ?? doc.assets[0]?.id ?? null;
  }
  apply();
}

function apply(): void {
  if (twin) {
    twin.setCartridge(viewCart);
    twin.setLens(lens);
    syncGhostUi();
  }
  drawEditor();
  renderPlanStat();
  renderHeroHeader();
  renderWorst();
  renderHudWorst();
  renderTotals();
  renderDiagnosticBrief(document.querySelector('#diag-brief'), viewCart, stress);
  renderDiagnosticBrief(document.querySelector('#shift-diag-brief'), viewCart, stress);
  renderAlerts(document.querySelector('#alerts-mount'), viewCart, stress);
  renderSensitivity(document.querySelector('#sens-mount'), viewCart, stress);
  renderList();
  syncInspector(false);
  renderReadiness();
  syncWbRow();
  renderWorkbookPreview();
  renderShock();
  renderFixCompare();
  renderCopilotPanel();
  renderAssumptions();
  renderCardNumbersPanel();
  renderPresetButtons();
  frameState = twin ? twin.getCamera() : frameState;
  refreshXray();
  syncAiPanel();
  const warnCount = cart.meta.warnings.length;
  $('#status-text').innerHTML = `<b>${esc(doc.title)}</b> · ${viewCart.assets.length} machines · ${cart.rail.length} rail pts · rebuilt ${fmt1(cart.meta.compileMs)} ms${warnCount ? ` · ${warnCount} warning${warnCount === 1 ? '' : 's'}` : ''}`;
}

/** Written-card numbers: rebuild only when the machine set/values actually changed. */
function renderCardNumbersPanel(): void {
  const mount = document.querySelector<HTMLElement>('#judge-numbers-mount');
  if (!mount || !viewCart) return;
  const sig = viewCart.assets
    .map((a) => `${a.id}|${a.name}|${a.load}|${a.temp}|${a.scrap}|${a.kw}|${a.active ? 1 : 0}`)
    .join(';');
  if (mount.dataset.sig === sig) return;
  mount.dataset.sig = sig;
  renderCardNumbers(mount, viewCart.assets, {
    onApply: (csv, count) => {
      void applyCsvText(csv, `written card · ${count} machine${count === 1 ? '' : 's'}`).then(() => {
        logAudit('import', 'written-card numbers', `${count} machines`);
        setStep('twin');
      });
    },
  });
}

function applyViewOnly(): void {
  viewCart = { ...cart, assets: deriveAssets(cart.assets, cart.params, stress) };
  if (twin) {
    twin.setCartridge(viewCart);
    twin.setLens(lens);
    syncGhostUi();
  }
  renderWorst();
  renderHudWorst();
  renderTotals();
  renderDiagnosticBrief(document.querySelector('#diag-brief'), viewCart, stress);
  renderDiagnosticBrief(document.querySelector('#shift-diag-brief'), viewCart, stress);
  renderAlerts(document.querySelector('#alerts-mount'), viewCart, stress);
  renderSensitivity(document.querySelector('#sens-mount'), viewCart, stress);
  renderList();
  syncInspector(false);
  renderHeroHeader();
  syncWbRow();
  renderWorkbookPreview();
  renderShock();
  renderFixCompare();
  renderCopilotPanel();
  frameState = twin ? twin.getCamera() : frameState;
  refreshXray();
  syncAiPanel();
}

function selectAsset(id: number | null): void {
  selectedId = id;
  drawEditor();
  renderList();
  syncInspector(true);
  syncWbRow();
  renderWorkbookPreview();
  renderFixCompare();
}

/** Fly the 3D camera to a machine (bottleneck shot) without opening the drawer. */
function focusAsset(id: number): void {
  selectAsset(id);
  setStep('twin');
  if (twin) {
    twin.focusAsset(id);
    setViewUi(twin.getView());
    // P3.7: cinematic build reveal of the existing twin, landing on this machine's orbit.
    twin.playBuildReveal({ assetId: id });
  }
  syncShotUi('bottleneck');
  syncPlay(false);
}

function showAsset(id: number): void {
  focusAsset(id);
  if (!drawerOpen) setDrawerOpen(true);
  setRTab('inspect');
}

/** One-click playbook: dial a stressed line back inside the safe operating band. */
function applyPlaybook(id: number): PlaybookResult | null {
  const a = doc.assets.find((x) => x.id === id);
  const before = viewCart.assets.find((x) => x.id === id);
  if (!a || !before) return null;
  const beforeLoad = Math.round(a.load);
  const beforeTemp = Math.round(a.temp);
  let changed = false;
  if (a.active === 0) {
    a.active = 1;
    changed = true;
  }
  if (a.load > 68) {
    a.load = 68;
    changed = true;
  }
  if (a.temp > 64) {
    a.temp = 58 + (a.id % 3) * 2;
    changed = true;
  }
  if (a.scrap > 1.6) {
    a.scrap = 1 + (a.id % 3) * 0.2;
    changed = true;
  }
  if (changed && a.kw > 20) a.kw = Math.max(20, Math.round(a.kw * 0.85));
  if (!changed) {
    return {
      id,
      name: a.name,
      zone: a.zone,
      playbook: a.playbook,
      changed: false,
      beforeLoad,
      afterLoad: beforeLoad,
      beforeTemp,
      afterTemp: beforeTemp,
      beforeBurn: before.burn,
      afterBurn: before.burn,
      beforeRisk: before.risk,
      afterRisk: before.risk,
      savedHr: 0,
      savedWeek: 0,
      savedYear: 0,
    };
  }
  selectedId = id;
  paintActive = null;
  const afterSnapshot = {
    load: Math.round(a.load),
    temp: Math.round(a.temp),
  };
  recompile();
  const after = viewCart.assets.find((x) => x.id === id) ?? before;
  const savedHr = Math.max(0, before.burn - after.burn);
  const res: PlaybookResult = {
    id,
    name: before.name,
    zone: before.zone,
    playbook: before.playbook,
    changed: true,
    beforeLoad,
    afterLoad: afterSnapshot.load,
    beforeTemp,
    afterTemp: afterSnapshot.temp,
    beforeBurn: before.burn,
    afterBurn: after.burn,
    beforeRisk: before.risk,
    afterRisk: after.risk,
    savedHr,
    savedWeek: savedHr * 48,
    savedYear: savedHr * 2496,
  };
  lastFixApplied = res;
  if (judgeActive) {
    judgeDone.fix = true;
    showJudgeNext('export');
  }
  logAudit('playbook', `${res.name} · −NPR ${fmt(res.savedHr)}/hr`, res.playbook);
  renderTotals();
  renderFixCompare();
  renderWorkbookPreview();
  return res;
}

// ---------------------------------------------------------------------------
// Presets, CSV, params
// ---------------------------------------------------------------------------

function loadPreset(id: string, opts: { silent?: boolean; stayOnStage?: boolean } = {}): void {
  if (judgeActive) clearJudgeUi();
  const c = getPreset(id);
  const kindHints: Record<number, AssetKind> = {};
  for (const a of c.assets) kindHints[a.id] = a.kind;
  doc = {
    title: c.title,
    grid: new Uint8Array(c.grid),
    assets: c.assets.map((a) => ({ ...a })),
    params: { ...c.params },
    kindHints,
    source: 'preset',
    warnings: [...c.meta.warnings],
    presetId: c.id,
  };
  selectedId = null;
  paintActive = null;
  shockKind = null;
  lastFixApplied = null;
  resetAiState();
  triageHandle?.reset();
  detectiveHandle?.refresh();
  stress = 100;
  stressInput.value = '100';
  updateParameterFill(stressInput, 50);
  updateStressLabels();
  clearLog();
  syncParamsInputs();
  syncParamLogged();
  recompile();
  if (twin) {
    twin.clearFocus();
    setExploded(false);
    if (twin.getView() !== 'diorama') {
      twin.setView('diorama');
      syncPlay(false);
      setViewUi('diorama');
    }
    syncShotUi('hero');
  }
  if (!opts.stayOnStage) setStep('twin');
  if (!opts.silent) toast(`Loaded ${doc.title}`);
}

async function applyCsvText(text: string, name: string, presetId?: string): Promise<void> {
  if (presetId) loadPreset(presetId, { silent: true, stayOnStage: true });
  let csvText = text;
  let aiMapped = 0;
  // Optional header repair. Only runs when AI is already available — never
  // probes or delays the deterministic log flow, and never blocks a plain load.
  if (aiAvailable && isAiEnabled()) {
    try {
      const probe = parseCsv(csvText);
      if (Object.keys(probe.mapping).length < 5) {
        const { aiMapLogHeaders } = await aiLoaders.log();
        const mapped = await aiMapLogHeaders(csvText);
        const shaped = mapped as unknown as { normalizedCsv?: string; mapping?: Record<string, unknown> };
        if (typeof shaped.normalizedCsv === 'string' && shaped.normalizedCsv.trim()) {
          csvText = shaped.normalizedCsv;
          aiMapped = shaped.mapping ? Object.keys(shaped.mapping).length : Object.keys(parseCsv(csvText).mapping).length;
        }
      }
    } catch {
      /* deterministic parse stays authoritative */
    }
  }
  const parsed = parseCsv(csvText);
  const merged = mergeCsv(parsed, doc.assets);
  doc.assets = merged.assets;
  lastFixApplied = null;
  resetAiState();
  triageHandle?.reset();
  detectiveHandle?.refresh();
  recompile();
  const delim = parsed.delimiter === '\t' ? 'TAB' : parsed.delimiter === ';' ? 'semicolon' : 'comma';
  logLine(`${name} · ${parsed.rows.length} rows · ${delim}${parsed.headerFound ? ' · header found' : ' · positional fallback'}`);
  logLine(
    `matched ${merged.matched}/${parsed.rows.length} rows into ${doc.title}${merged.unmatchedRows ? ` · ${merged.unmatchedRows} unmatched` : ''}`,
    merged.unmatchedRows ? 'warn' : '',
  );
  const allWarnings = [...parsed.warnings, ...merged.warnings];
  for (const w of allWarnings.slice(0, 5)) logLine(w, 'warn');
  if (allWarnings.length > 5) logLine(`+${allWarnings.length - 5} more warning(s)`, 'warn');
  toast(
    merged.matched > 0
      ? `Merged ${merged.matched} of ${parsed.rows.length} rows into ${doc.title}`
      : 'No rows matched this layout — check the CSV headers',
    merged.matched > 0 ? (allWarnings.length ? 'warn' : '') : 'err',
  );
  if (aiMapped > 0) toast(`AI mapped ${aiMapped} headers — deterministic parse followed`);
}

async function loadCsvSample(key: string): Promise<void> {
  const src = csvSampleByKey(key);
  try {
    const res = await fetch(assetUrl(src.csv));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    await applyCsvText(text, src.csv.split('/').pop() ?? src.csv, src.preset || undefined);
  } catch (err) {
    toast(`Could not load ${src.label}: ${err instanceof Error ? err.message : String(err)}`, 'err');
  }
}

// ---------------------------------------------------------------------------
// Judge path chrome: provenance ribbon + one-click export + next-action glow.
// Built with inline styles only so it never depends on (or fights) the
// stylesheet owned elsewhere. No framework, no network, no fake claims.
// ---------------------------------------------------------------------------

function unglowJudgeTargets(): void {
  while (judgeGlowed.length) {
    const el = judgeGlowed.pop();
    if (!el) continue;
    el.style.outline = '';
    el.style.outlineOffset = '';
    el.style.boxShadow = '';
    delete el.dataset.judgeNext;
  }
}

function glowJudgeTarget(sel: string): void {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el || el.dataset.judgeNext === '1') return;
  el.style.outline = '2px solid #FFB020';
  el.style.outlineOffset = '2px';
  el.style.boxShadow = '0 0 0 4px rgba(255,176,32,0.18)';
  el.dataset.judgeNext = '1';
  judgeGlowed.push(el);
}

function clearJudgeUi(): void {
  unglowJudgeTargets();
  document.querySelector('#judge-ribbon')?.remove();
  removeJudgeSteps();
  judgeActive = false;
  judgeNext = 'fix';
  judgeBuiltAt = '';
  judgeDone.capture = false;
  judgeDone.fix = false;
  judgeDone.export = false;
  judgeCollapsed = false;
}

function exitJudgeMode(): void {
  clearJudgeUi();
  toast('Judge mode off');
}

/** 3-step checklist overlay: Capture Live Paper → Verify AI Fix in 3D → Export .xlsx. */
function syncJudgeSteps(): void {
  if (!judgeActive) {
    removeJudgeSteps();
    return;
  }
  const host = document.querySelector<HTMLElement>('.twin-overlay-tl');
  if (!host) return;
  const step: 1 | 2 | 3 = !judgeDone.capture ? 1 : !judgeDone.fix ? 2 : 3;
  const aiFields = aiState.captures.filter((c) => c.applied).length;
  const aiFixes = aiState.interventions.filter((i) => i.verified).length;
  renderJudgeSteps(
    host,
    {
      step,
      done: { ...judgeDone },
      collapsed: judgeCollapsed,
      captureMetric: aiFields ? `${aiFields} AI field${aiFields === 1 ? '' : 's'} applied` : 'twin built · log merged',
      fixMetric: aiFixes ? `${aiFixes} verified fix${aiFixes === 1 ? '' : 'es'} applied` : 'fix applied · twin cooled',
      exportMetric: lastExport?.ok ? '31/31 checks · 5 sheets' : 'workbook exported',
    },
    {
      onExit: () => exitJudgeMode(),
      onToggle: () => {
        judgeCollapsed = !judgeCollapsed;
        syncJudgeSteps();
      },
    },
  );
}

/** Build (or refresh) the compact provenance ribbon in the twin HUD. */
function renderJudgeRibbon(): void {
  if (!judgeActive) return;
  let ribbon = document.querySelector<HTMLElement>('#judge-ribbon');
  if (!ribbon) {
    ribbon = document.createElement('div');
    ribbon.id = 'judge-ribbon';
    ribbon.style.cssText = [
      'margin-top:8px', 'padding:7px 9px',
      'border:1px solid rgba(255,77,0,0.45)', 'border-left:3px solid #FF4D00',
      'border-radius:4px', 'background:rgba(255,77,0,0.08)',
      'display:flex', 'flex-wrap:wrap', 'align-items:center', 'gap:6px 10px',
      'max-width:100%', 'box-sizing:border-box',
    ].join(';');
    $('.twin-overlay-tl').appendChild(ribbon);
  }
  const machines = doc && cart ? viewCart.assets.length : 0;
  const provenance = `JUDGE FLOOR · BUILT LIVE ${judgeBuiltAt || '—'} · ${machines} MACHINE${machines === 1 ? '' : 'S'} · FROM sketch_judge.png · PREPARED CARD`;
  const next = judgeNext === 'fix'
    ? 'NEXT → Apply Fix to the worst line'
    : 'NEXT → Open Workbook / Excel bridge (step 04)';
  ribbon.innerHTML =
    `<span id="judge-provenance" style="flex:1 1 220px;font:500 10px/1.35 'JetBrains Mono',monospace;letter-spacing:0.04em;color:#FFB020;white-space:normal;word-break:break-word">${esc(provenance)}</span>` +
    `<span id="judge-next-hint" style="flex:1 1 180px;font:600 10px/1.35 'JetBrains Mono',monospace;letter-spacing:0.05em;color:#FFD9A0">${esc(next)}</span>` +
    `<button type="button" class="btn primary small" id="btn-judge-export" style="white-space:nowrap" title="Download the current judge-built floor as a formula-driven workbook (31 checks + 3D stills)">Export judge workbook ↓</button>`;
  $('#btn-judge-export').addEventListener('click', () => {
    void runExport({ id: JUDGE_EXPORT_ID, title: JUDGE_EXPORT_TITLE });
  });
  if (judgeNext === 'export') glowJudgeTarget('#btn-judge-export');
  syncJudgeSteps();
}

/** Point the judge at the single next action in the 90-second path. */
function showJudgeNext(kind: 'fix' | 'export'): void {
  judgeNext = kind;
  unglowJudgeTargets();
  renderJudgeRibbon(); // rebuilds the ribbon and glows its export button when needed
  if (kind === 'fix') {
    glowJudgeTarget('#btn-hud-fix');
  } else {
    glowJudgeTarget('#steps li[data-step="export"] button');
    glowJudgeTarget('#btn-export-2');
  }
}

/**
 * Judge mode: one action reads the judge card (3 blue machines + 1 red 2x2
 * box), builds the twin from the capture, then merges the matching messy
 * shift log. Deterministic, offline, same pipeline as a live photo.
 */
let judgeBusy = false;
async function enterJudgeMode(): Promise<void> {
  if (judgeBusy) return;
  judgeBusy = true;
  clearJudgeUi();
  try {
    if (storyOn) closeStory();
    setStep('capture');
    await loadCaptureSource('judge');
    await new Promise((r) => window.setTimeout(r, 700));
    const a = cap.analysis;
    if (!a || !a.grouped.seeds.length) {
      toast('Judge card could not be read — try the PET sample instead.', 'warn');
      return;
    }
    // The judge card always prices on the standard PET assumptions.
    doc.params = { ...DEFAULT_PARAMS };
    syncParamsInputs();
    syncParamLogged();
    $<HTMLButtonElement>('#cap-build').click();
    await new Promise((r) => window.setTimeout(r, 1800));
    await loadCsvSample('judge');
    logAudit('capture', 'Judge mode · card scanned + log merged', 'judge card');
    const now = new Date();
    judgeBuiltAt = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    judgeActive = true;
    judgeDone.capture = true;
    judgeDone.fix = false;
    judgeDone.export = false;
    judgeCollapsed = false;
    showJudgeNext('fix');
    toast('Judge floor built live from the prepared card · shift log merged · next: Apply Fix to the worst line');
  } finally {
    judgeBusy = false;
  }
}

async function routeFile(file: File): Promise<void> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.tsv') || name.endsWith('.txt') || file.type.includes('csv')) {
    await applyCsvText(await file.text(), file.name);
    return;
  }
  if (looksLikeXlsx(file.name) || name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
    await importXlsxFile(file);
    return;
  }
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/.test(name)) {
    setStep('capture');
    await loadCaptureFile(file);
    return;
  }
  toast('Unsupported file — drop a CSV shift log, an .xlsx register, or a sketch photo.', 'warn');
}

// ---------------------------------------------------------------------------
// Paste / .xlsx import (Excel & Sheets register owners)
// ---------------------------------------------------------------------------

async function importPastedTable(): Promise<void> {
  const ta = document.querySelector<HTMLTextAreaElement>('#import-paste');
  if (!ta || !ta.value.trim()) {
    toast('Paste rows from Excel or Sheets first.', 'warn');
    return;
  }
  try {
    const csv = await pastedTableToCsv(ta.value);
    if (!csv || !String(csv).trim()) {
      toast('Nothing to merge — paste rows with a header or machine rows.', 'warn');
      return;
    }
    await applyCsvText(String(csv), 'pasted table');
    logAudit('import', 'pasted table');
    ta.value = '';
  } catch (err) {
    toast(`Could not read pasted table: ${err instanceof Error ? err.message : String(err)}`, 'err');
  }
}

async function importXlsxFile(file: File): Promise<void> {
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const csv = await xlsxToCsv(buf as unknown as Parameters<typeof xlsxToCsv>[0]);
    if (!csv || !String(csv).trim()) {
      toast(`No shift-log rows found in ${file.name}.`, 'warn');
      return;
    }
    await applyCsvText(String(csv), file.name);
    logAudit('import', file.name);
    setStep('shift');
  } catch (err) {
    toast(`Could not import ${file.name}: ${err instanceof Error ? err.message : String(err)}`, 'err');
  }
}

// ---------------------------------------------------------------------------
// Twin + X-Ray
// ---------------------------------------------------------------------------

function syncPlay(playing: boolean): void {
  const btn = $('#btn-play');
  btn.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
  btn.setAttribute('aria-label', playing ? 'Pause the rail tour (Space)' : 'Play the rail tour (Space)');
}

function syncTime(t: number): void {
  timeline.value = String(Math.round(t * 100) / 100);
  updateParameterFill(timeline, t);
  const step = stepFromT(t);
  $('#t-label').innerHTML = `<b>T ${t.toFixed(1)}</b> · step ${step} / 99`;
}

function setFollowUi(on: boolean): void {
  const btn = $('#tog-follow');
  btn.classList.toggle('on', on);
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
}

function onTwinFrame(state: CameraState, t: number): void {
  frameState = state;
  if (twin && twin.isPlaying()) syncTime(t);
  const now = performance.now();
  if (now - lastHud > 100) {
    lastHud = now;
    const deg = ((Math.round((state.yaw * 180) / Math.PI) % 360) + 360) % 360;
    const modeEl = $('#hud-mode');
    const cam = $('#hud-cam');
    const free = state.mode === 'free';
    const diorama = state.mode === 'diorama';
    modeEl.textContent = diorama
      ? 'LIVE DIORAMA'
      : free
        ? 'FREE WALK · WASD'
        : twin && twin.isPlaying()
          ? 'RAIL TOUR · PLAYING'
          : 'RAIL TOUR · PAUSED';
    cam.classList.toggle('mode-free', !diorama);
    if (diorama) {
      const worst = viewCart.assets.reduce<null | (typeof viewCart.assets)[number]>((m, a) => (m === null || a.burn > m.burn ? a : m), null);
      cam.innerHTML = `BURN <b>NPR ${worst ? Math.round(worst.burn).toLocaleString('en-US') : '0'}/HR</b> · CAM <b>${deg}°</b>`;
    } else {
      cam.innerHTML = `x <b>${state.x.toFixed(1)}</b> · y <b>${state.y.toFixed(1)}</b> · yaw <b>${deg}°</b> · T <b>${t.toFixed(1)}</b>`;
    }
  }
  if (now - lastXray > 60) {
    lastXray = now;
    refreshXray();
  }
}

function refreshXray(): void {
  if (!viewCart) return;
  const cam = twin ? twin.getCamera() : frameState;
  let probeCam = { x: cam.x, y: cam.y, yaw: cam.yaw };
  if (cam.mode === 'diorama' && viewCart.rail.length) {
    const ptr = triagePointer(viewCart, twin ? twin.getT() : 0);
    probeCam = { x: ptr.x, y: ptr.y, yaw: (ptr.headingDeg * Math.PI) / 180 };
  }
  const maxBurn = Math.max(1, ...viewCart.assets.map((a) => a.burn));
  const scene: DdaScene = {
    map: gridToMap18(viewCart.grid),
    assets: new Map(viewCart.assets.map((a) => [a.id, { risk: a.risk, burn: a.burn, active: a.active, kind: a.kind }])),
    maxBurn,
  };
  const frame = renderDDA(scene, probeCam, 56, 32, lens);
  ddaLowCtx.putImageData(new ImageData(new Uint8ClampedArray(frame.data), 56, 32), 0, 0);
  const W = 448;
  const H = 256;
  if (ddaCanvas.width !== W) ddaCanvas.width = W;
  if (ddaCanvas.height !== H) ddaCanvas.height = H;
  ddaCtx.fillStyle = '#08080A';
  ddaCtx.fillRect(0, 0, W, H);
  const aspect = 56 / 32;
  let dw = W;
  let dh = W / aspect;
  if (dh > H) {
    dh = H;
    dw = H * aspect;
  }
  ddaCtx.imageSmoothingEnabled = false;
  ddaCtx.drawImage(ddaLow, (W - dw) / 2, (H - dh) / 2, dw, dh);
  const hit = frame.hitTile;
  let label = 'open floor';
  if (hit === WALL) label = 'concrete wall';
  else if (hit >= 1 && hit <= MAX_ASSETS) {
    const a = viewCart.assets.find((x) => x.id === hit);
    label = a ? a.name : `machine #${hit}`;
  }
  $('#xray-probe').innerHTML = `probe <b>${esc(label)}</b> · ${frame.hitDist.toFixed(1)} m · ${viewCart.rail.length} rail pts`;
}

async function initTwin(): Promise<TwinHandle | null> {
  const canvas = $<HTMLCanvasElement>('#twin');
  let handle: TwinHandle | null = null;
  try {
    // Lazy: three.js + the 3D scene modules load on demand so they stay out of the initial bundle.
    const { createTwin } = await import('./twin');
    handle = createTwin(
      canvas,
      {
        onFrame: (state, t) => onTwinFrame(state, t),
        onModeChange: (state, t, playing, following) => {
          frameState = state;
          syncPlay(playing);
          setFollowUi(following && state.mode === 'rail');
          setViewUi(handle?.getView() ?? 'diorama');
          syncTime(t);
          lastHud = 0;
          onTwinFrame(state, t);
          syncShotUi();
          refreshXray();
        },
        onAssetClick: (id) => showAsset(id),
      },
      {
        reduceMotion,
        labelHost: $<HTMLElement>('#stage'),
        obstacles: () => {
          const host = $<HTMLElement>('#stage').getBoundingClientRect();
          const out: Array<{ x: number; y: number; w: number; h: number }> = [];
          for (const sel of ['.twin-overlay-tl', '.twin-overlay-tr', '#hud-worst', '.twin-railbar', '#twin-drawer', '#story-card']) {
            const el = document.querySelector<HTMLElement>(sel);
            if (!el || el.hidden) continue;
            const r = el.getBoundingClientRect();
            if (r.width <= 2 || r.height <= 2) continue;
            if (r.bottom <= host.top || r.top >= host.bottom || r.right <= host.left || r.left >= host.right) continue;
            out.push({ x: r.left - host.left, y: r.top - host.top, w: r.width, h: r.height });
          }
          return out;
        },
      },
    );
  } catch (err) {
    handle = null;
    const fb = $('#twin-fallback');
    fb.hidden = false;
    fb.innerHTML = `<div><strong style="color:#F4F2ED">WebGL could not start.</strong><br>The 2D plan, X-Ray and workbook export still work.<br><span style="font-family:var(--mono);font-size:11px;color:#9A9892">${esc(err instanceof Error ? err.message : String(err))}</span></div>`;
  }
  if (handle && !handle.webgl) {
    const fb = $('#twin-fallback');
    fb.hidden = false;
    fb.innerHTML = `<div><strong style="color:#F4F2ED">WebGL is not available in this browser.</strong><br>The 2D plan, X-Ray and workbook export still work.</div>`;
  }
  if (handle) {
    handle.setLens(lens);
    handle.setThermalLens(lens === 'burn');
    handle.setRailVisible(railVisible);
    handle.setLabelsVisible(labelsVisible);
    handle.setSpeed(1);
    syncPlay(handle.isPlaying());
  }
  return handle;
}

// ---------------------------------------------------------------------------
// 16x16 paint editor interactions
// ---------------------------------------------------------------------------

function editorCell(e: { clientX: number; clientY: number }): { x: number; y: number } | null {
  const rect = edCanvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * GRID);
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * GRID);
  if (x < 0 || x >= GRID || y < 0 || y >= GRID) return null;
  return { x, y };
}

function brushAt(cell: { x: number; y: number }, tool: PaintTool): void {
  const idx = cell.y * GRID + cell.x;
  const before = doc.grid[idx];
  const r = paintCell(doc.grid, cell.x, cell.y, tool, paintActive, strokeAssets);
  paintActive = r.activeId;
  if (r.kind && r.activeId != null) {
    doc.kindHints[r.activeId] = r.kind;
    if (r.created && !strokeAssets.some((a) => a.id === r.activeId)) {
      strokeAssets.push(defaultAssetForSeed({ id: r.activeId, kind: r.kind, cells: [idx], cx: cell.x, cy: cell.y }));
    }
  }
  if (r.grid[idx] !== before) {
    doc.grid[idx] = r.grid[idx];
    strokeChanged = true;
    strokeCellCount++;
    drawEditor();
  }
}

function beginStroke(cell: { x: number; y: number }): void {
  painting = true;
  strokeChanged = false;
  strokeCellCount = 0;
  paintActive = null;
  strokeAssets = doc.assets.slice();
  brushAt(cell, paintTool);
}

function eraseAt(cell: { x: number; y: number }): void {
  const prevTool = paintTool;
  painting = true;
  strokeChanged = false;
  strokeCellCount = 0;
  paintActive = null;
  strokeAssets = doc.assets.slice();
  brushAt(cell, 'floor');
  painting = false;
  commitStroke();
  paintTool = prevTool;
}

function commitStroke(): void {
  if (!strokeChanged) return;
  const hadNew = paintActive != null && !doc.assets.some((a) => a.id === paintActive);
  doc.assets = reconcileAssets(doc.grid, doc.assets, doc.kindHints);
  for (const a of doc.assets) {
    if (!doc.kindHints[a.id]) doc.kindHints[a.id] = a.kind;
  }
  if (doc.source === 'preset') doc.source = 'paint';
  if (hadNew) selectedId = paintActive;
  hoverCell = hoverCell ? { ...hoverCell } : null;
  lastFixApplied = null;
  const nCells = Math.max(1, strokeCellCount);
  if (doc.source === 'offline-cv') {
    capCorrected += nCells;
    logAudit('correct', `Corrected ${nCells} cell${nCells === 1 ? '' : 's'} on captured sketch`, doc.title);
    renderCapReview();
  } else {
    logAudit('correct', `Painted ${nCells} cell${nCells === 1 ? '' : 's'} on plan`, doc.title);
  }
  recompile();
  if (twin) {
    if (twin.getView() === 'walk') twin.setPlaying(true);
    syncPlay(twin.isPlaying());
  }
}

edCanvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const cell = editorCell(e);
  if (!cell) return;
  edCanvas.setPointerCapture(e.pointerId);
  beginStroke(cell);
});

edCanvas.addEventListener('pointermove', (e) => {
  const cell = editorCell(e);
  if (painting) {
    if (cell && (!hoverCell || hoverCell.x !== cell.x || hoverCell.y !== cell.y)) {
      hoverCell = cell;
      brushAt(cell, paintTool);
    }
    return;
  }
  if (!cell) {
    if (hoverCell) {
      hoverCell = null;
      drawEditor();
    }
    return;
  }
  if (!hoverCell || hoverCell.x !== cell.x || hoverCell.y !== cell.y) {
    hoverCell = cell;
    drawEditor();
  }
});

function endStroke(e: PointerEvent): void {
  if (!painting) return;
  painting = false;
  if (edCanvas.hasPointerCapture(e.pointerId)) edCanvas.releasePointerCapture(e.pointerId);
  commitStroke();
}

edCanvas.addEventListener('pointerup', endStroke);
edCanvas.addEventListener('pointercancel', endStroke);
edCanvas.addEventListener('pointerleave', () => {
  if (!painting && hoverCell) {
    hoverCell = null;
    drawEditor();
  }
});
edCanvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const cell = editorCell(e);
  if (cell) eraseAt(cell);
});

function setTool(tool: PaintTool): void {
  paintTool = tool;
  paintActive = null;
  $$('#tools .tool').forEach((btn) => btn.classList.toggle('active', btn.dataset.tool === tool));
}

// ---------------------------------------------------------------------------
// Inspector + params + stress
// ---------------------------------------------------------------------------

const inspInputs = ['insp-name', 'insp-zone', 'insp-active', 'insp-load', 'insp-temp', 'insp-scrap', 'insp-kw'] as const;

function onInspectorEdit(): void {
  if (selectedId == null) return;
  const a = doc.assets.find((x) => x.id === selectedId);
  if (!a) return;
  const num = (id: string): number => $<HTMLInputElement>(`#${id}`).valueAsNumber;
  a.name = sanitizeText($<HTMLInputElement>('#insp-name').value, 24) || `Asset ${a.id}`;
  a.zone = sanitizeText($<HTMLInputElement>('#insp-zone').value, 16) || 'Plant';
  a.active = $<HTMLSelectElement>('#insp-active').value === '0' ? 0 : 1;
  const load = num('insp-load');
  if (Number.isFinite(load)) a.load = clamp(load, 0, 100);
  const temp = num('insp-temp');
  if (Number.isFinite(temp)) a.temp = clamp(temp, -25, 140);
  const scrap = num('insp-scrap');
  if (Number.isFinite(scrap)) a.scrap = clamp(scrap, 0, 100);
  const kw = num('insp-kw');
  if (Number.isFinite(kw)) a.kw = clamp(kw, 0, 500);
  lastFixApplied = null;
  recompile();
}

for (const id of inspInputs) {
  const el = $(`#${id}`);
  el.addEventListener('input', onInspectorEdit);
  el.addEventListener('change', () => {
    if (id !== 'insp-name' && id !== 'insp-zone') syncInspector(true);
  });
}

function updateStressLabels(): void {
  const f = stress / 100;
  $('#stress-val').textContent = `×${f.toFixed(2)}`;
  const delta = (stress - 100) * 0.55;
  $('#stress-note').textContent = stress === 100 ? 'baseline' : `load ×${f.toFixed(2)} · temp ${delta >= 0 ? '+' : ''}${delta.toFixed(1)} °C`;
  updateParameterFill(stressInput, ((stress - 50) / 90) * 100);
}

stressInput.addEventListener('input', () => {
  stress = clamp(Number(stressInput.value) || 100, 50, 140);
  updateStressLabels();
  applyViewOnly();
});

const paramInputs: Array<{ id: string; key: keyof Params; max: number }> = [
  { id: 'p-downtime', key: 'downtimeNprHr', max: 100000 },
  { id: 'p-tariff', key: 'tariffNprKwh', max: 100 },
  { id: 'p-units', key: 'unitsPerHr', max: 100000 },
  { id: 'p-margin', key: 'unitMarginNpr', max: 10000 },
];

const paramLogNames: Record<string, string> = {
  'p-downtime': 'downtime',
  'p-tariff': 'tariff',
  'p-units': 'units',
  'p-margin': 'margin',
};

for (const p of paramInputs) {
  const el = $<HTMLInputElement>(`#${p.id}`);
  el.addEventListener('input', () => {
    const v = el.valueAsNumber;
    if (!Number.isFinite(v)) return;
    doc.params = { ...doc.params, [p.key]: clamp(v, 0, p.max) };
    lastFixApplied = null;
    recompile();
  });
  el.addEventListener('change', () => {
    const cur = doc.params[p.key];
    el.value = String(cur);
    const prev = paramLogged[p.id];
    if (prev !== undefined && prev !== cur) {
      logAudit('param', `${paramLogNames[p.id] ?? p.key} ${prev} → ${cur}`);
      paramLogged[p.id] = cur;
    }
  });
}

// ---------------------------------------------------------------------------
// Twin controls
// ---------------------------------------------------------------------------

function togglePlay(): void {
  if (!twin) return;
  const next = !twin.isPlaying();
  twin.setPlaying(next);
  if (next) setStep('twin');
  syncPlay(next);
}

function cycleLens(): void {
  const order: LensMode[] = ['natural', 'risk', 'burn'];
  setLens(order[(order.indexOf(lens) + 1) % order.length]);
}

function setLens(next: LensMode): void {
  lens = next;
  $$('#lens-seg button').forEach((btn) => btn.classList.toggle('active', btn.dataset.lens === next));
  if (twin) {
    twin.setLens(next);
    twin.setThermalLens(next === 'burn');
  }
  refreshXray();
}

function setExploded(on: boolean): void {
  explodedOn = on;
  if (twin) twin.setExploded(on ? 1 : 0);
  const btn = document.querySelector<HTMLElement>('#tog-explode');
  if (btn) {
    btn.classList.toggle('on', on);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }
}

function syncGhostUi(): void {
  if (!twin) return;
  let on = false;
  try {
    on = twin.getGhost() > 0;
  } catch {
    on = ghostOn;
  }
  ghostOn = on;
  const btn = document.querySelector<HTMLElement>('#tog-ghost');
  if (btn) {
    btn.classList.toggle('on', on);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }
}

function setGhost(on: boolean): void {
  ghostOn = on;
  if (twin) twin.setGhost(on ? 1 : 0);
  const btn = document.querySelector<HTMLElement>('#tog-ghost');
  if (btn) {
    btn.classList.toggle('on', on);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }
}

function toggleGhost(): void {
  setGhost(!ghostOn);
}

function syncShotUi(shot?: CameraShot): void {
  const cur: CameraShot = shot ?? (twin ? twin.getShot() : 'hero');
  $$('.shot-btn[data-shot]').forEach((btn) => {
    const on = btn.dataset.shot === cur;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

function applyShot(shot: CameraShot): void {
  if (!twin) return;
  const wantWalk = shot === 'walk';
  if (wantWalk && twin.getView() !== 'walk') {
    twin.setView('walk');
  } else if (!wantWalk && twin.getView() === 'walk') {
    twin.setView('diorama');
    syncPlay(false);
  }
  twin.setShot(shot);
  setExploded(shot === 'cutaway');
  setViewUi(twin.getView());
  syncShotUi(shot);
}

function cycleShot(): void {
  if (!twin) return;
  const cur = twin.getShot();
  const idx = SHOT_ORDER.indexOf(cur);
  applyShot(SHOT_ORDER[(idx + 1) % SHOT_ORDER.length]);
}

function toggleExplode(): void {
  if (!twin) return;
  const next = !explodedOn;
  setExploded(next);
  if (next) {
    if (twin.getView() === 'walk') {
      twin.setView('diorama');
      syncPlay(false);
    }
    twin.setShot('cutaway');
    setViewUi(twin.getView());
  } else if (twin.getShot() === 'cutaway') {
    twin.setShot('hero');
  }
  syncShotUi();
}

function toggleRail(): void {
  railVisible = !railVisible;
  const btn = $('#tog-rail');
  btn.classList.toggle('on', railVisible);
  btn.classList.toggle('active', railVisible);
  btn.setAttribute('aria-pressed', String(railVisible));
  if (twin) twin.setRailVisible(railVisible);
}

function toggleLabels(): void {
  labelsVisible = !labelsVisible;
  const btn = $('#tog-labels');
  btn.classList.toggle('on', labelsVisible);
  btn.classList.toggle('active', labelsVisible);
  btn.setAttribute('aria-pressed', String(labelsVisible));
  if (twin) twin.setLabelsVisible(labelsVisible);
}

function toggleFollow(): void {
  if (!twin) return;
  const cam = twin.getCamera();
  const on = cam.mode === 'rail' && twin.isFollowing();
  if (on) {
    twin.setFollowRail(false);
    syncPlay(false);
  } else {
    twin.setFollowRail(true);
    twin.setPlaying(true);
    setStep('twin');
  }
}

$('#btn-play').addEventListener('click', togglePlay);
$('#timeline').addEventListener('input', () => {
  if (!twin) return;
  const t = clamp(Number(timeline.value) || 0, 0, 100);
  if (twin.isPlaying()) twin.setPlaying(false);
  twin.setT(t);
  syncPlay(false);
  syncTime(t);
  refreshXray();
});
$('#speed').addEventListener('change', () => {
  const v = Number(($('#speed') as HTMLSelectElement).value);
  if (twin && Number.isFinite(v)) twin.setSpeed(v);
});
$$('#lens-seg button').forEach((btn) => btn.addEventListener('click', () => setLens(btn.dataset.lens as LensMode)));
$('#tog-rail').addEventListener('click', toggleRail);
$('#tog-labels').addEventListener('click', toggleLabels);
$('#tog-follow').addEventListener('click', toggleFollow);
$('#btn-drawer').addEventListener('click', () => setDrawerOpen(!drawerOpen));
document.querySelector('#btn-drawer-close')?.addEventListener('click', () => setDrawerOpen(false));
document.querySelector('#btn-stage')?.addEventListener('click', () => setStageMode(!stageMode));

$$('.shot-btn[data-shot]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const shot = btn.dataset.shot as CameraShot | undefined;
    if (shot) applyShot(shot);
  });
});
document.querySelector('#tog-explode')?.addEventListener('click', toggleExplode);
document.querySelector('#tog-ghost')?.addEventListener('click', toggleGhost);

$('#btn-clear').addEventListener('click', () => {
  const btn = $('#btn-clear') as HTMLButtonElement;
  const now = Date.now();
  // Two-step arm: a single stray click never wipes a demo floor.
  if (now - clearArmAt > 3500) {
    clearArmAt = now;
    btn.dataset.armed = '1';
    btn.textContent = 'Click again to clear';
    toast('Click Clear again within 3 s to wipe the floor — Ctrl+Z brings it back.', 'warn');
    return;
  }
  clearArmAt = 0;
  btn.dataset.armed = '';
  btn.textContent = 'Clear';
  clearUndo = {
    grid: new Uint8Array(doc.grid) as Grid16,
    assets: doc.assets.map((a) => ({ ...a })),
    kindHints: { ...doc.kindHints },
    title: doc.title,
  };
  doc.grid = new Uint8Array(GRID * GRID);
  doc.assets = [];
  doc.kindHints = {};
  selectedId = null;
  paintActive = null;
  lastFixApplied = null;
  resetAiState();
  triageHandle?.reset();
  detectiveHandle?.refresh();
  logAudit('reset', 'Floor cleared to baseline', doc.title);
  recompile();
  toast('Floor cleared — Ctrl+Z to undo, or paint a bottleneck / load a preset.');
});

// ---------------------------------------------------------------------------
// Static controls: tools, CSV, export, navigation, help
// ---------------------------------------------------------------------------

$$('#tools .tool').forEach((btn) => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool as PaintTool));
});

timeline.addEventListener('pointerdown', () => updateParameterFill(timeline, Number(timeline.value)));
updateParameterFill(stressInput, 50);
updateParameterFill(timeline, 0);

const csvDrop = $('#csv-drop');
const csvFile = $<HTMLInputElement>('#csv-file');
csvDrop.addEventListener('click', () => csvFile.click());
csvDrop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    csvFile.click();
  }
});
csvFile.addEventListener('change', () => {
  const f = csvFile.files?.[0];
  if (f) void routeFile(f);
  csvFile.value = '';
});
csvDrop.addEventListener('dragover', (e) => {
  e.preventDefault();
  csvDrop.classList.add('drag');
});
csvDrop.addEventListener('dragleave', () => csvDrop.classList.remove('drag'));
csvDrop.addEventListener('drop', (e) => {
  e.preventDefault();
  e.stopPropagation();
  csvDrop.classList.remove('drag');
  const f = e.dataTransfer?.files?.[0];
  if (f) void routeFile(f);
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) void routeFile(f);
});

$('#csv-chips').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.chip[data-csv]');
  if (btn?.dataset.csv) void loadCsvSample(btn.dataset.csv);
});

$('#btn-capture').addEventListener('click', () => void openCapture());
$('#cap-back').addEventListener('click', () => setStep('twin'));

// P3.7 "Replay build": replay the cinematic build reveal on the current machine (or the worst one).
$('#btn-replay-build').addEventListener('click', () => {
  const id = selectedId ?? worstOffender(viewCart.assets)?.id ?? null;
  if (id != null) focusAsset(id);
});

/** Toggle 01 Capture between the Shift Loss Detective (default) and the floor-sketch scanner. */
function setCapTab(tab: 'detective' | 'sketch'): void {
  $$('.cap-tab').forEach((btn) => {
    const on = btn.dataset.capTab === tab;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', String(on));
  });
  $$('.cap-panel').forEach((panel) => {
    panel.hidden = panel.dataset.capPanel !== tab;
  });
  if (tab === 'sketch' && cap.raster) startCapScan();
}
$$('.cap-tab').forEach((btn) => {
  btn.addEventListener('click', () => setCapTab((btn.dataset.capTab as 'detective' | 'sketch') ?? 'detective'));
});
$('#btn-help').addEventListener('click', () => openHelp());

$('#btn-parity').addEventListener('click', () => void runParity());
$('#btn-audit-clear').addEventListener('click', () => {
  try {
    auditClear();
  } catch {
    /* audit is best-effort */
  }
  renderAudit();
});
$('#btn-import-paste').addEventListener('click', () => void importPastedTable());
const importXlsxInput = $<HTMLInputElement>('#import-xlsx');
$('#btn-import-xlsx').addEventListener('click', () => importXlsxInput.click());
importXlsxInput.addEventListener('change', () => {
  const f = importXlsxInput.files?.[0];
  if (f) void importXlsxFile(f);
  importXlsxInput.value = '';
});

$$('[data-close]', helpDialog).forEach((btn) => btn.addEventListener('click', () => helpDialog.close()));
helpDialog.addEventListener('click', (e) => {
  if (e.target === helpDialog) helpDialog.close();
});

function openHelp(): void {
  if (!helpDialog.open) helpDialog.showModal();
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

async function runExport(identity?: { id: string; title: string }): Promise<void> {
  if (exporting) return;
  exporting = true;
  const btn = $<HTMLButtonElement>('#btn-export');
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = 'Rendering 3D + packing workbook…';
  try {
    // Identity-only override: rename the workbook / Read Me label for the
    // judge floor. The math, assets, grid, rail, params and checks are untouched.
    const exportCart = identity ? { ...cart, id: identity.id, title: identity.title } : cart;
    const tpl = await loadTemplate();
    const images = await collectWorkbookImages();
    const opts = {
      parser: new DOMParser(),
      audit: auditList(),
      sources: sourcesFor(cart),
      images,
      imagesTitle: images.length ? WORKBOOK_IMAGES_TITLE : undefined,
    } as unknown as Parameters<typeof buildXlsx>[2];
    const res = await buildXlsx(tpl, exportCart, opts);
    downloadWorkbook(res.bytes, res.fileName);
    lastExport = { revision, ok: true, checks: res.checks, fileName: res.fileName, bytes: res.bytes.length };
    logAudit('export', res.fileName, images.length ? `${images.length} 3D stills embedded` : undefined);
    setStep('export');
    if (judgeActive) {
      judgeDone.export = true;
      syncJudgeSteps();
    }
    toast(`Workbook exported · ${res.fileName} · ${(res.bytes.length / 1024).toFixed(1)} KB${images.length ? ` · ${images.length} 3D views` : ''}`);
  } catch (err) {
    if (err instanceof ExportValidationError) {
      lastExport = { revision, ok: false, checks: err.checks, error: err.message };
    } else {
      lastExport = {
        revision,
        ok: false,
        checks: preflightCartridge(cart),
        error: err instanceof Error ? err.message : String(err),
      };
    }
    setStep('export');
    toast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, 'err');
  } finally {
    exporting = false;
    btn.disabled = false;
    btn.innerHTML = label;
    renderReadiness();
  }
}

$('#btn-export').addEventListener('click', () => void runExport());
$('#btn-export-2').addEventListener('click', () => void runExport());
$('#btn-export-3').addEventListener('click', () => void runExport());

$$('#shock-chips .shock').forEach((btn) => {
  btn.addEventListener('click', () => {
    const k = btn.dataset.shock as ShockKind;
    shockKind = shockKind === k ? null : k;
    renderShock();
  });
});

$('#wb-grid').addEventListener('click', (ev) => {
  const td = (ev.target as HTMLElement).closest('td[data-col]') as HTMLElement | null;
  if (!td || !cart) return;
  if (fcamStep >= 0) stopFormulaCam(false);
  const col = td.dataset.col!;
  const row = Number(td.dataset.row);
  const id = Number(td.dataset.id);
  wbSel = { row, col };
  if (col === 'B' || selectedId !== id) selectAsset(id);
  else renderWorkbookPreview();
});

$$('.sheet-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const v = btn.dataset.wbv as WorkbookView | undefined;
    if (!v || v === wbView) return;
    if (fcamStep >= 0) stopFormulaCam(false);
    wbView = v;
    renderWorkbookPreview();
  });
});

$$('#rtabs .rtab').forEach((btn) => {
  btn.addEventListener('click', () => setRTab(btn.dataset.rtab as RightTab));
});

$$('#view-seg button').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!twin) return;
    const v = btn.dataset.view as TwinView;
    twin.setView(v);
    setViewUi(v);
    if (v === 'diorama') syncPlay(false);
    syncShotUi();
  });
});

$$('#steps li').forEach((li) => {
  li.addEventListener('click', () => {
    const target = li.dataset.step as Step;
    if (target === 'capture') void openCapture();
    else setStep(target);
  });
});

// ---------------------------------------------------------------------------
// Capture Theatre (Stage 01)
// ---------------------------------------------------------------------------

interface CapState {
  img: HTMLImageElement | null;
  raster: Raster | null;
  corners: Point[] | null;
  analysis: CaptureAnalysis | null;
  warn: string[];
  dragging: number;
  sourceKey: string;
  view: { ox: number; oy: number; dw: number; dh: number };
}
const cap: CapState = {
  img: null,
  raster: null,
  corners: null,
  analysis: null,
  warn: [],
  dragging: -1,
  sourceKey: 'pet',
  view: { ox: 0, oy: 0, dw: 900, dh: 680 },
};
let capRaf = 0;
let capBusy = false;

function capToCanvas(p: Point): { x: number; y: number } {
  return { x: cap.view.ox + p.x * cap.view.dw, y: cap.view.oy + p.y * cap.view.dh };
}

function capPoint(e: { clientX: number; clientY: number }): { x: number; y: number } {
  const rect = capCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * capCanvas.width,
    y: ((e.clientY - rect.top) / rect.height) * capCanvas.height,
  };
}

function hideCapScan(): void {
  if (capScanRaf) {
    cancelAnimationFrame(capScanRaf);
    capScanRaf = 0;
  }
  if (capScanHideTimer) {
    window.clearTimeout(capScanHideTimer);
    capScanHideTimer = 0;
  }
  const overlay = document.querySelector<HTMLElement>('#cap-scan');
  if (overlay) {
    overlay.classList.remove('scanning');
    overlay.hidden = true;
  }
}

/** Cosmetic 900ms vision-scan sweep over the scanner bay (analysis itself is immediate). */
function startCapScan(): void {
  const overlay = document.querySelector<HTMLElement>('#cap-scan');
  if (!overlay) return;
  if (capScanRaf) {
    cancelAnimationFrame(capScanRaf);
    capScanRaf = 0;
  }
  if (capScanHideTimer) {
    window.clearTimeout(capScanHideTimer);
    capScanHideTimer = 0;
  }
  overlay.hidden = false;
  overlay.classList.add('scanning');
  capScanStart = performance.now();
  const line = document.querySelector<HTMLElement>('#cap-scan-line');
  const status = document.querySelector<HTMLElement>('#cap-scan-status');
  const lock = document.querySelector<HTMLElement>('#cap-lock');
  const SCAN_MS = 900;
  const apply = (elapsed: number): void => {
    const st = scanPhaseAt(elapsed);
    const h = overlay.clientHeight || overlay.parentElement?.clientHeight || capCanvas.clientHeight || 1;
    if (line) line.style.transform = `translateY(${(clamp(st.scanY, 0, 1) * h).toFixed(1)}px)`;
    if (status) status.textContent = st.phase.label;
    if (lock) {
      const locked = st.phase.key === 'locked';
      lock.hidden = !locked;
      lock.classList.toggle('on', locked);
    }
  };
  const tick = (now: number): void => {
    const elapsed = now - capScanStart;
    apply(elapsed);
    if (elapsed < SCAN_MS) {
      capScanRaf = requestAnimationFrame(tick);
      return;
    }
    capScanRaf = 0;
    capScanHideTimer = window.setTimeout(() => {
      capScanHideTimer = 0;
      overlay.classList.remove('scanning');
      overlay.hidden = true;
    }, 0);
  };
  capScanRaf = requestAnimationFrame(tick);
}

function stopLiveCamera(clearIfLive = false): void {
  if (camTimer) {
    window.clearTimeout(camTimer);
    camTimer = 0;
  }
  if (camRaf) {
    cancelAnimationFrame(camRaf);
    camRaf = 0;
  }
  if (camStream) {
    try {
      camStream.stop();
    } catch {
      /* already stopped */
    }
    camStream = null;
  }
  if (camVideo) {
    try {
      camVideo.pause();
    } catch {
      /* ignore */
    }
    camVideo.srcObject = null;
    camVideo.remove();
    camVideo = null;
  }
  const wasLive = camActive;
  camActive = false;
  if (clearIfLive && wasLive && !cap.img) {
    cap.raster = null;
    cap.analysis = null;
    cap.corners = null;
  }
}

function renderCaptureView(): void {
  const W = capCanvas.width;
  const H = capCanvas.height;
  capCtx.fillStyle = '#08080A';
  capCtx.fillRect(0, 0, W, H);
  const live = camActive && !!camVideo && camVideo.readyState >= 2 && camVideo.videoWidth > 0;
  const src: HTMLImageElement | HTMLVideoElement | null = live ? camVideo : cap.img;
  if (!src) {
    capCtx.fillStyle = '#9A9892';
    capCtx.font = '600 14px "JetBrains Mono", monospace';
    capCtx.textAlign = 'center';
    capCtx.fillText(camActive ? 'LIVE CAMERA · ACQUIRING FRAME…' : 'SELECT OR UPLOAD A FLOOR SKETCH BELOW', W / 2, H / 2);
    if (capBusy) drawCapBusy(W, H);
    return;
  }
  const iw = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
  const ih = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
  const scale = Math.min(W / Math.max(1, iw), H / Math.max(1, ih));
  const dw = iw * scale;
  const dh = ih * scale;
  const ox = (W - dw) / 2;
  const oy = (H - dh) / 2;
  cap.view = { ox, oy, dw, dh };
  capCtx.drawImage(src, ox, oy, dw, dh);

  const pts = (cap.corners ?? []).map(capToCanvas);
  if (pts.length === 4) {
    // Dim outside the quad
    capCtx.save();
    capCtx.beginPath();
    capCtx.rect(0, 0, W, H);
    capCtx.moveTo(pts[0].x, pts[0].y);
    for (let i = 3; i >= 1; i--) capCtx.lineTo(pts[i].x, pts[i].y);
    capCtx.closePath();
    capCtx.fillStyle = 'rgba(8, 8, 10, 0.58)';
    capCtx.fill('evenodd');
    capCtx.restore();

    // Precision quad outline: warm enamel edge + signal orange inner line
    capCtx.save();
    capCtx.beginPath();
    capCtx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < 4; i++) capCtx.lineTo(pts[i].x, pts[i].y);
    capCtx.closePath();
    capCtx.strokeStyle = '#F4F2ED';
    capCtx.lineWidth = 3;
    capCtx.stroke();
    capCtx.strokeStyle = '#FF4D00';
    capCtx.lineWidth = 1.6;
    capCtx.stroke();
    capCtx.restore();

    // Precision corner reticles
    pts.forEach((p, i) => {
      const active = i === cap.dragging;
      capCtx.beginPath();
      capCtx.arc(p.x, p.y, active ? 16 : 13, 0, Math.PI * 2);
      capCtx.fillStyle = active ? '#FF4D00' : '#16161A';
      capCtx.fill();
      capCtx.lineWidth = 2.4;
      capCtx.strokeStyle = active ? '#FFB020' : '#F4F2ED';
      capCtx.stroke();

      capCtx.beginPath();
      capCtx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      capCtx.fillStyle = active ? '#08080A' : '#FF4D00';
      capCtx.fill();
    });

    // Corner legend
    capCtx.save();
    capCtx.font = '600 11px "JetBrains Mono", monospace';
    capCtx.fillStyle = '#F4F2ED';
    capCtx.textAlign = 'left';
    capCtx.fillText('FRAME QUAD · DRAG 4 CORNERS', 16, 26);
    capCtx.restore();
  }
  if (capBusy) drawCapBusy(W, H);
}

function drawCapBusy(W: number, H: number): void {
  capCtx.fillStyle = 'rgba(8, 8, 10, 0.8)';
  capCtx.fillRect(0, 0, W, H);
  capCtx.fillStyle = '#F4F2ED';
  capCtx.font = '600 14px "JetBrains Mono", monospace';
  capCtx.textAlign = 'center';
  capCtx.fillText('READING PIXELS…', W / 2, H / 2);
}

function capKindMap(a: CaptureAnalysis): Map<number, AssetKind> {
  const m = new Map<number, AssetKind>();
  for (const s of a.grouped.seeds) m.set(s.id, s.kind);
  return m;
}

function reviewConfPct(c: number): number {
  const v = Number.isFinite(c) ? c : 0;
  return Math.max(0, Math.min(100, Math.round(v <= 1 ? v * 100 : v)));
}

/** Per-cell confidence review chips + honesty strip for the current capture session. */
function renderCapReview(): void {
  const box = document.querySelector<HTMLElement>('#cap-review');
  const honesty = document.querySelector<HTMLElement>('#cap-honesty-text');
  const corrected = document.querySelector<HTMLElement>('#cap-corrected');
  if (!box) return;
  if (corrected) corrected.textContent = `${capCorrected} corrected`;
  const a = cap.analysis;
  if (!a) {
    capReviews = [];
    box.innerHTML = '<div class="cap-rev-head"><span class="cap-rev-summary">Per-cell confidence review</span><span class="cap-rev-count">awaiting read</span></div>';
    if (honesty) honesty.textContent = 'Pencil and shadow cells are flagged after a read — fix any misread cell in Paint 16×16.';
    return;
  }
  const low = capReviews.filter((r) => r.low);
  let lowCount = low.length;
  try {
    lowCount = lowConfidenceCount(capReviews);
  } catch {
    lowCount = low.length;
  }
  if (!capReviews.length) {
    box.innerHTML = '<div class="cap-rev-head"><span class="cap-rev-summary">Per-cell confidence review unavailable for this image</span></div>';
    if (honesty) honesty.textContent = `0 low-confidence cells · ${capCorrected} corrected by you · pencil/shadow cells flagged — fix in Paint 16×16`;
    return;
  }
  const shown = low.slice(0, 8);
  const chips = shown
    .map((r) => {
      const pct = reviewConfPct(r.confidence);
      const rn = r.row + 1;
      const cn = r.col + 1;
      return `<span class="cap-rev low" title="Row ${rn}, column ${cn} · ${esc(String(r.kind))} · ${pct}% confidence">R${rn}·C${cn} ${esc(String(r.kind))} ${pct}%</span>`;
    })
    .join('');
  const more = lowCount > shown.length ? `<span class="cap-rev more">+${lowCount - shown.length} more</span>` : '';
  box.innerHTML = `<div class="cap-rev-head"><span class="cap-rev-summary">${lowCount ? `${lowCount} low-confidence cell${lowCount === 1 ? '' : 's'}` : 'All cells read with high confidence'}</span><span class="cap-rev-count">${capReviews.length} sampled</span></div>${
    lowCount ? `<div class="cap-rev-chips">${chips}${more}</div>` : ''
  }`;
  if (honesty) {
    honesty.textContent = `${lowCount} low-confidence cell${lowCount === 1 ? '' : 's'} · ${capCorrected} corrected by you · pencil/shadow cells flagged — fix in Paint 16×16`;
  }
}

function renderCapSide(): void {
  const a = cap.analysis;
  if (!a) {
    paintGrid(capPreview, new Uint8Array(GRID * GRID), new Map(), { labels: false });
    $('#cap-red').textContent = '0';
    $('#cap-cool').textContent = '0';
    $('#cap-wall').textContent = '0';
    $('#cap-floor').textContent = '0';
    $('#cap-seeds').textContent = '0';
    $('#cap-conf').textContent = '—';
    $('#cap-conf-fill').style.width = '0%';
    $('#cap-conf-fill').style.background = 'var(--signal, #FF4D00)';
    $('#cap-warn').innerHTML = '';
    renderCapReview();
    return;
  }
  let reviews: CellReview[] = [];
  {
    const now = performance.now();
    if (!camActive || now - capReviewAt > 900) {
      try {
        reviews = reviewCells(a.rectified, a.grid);
        capReviewAt = now;
      } catch {
        reviews = [];
      }
    } else {
      reviews = capReviews;
    }
  }
  capReviews = Array.isArray(reviews) ? reviews : [];
  const lowCells = capReviews.filter((r) => r.low).map((r) => r.index);
  paintGrid(capPreview, a.grid, capKindMap(a), { labels: false, lowCells });
  $('#cap-red').textContent = String(a.cls.counts.red);
  $('#cap-cool').textContent = String(a.cls.counts.cool);
  $('#cap-wall').textContent = String(a.cls.counts.wall);
  $('#cap-floor').textContent = String(a.cls.counts.floor);
  $('#cap-seeds').textContent = String(a.grouped.seeds.length);
  const conf = Math.round(a.cls.confidence * 100);
  $('#cap-conf').textContent = `${conf}% · ${a.ms.toFixed(0)} ms`;
  const fill = $('#cap-conf-fill');
  fill.style.width = `${clamp(conf, 0, 100)}%`;
  fill.style.background = conf >= 100 ? 'var(--ok, #3DDC97)' : 'var(--signal, #FF4D00)';
  const warnings = [...a.warnings, ...cap.warn];
  $('#cap-warn').innerHTML = warnings.map((w) => `<span>${esc(w)}</span>`).join('');
  renderCapReview();
}

function runCapAnalysis(): void {
  if (!cap.raster || !cap.corners) return;
  try {
    cap.analysis = analyzeCapture(cap.raster, cap.corners);
    cap.warn = [];
  } catch (err) {
    cap.warn = [
      `Could not read that quad — keep corners in order (top-left, top-right, bottom-right, bottom-left). (${err instanceof Error ? err.message : String(err)})`,
    ];
  }
  renderCaptureView();
  renderCapSide();
  maybeProposeAiGrid();
}

function scheduleCapAnalyze(): void {
  renderCaptureView();
  if (capRaf) return;
  capRaf = requestAnimationFrame(() => {
    capRaf = 0;
    runCapAnalysis();
  });
}

function setCapChipsActive(key: string): void {
  $$('#stage-capture .chip[data-src]').forEach((chip) => chip.classList.toggle('active', chip.dataset.src === key));
}

function resetCapForNewImage(img: HTMLImageElement, raster: Raster, title: string, key: string): void {
  if (key !== 'judge' && judgeActive) clearJudgeUi();
  stopLiveCamera();
  cap.img = img;
  cap.raster = raster;
  cap.corners = null;
  cap.analysis = null;
  cap.warn = [];
  cap.dragging = -1;
  cap.sourceKey = key;
  capReviews = [];
  capCorrected = 0;
  capTitle.value = title;
  setCapChipsActive(key);
  clearAiSketchProposal();
  runCapAnalysisAuto();
  startCapScan();
}

function runCapAnalysisAuto(): void {
  if (!cap.raster) return;
  try {
    const a = analyzeCapture(cap.raster);
    cap.analysis = a;
    cap.corners = a.corners.map((p) => ({ ...p }));
    cap.warn = [];
    const seeds = a.grouped.seeds.length;
    logAudit('capture', `${seeds} machines · ${seeds} seeds`, capTitle.value.trim() || cap.sourceKey || 'sketch');
  } catch (err) {
    cap.analysis = null;
    cap.corners = null;
    cap.warn = [`Could not read this image automatically — try a sharper photo. (${err instanceof Error ? err.message : String(err)})`];
  }
  renderCaptureView();
  renderCapSide();
  maybeProposeAiGrid();
}

async function loadCaptureSource(key: string): Promise<void> {
  const src = sourceByKey(key);
  stopLiveCamera();
  setCapChipsActive(key);
  cap.sourceKey = key;
  capTitle.value = src.title;
  capLoading.hidden = false;
  capBusy = true;
  renderCaptureView();
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  try {
    const img = await loadImage(assetUrl(src.photo));
    const raster = imageToRaster(img, 1400);
    capBusy = false;
    capLoading.hidden = true;
    resetCapForNewImage(img, raster, src.title, key);
  } catch (err) {
    capBusy = false;
    capLoading.hidden = true;
    cap.warn = [err instanceof Error ? err.message : String(err)];
    renderCaptureView();
    renderCapSide();
    toast(`Could not load ${src.label}: ${cap.warn[0]}`, 'err');
  }
}

async function loadCaptureFile(file: File): Promise<void> {
  stopLiveCamera();
  capBusy = true;
  capLoading.hidden = false;
  renderCaptureView();
  const title = sanitizeText(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), 60) || 'Sketch capture';
  try {
    let img: HTMLImageElement | null = null;
    let raster: Raster | null = null;
    // Primary path: loadPhotoRaster() decodes + rasterises the photo offline.
    try {
      const photo = await loadPhotoRaster(file);
      if (photo && photo.raster && photo.raster.width > 0) raster = photo.raster;
    } catch {
      /* fall back to the legacy decode path below */
    }
    // The capture bay and paper-wipe still need the decoded image element.
    const url = URL.createObjectURL(file);
    try {
      img = await loadImage(url);
      if (!raster) raster = imageToRaster(img, 1400);
    } finally {
      URL.revokeObjectURL(url);
    }
    capBusy = false;
    capLoading.hidden = true;
    resetCapForNewImage(img, raster, title, '');
  } catch (err) {
    capBusy = false;
    capLoading.hidden = true;
    toast(`Could not open that photo: ${err instanceof Error ? err.message : String(err)}`, 'err');
  }
}

function fallbackToActiveSample(): void {
  const key = cap.sourceKey || 'pet';
  setCapChipsActive(key);
  if (cap.raster && cap.img) {
    renderCaptureView();
    renderCapSide();
    return;
  }
  void loadCaptureSource(key);
}

function sampleCameraFrame(): void {
  if (!camActive || !camVideo) return;
  const v = camVideo;
  if (v.readyState < 2 || !v.videoWidth || !v.videoHeight) return;
  try {
    const raster = imageToRaster(v, 1400);
    const a = analyzeCapture(raster);
    cap.img = null;
    cap.raster = raster;
    cap.analysis = a;
    cap.corners = a.corners.map((p) => ({ ...p }));
    cap.warn = [];
    renderCapSide();
  } catch {
    /* skip this frame — try again on the next tick */
  }
}

function startCamLoop(): void {
  if (camTimer) {
    window.clearTimeout(camTimer);
    camTimer = 0;
  }
  const sample = (): void => {
    if (!camActive) return;
    sampleCameraFrame();
    camTimer = window.setTimeout(sample, 250);
  };
  sample();
  const draw = (): void => {
    if (!camActive) {
      camRaf = 0;
      return;
    }
    if (currentStep === 'capture') renderCaptureView();
    camRaf = requestAnimationFrame(draw);
  };
  if (!camRaf) camRaf = requestAnimationFrame(draw);
}

async function captureFromCamera(): Promise<void> {
  if (camActive) {
    stopLiveCamera();
    fallbackToActiveSample();
    return;
  }
  if (!cameraSupported()) {
    toast('Camera is not available in this browser — using the sample sketch instead.', 'warn');
    fallbackToActiveSample();
    return;
  }
  capBusy = true;
  capLoading.hidden = false;
  renderCaptureView();
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    (capCanvas.parentElement ?? capCanvas).appendChild(video);
    const handle = await startCamera(video);
    camVideo = video;
    camStream = handle;
    camActive = true;
    capCorrected = 0;
    capReviews = [];
    capReviewAt = 0;
    capBusy = false;
    capLoading.hidden = true;
    cap.img = null;
    setCapChipsActive('');
    startCamLoop();
    startCapScan();
  } catch (err) {
    stopLiveCamera();
    capBusy = false;
    capLoading.hidden = true;
    toast(err instanceof Error && err.message ? err.message : 'Camera unavailable — using the sample sketch instead.', 'warn');
    fallbackToActiveSample();
  }
}

async function openCapture(key?: string): Promise<void> {
  setStep('capture');
  if (key || !cap.raster) await loadCaptureSource(key ?? cap.sourceKey ?? 'pet');
  else {
    renderCaptureView();
    startCapScan();
  }
}

capCanvas.addEventListener('pointerdown', (e) => {
  if (!cap.corners) return;
  const p = capPoint(e);
  let best = -1;
  let bestD = 44;
  cap.corners.forEach((c, i) => {
    const q = capToCanvas(c);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  if (best >= 0) {
    cap.dragging = best;
    capCanvas.setPointerCapture(e.pointerId);
    renderCaptureView();
  }
});

capCanvas.addEventListener('pointermove', (e) => {
  if (cap.dragging < 0 || !cap.corners) return;
  const p = capPoint(e);
  const { ox, oy, dw, dh } = cap.view;
  const nx = clamp((p.x - ox) / dw, 0.015, 0.985);
  const ny = clamp((p.y - oy) / dh, 0.015, 0.985);
  cap.corners[cap.dragging] = { x: nx, y: ny };
  scheduleCapAnalyze();
});

function endCapDrag(e: PointerEvent): void {
  if (cap.dragging < 0) return;
  cap.dragging = -1;
  if (capCanvas.hasPointerCapture(e.pointerId)) capCanvas.releasePointerCapture(e.pointerId);
  if (cap.corners && cap.raster) {
    cap.corners = cornerSnap(cap.corners, cap.raster);
  }
  runCapAnalysis();
  startCapScan();
}
capCanvas.addEventListener('pointerup', endCapDrag);
capCanvas.addEventListener('pointercancel', endCapDrag);

$$('#stage-capture .chip[data-src]').forEach((chip) => {
  chip.addEventListener('click', () => {
    if (!capBusy) void loadCaptureSource(chip.dataset.src as string);
  });
});
$('#cap-upload-chip').addEventListener('click', () => $<HTMLInputElement>('#cap-file').click());
$<HTMLInputElement>('#cap-file').addEventListener('change', () => {
  const f = $<HTMLInputElement>('#cap-file').files?.[0];
  if (f) void loadCaptureFile(f);
  $<HTMLInputElement>('#cap-file').value = '';
});
$('#cap-camera-chip').addEventListener('click', () => void captureFromCamera());

$('#cap-build').addEventListener('click', () => {
  const a = cap.analysis;
  if (!a) {
    toast('Nothing read yet — pick a sketch photo first.', 'warn');
    return;
  }
  if (!a.grouped.seeds.length) {
    toast('No machines found in this sketch — add a red or blue block, or paint them in the editor.', 'warn');
    return;
  }
  const btn = $<HTMLButtonElement>('#cap-build');
  if (btn.classList.contains('is-scanning')) return;
  const prevHtml = btn.innerHTML;
  btn.classList.add('is-scanning');
  btn.disabled = true;
  btn.textContent = 'SCANNING…';
  window.setTimeout(() => {
    btn.classList.remove('is-scanning');
    btn.disabled = false;
    btn.innerHTML = prevHtml;
    hideCapScan();
    const aNow = cap.analysis;
    if (!aNow || !aNow.grouped.seeds.length) return;
    const seeds = aNow.grouped.seeds;
    const assets = mergeSeedAssets(seeds, []);
    const kindHints: Record<number, AssetKind> = {};
    for (const s of seeds) kindHints[s.id] = s.kind;
    doc = {
      title: sanitizeText(capTitle.value, 80) || 'Sketch capture',
      grid: new Uint8Array(aNow.grid),
      assets,
      params: { ...doc.params },
      kindHints,
      source: 'offline-cv',
      warnings: aNow.warnings.slice(0, 4),
      presetId: null,
    };
    selectedId = null;
    paintActive = null;
    lastFixApplied = null;
    resetAiState();
    triageHandle?.reset();
    detectiveHandle?.refresh();
    stress = 100;
    stressInput.value = '100';
    updateStressLabels();
    syncParamsInputs();
    syncParamLogged();
    clearLog();
    recompile();
    setStep('twin');
    if (twin) {
      twin.setT(0);
      twin.setView('diorama');
      syncPlay(false);
      setExploded(false);
      syncShotUi('hero');
      requestAnimationFrame(() => {
        twin?.playRiseAnimation();
        twin?.playScanSweep(900);
      });
    }
    setViewUi('diorama');
    const ms = aNow.ms ?? 0;
    toast(`Twin built from sketch · ${assets.length} machines found in ${ms.toFixed(0)} ms · rail ${cart.rail.length} pts`);
  }, 420);
});

// ---------------------------------------------------------------------------
// Guided 5-beat story demo
// ---------------------------------------------------------------------------

interface StoryMetric {
  k: string;
  v: string;
  tone?: 'hot' | 'cool' | 'good';
}
interface StoryInfo {
  body: string;
  metrics: StoryMetric[];
  caption?: string; // runtime-derived lower-third; falls back to the static act caption
}
interface StoryAct {
  kicker: string;
  title: string;
  caption: string;
  run: () => StoryInfo;
}

const storyCard = $('#story-card');

const storyActs: StoryAct[] = [
  {
    kicker: '01 · SKETCH TO TWIN',
    title: 'One paper floor plan, extruded into a living maquette',
    caption: 'A hand-drawn floor plan becomes a living twin — in 650 ms.',
    run: () => {
      loadPreset('pet-plant', { silent: true });
      setLens('risk');
      setRTab('inspect');
      setStep('twin');
      setDrawerOpen(false);
      if (twin) {
        twin.setView('diorama');
        twin.clearFocus();
        twin.setShot('hero');
        syncPlay(false);
        if (!reduceMotion) requestAnimationFrame(() => twin?.playRiseAnimation());
      }
      setExploded(false);
      setViewUi('diorama');
      syncShotUi('hero');
      const w = worstOffender(viewCart.assets);
      if (w) selectAsset(w.id);
      let walls = 0;
      for (const v of doc.grid) if (v === WALL) walls++;
      return {
        body: `A photo of a hand-drawn 16×16 sketch compiles into a walkable 3D factory maquette with ${viewCart.assets.length} machines and a live NPR/hr burn model — 100% offline.`,
        metrics: [
          { k: 'MACHINES', v: String(viewCart.assets.length), tone: 'cool' },
          { k: 'WALL CELLS', v: String(walls) },
          { k: 'RAIL POINTS', v: String(cart.rail.length) },
        ],
      };
    },
  },
  {
    kicker: '02 · FIND THE LEAK',
    title: 'Every colour is a rupee per hour',
    caption: 'It finds the bottleneck and shows the exact rupees it burns each hour.',
    run: () => {
      setRTab('inspect');
      setLens('burn');
      if (shockKind) {
        shockKind = null;
        renderShock();
      }
      const w = worstOffender(viewCart.assets);
      if (!w) return { body: 'No active machines to inspect.', metrics: [] };
      setStep('twin');
      setDrawerOpen(false);
      selectAsset(w.id);
      if (twin) {
        twin.setView('diorama');
        twin.setShot('bottleneck');
        twin.focusAsset(w.id);
        syncPlay(false);
      }
      setExploded(false);
      setViewUi('diorama');
      syncShotUi('bottleneck');
      const total = viewCart.assets.reduce((s, a) => s + a.burn, 0);
      const share = total > 0 ? (w.burn / total) * 100 : 0;
      return {
        body: `${w.name} is the bottleneck: load ${Math.round(w.load)}%, ${Math.round(w.temp)}°C, and ${fmt1(w.scrap)}% scrap drive risk to ${fmt1(w.risk)}%.`,
        caption: `It finds the bottleneck: ${w.name} burns NPR ${fmt(w.burn)}/hr.`,
        metrics: [
          { k: 'BURN / HR', v: `NPR ${fmt(w.burn)}`, tone: 'hot' },
          { k: 'RISK', v: `${fmt1(w.risk)}%`, tone: 'hot' },
          { k: 'PLANT SHARE', v: `${fmt1(share)}%` },
        ],
      };
    },
  },
  {
    kicker: '03 · STRESS TEST',
    title: 'Shock the shift before it shocks you',
    caption: 'Shock the shift before it shocks you.',
    run: () => {
      setStep('shift');
      setLens('risk');
      shockKind = 'heat';
      renderShock();
      const baseTotal = viewCart.assets.reduce((s, a) => s + a.burn, 0);
      const heatRate = 12;
      const shockAssets = cart.assets.map((a) => ({ ...a, temp: clamp(a.temp + heatRate, -25, 140) }));
      const shocked = deriveAssets(shockAssets, cart.params, 100);
      const shockTotal = shocked.reduce((acc, a) => acc + a.burn, 0);
      const delta = shockTotal - baseTotal;
      const pct = baseTotal > 0 ? (delta / baseTotal) * 100 : 0;
      return {
        body: `Simulating +12 °C ambient heatwave across active lines raises hourly burn by NPR ${fmt(Math.abs(delta))}/hr using the exact Excel risk formula.`,
        caption: `A +12 °C heatwave adds NPR ${fmt(Math.abs(delta))}/hr — before it hits the shift.`,
        metrics: [
          { k: 'BASELINE', v: `NPR ${fmt(baseTotal)}/hr` },
          { k: 'SHOCKED', v: `NPR ${fmt(shockTotal)}/hr`, tone: 'hot' },
          { k: 'Δ BURN', v: `+${fmt(delta)}/hr (+${fmt1(pct)}%)`, tone: 'hot' },
        ],
      };
    },
  },
  {
    kicker: '04 · APPLY PLAYBOOK',
    title: 'One intervention pays for the whole shift',
    caption: 'One click prices the fix and cools the line in real time.',
    run: () => {
      shockKind = null;
      renderShock();
      const w = worstOffender(viewCart.assets);
      if (!w) return { body: 'No active machine to fix.', metrics: [] };
      setLens('burn');
      const res = applyPlaybook(w.id);
      if (!res) return { body: 'No active machine to fix.', metrics: [] };
      selectAsset(res.id);
      setStep('twin');
      setDrawerOpen(false);
      if (twin) {
        twin.clearFocus();
        twin.setView('diorama');
        twin.setShot('hero');
        syncPlay(false);
      }
      setExploded(false);
      setViewUi('diorama');
      syncShotUi('hero');
      const pctDrop = res.beforeBurn > 0 ? ((res.beforeBurn - res.afterBurn) / res.beforeBurn) * 100 : 0;
      const savedCompact = res.savedYear >= 1e6 ? `NPR ${(res.savedYear / 1e6).toFixed(2)}M/yr` : `NPR ${fmt(res.savedYear)}/yr`;
      return {
        body: `Applying the playbook to ${res.name} lowers burn from NPR ${fmt(res.beforeBurn)} to NPR ${fmt(res.afterBurn)}/hr (${fmt1(pctDrop)}% drop), saving NPR ${fmt(res.savedHr)}/hr — NPR ${fmt(res.savedYear)}/yr.`,
        caption: `One click: −NPR ${fmt(res.savedHr)}/hr = ${savedCompact} — and the line cools live.`,
        metrics: [
          { k: 'BEFORE', v: `NPR ${fmt(res.beforeBurn)}/hr` },
          { k: 'AFTER FIX', v: `NPR ${fmt(res.afterBurn)}/hr`, tone: 'cool' },
          { k: 'SAVED / YR', v: `NPR ${fmt(res.savedYear)}`, tone: 'good' },
        ],
      };
    },
  },
  {
    kicker: '05 · SHIP THE WORKBOOK',
    title: 'An audit-grade Excel model, not a screenshot',
    caption: 'And it ships as a live, formula-driven Excel workbook.',
    run: () => {
      shockKind = null;
      renderShock();
      if (twin) {
        twin.clearFocus();
        twin.setView('diorama');
        twin.setShot('hero');
      }
      syncPlay(false);
      setExploded(false);
      setViewUi('diorama');
      syncShotUi('hero');
      setLens('risk');
      setStep('export');
      if (cart && cart.assets.length) startFormulaCam();
      window.setTimeout(() => {
        if (!storyOn) return;
        document.querySelector<HTMLElement>('#btn-export-2')?.focus({ preventScroll: true });
      }, 60);
      const checks = preflightCartridge(cart);
      const ok = checks.filter((c) => c.ok).length;
      return {
        body: `${ok}/${checks.length} pre-flight checks pass. Five linked sheets (Read Me, Dashboard, Data, Map, Path) use Excel 2007-safe formulas with zero macros.`,
        caption: `It ships as a live formula-driven .xlsx — ${ok}/${checks.length} checks pass, no screenshots.`,
        metrics: [
          { k: 'PRE-FLIGHT', v: `${ok}/${checks.length}`, tone: 'good' },
          { k: 'SHEETS', v: '5 · linked' },
          { k: 'MACROS', v: '0' },
        ],
      };
    },
  },
];

let storyIdx = 0;
let storyOn = false;
let storyAuto = false;
let storyAutoTimer = 0;
const STORY_AUTO_MS = 9000;

function stopStoryAutoTimer(): void {
  if (storyAutoTimer) {
    window.clearTimeout(storyAutoTimer);
    storyAutoTimer = 0;
  }
  const bar = $('#story-progress-bar');
  if (bar) {
    bar.style.transition = 'none';
    bar.style.width = '0%';
  }
}

function scheduleStoryAuto(): void {
  stopStoryAutoTimer();
  const btn = $('#story-auto');
  const atEnd = storyIdx >= storyActs.length - 1;
  btn.textContent = storyAuto ? (atEnd ? '↻ Replay auto' : '⏸ Pause') : '▶ Auto-play';
  if (!storyAuto || !storyOn || atEnd) return;
  const bar = $('#story-progress-bar');
  if (bar) {
    void (bar as HTMLElement).offsetWidth;
    bar.style.transition = `width ${STORY_AUTO_MS}ms linear`;
    bar.style.width = '100%';
  }
  storyAutoTimer = window.setTimeout(() => {
    storyAutoTimer = 0;
    if (!storyOn || !storyAuto) return;
    if (storyIdx < storyActs.length - 1) {
      storyIdx++;
      renderStory();
    }
  }, STORY_AUTO_MS);
}

function toggleStoryAuto(): void {
  if (!storyOn) return;
  storyAuto = !storyAuto;
  if (storyAuto && storyIdx >= storyActs.length - 1) {
    storyIdx = 0;
    renderStory();
    return;
  }
  scheduleStoryAuto();
}

function renderStory(): void {
  const act = storyActs[storyIdx];
  if (!act) return;
  const info = act.run();
  $('#story-kicker').textContent = act.kicker;
  $('#story-title').textContent = act.title;
  $('#story-body').textContent = info.body;
  const captionEl = document.querySelector<HTMLElement>('#story-caption');
  if (captionEl) captionEl.textContent = info.caption ?? act.caption;
  $('#story-metric').innerHTML = info.metrics
    .map((m) => `<div class="sm ${m.tone ?? ''}"><span class="sm-k">${esc(m.k)}</span><span class="sm-v">${esc(m.v)}</span></div>`)
    .join('');
  $('#story-count').textContent = `${storyIdx + 1} / ${storyActs.length}`;
  $('#story-dots').innerHTML = storyActs
    .map((_, i) => `<i class="${i === storyIdx ? 'on' : i < storyIdx ? 'done' : ''}"></i>`)
    .join('');
  $<HTMLButtonElement>('#story-next').textContent = storyIdx === storyActs.length - 1 ? 'Download .xlsx' : 'Next';
  studioEl.classList.add('story-on');
  storyCard.hidden = false;
  $('#btn-story').classList.add('active');
  scheduleStoryAuto();
  window.setTimeout(() => refreshXray(), 40);
}

function startStory(): void {
  if (helpDialog.open) return;
  if (judgeActive) clearJudgeUi();
  if (fcamStep >= 0) stopFormulaCam(false);
  setDrawerOpen(false);
  setExploded(false);
  storyOn = true;
  storyIdx = 0;
  renderStory();
}

function closeStory(): void {
  storyOn = false;
  storyAuto = false;
  stopStoryAutoTimer();
  storyCard.hidden = true;
  studioEl.classList.remove('story-on');
  $('#btn-story').classList.remove('active');
  if (fcamStep >= 0) stopFormulaCam(true);
  document.querySelector<HTMLElement>('#btn-export-2')?.blur();
  if (twin) {
    twin.clearFocus();
    if (twin.getView() !== 'diorama') twin.setView('diorama');
    twin.setShot('hero');
    syncPlay(false);
  }
  setExploded(false);
  setViewUi('diorama');
  syncShotUi('hero');
  setStep('twin');
  requestAnimationFrame(() => refreshXray());
}

$('#story-auto').addEventListener('click', toggleStoryAuto);

$('#btn-story').addEventListener('click', () => {
  if (storyOn) closeStory();
  else startStory();
});
$('#btn-judge').addEventListener('click', () => void enterJudgeMode());
document.querySelector('#alerts-mount')?.addEventListener('click', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-alert-asset]');
  const id = Number(row?.dataset.alertAsset);
  if (Number.isFinite(id) && id > 0) focusAsset(id);
});
$('#btn-brief').addEventListener('click', openBrief);
$('#btn-recalc').addEventListener('click', () => void runRecalc());
$('#rc-reset').addEventListener('click', () => {
  syncRecalcInputs();
  void runRecalc();
});
$('#brief-print').addEventListener('click', () => window.print());
$('#brief-close').addEventListener('click', closeBrief);
$('#story-exit').addEventListener('click', closeStory);
$('#story-next').addEventListener('click', () => {
  if (!storyOn) return;
  if (storyIdx < storyActs.length - 1) {
    storyIdx++;
    renderStory();
    return;
  }
  closeStory();
  void runExport();
});

// ---------------------------------------------------------------------------
// Keyboard shortcuts
// ---------------------------------------------------------------------------

window.addEventListener('keydown', (e) => {
  if (helpDialog.open) return;
  const key = e.key.toLowerCase();
  if (document.body.classList.contains('brief-open')) {
    if (key === 'escape') closeBrief();
    return;
  }
  if (storyOn) {
    if (key === 'escape') closeStory();
    else if (key === ' ' || key === 'enter') {
      e.preventDefault();
      toggleStoryAuto();
    }
    return;
  }
  if (currentStep === 'capture' && key === 'escape') {
    setStep('twin');
    return;
  }
  if (stageMode && key === 'escape') {
    setStageMode(false);
    return;
  }
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey) {
    if (key === 'e') {
      e.preventDefault();
      void runExport();
      return;
    }
    if (key === 'z' && clearUndo) {
      e.preventDefault();
      doc.grid = new Uint8Array(clearUndo.grid) as Grid16;
      doc.assets = clearUndo.assets.map((a) => ({ ...a }));
      doc.kindHints = { ...clearUndo.kindHints };
      doc.title = clearUndo.title;
      clearUndo = null;
      lastFixApplied = null;
      logAudit('edit', 'Undo clear', doc.title);
      recompile();
      toast('Floor restored.');
    }
    return;
  }
  if (e.altKey) return;
  switch (key) {
    case ' ':
      e.preventDefault();
      togglePlay();
      break;
    case 'c':
      void openCapture();
      break;
    case 'j':
      void enterJudgeMode();
      break;
    case 'p':
      if (currentStep === 'twin') setStageMode(!stageMode);
      break;
    case 'w':
      if (currentStep === 'twin') toggleWipe();
      break;
    case 'e':
      void runExport();
      break;
    case '1':
    case '2':
    case '3':
    case '4': {
      const p = getPresets()[Number(key) - 1];
      if (p) loadPreset(p.id);
      break;
    }
    case 'r':
      toggleRail();
      break;
    case 'g':
      toggleGhost();
      break;
    case 'l':
      cycleLens();
      break;
    case 'f':
      toggleFollow();
      break;
    case 'v':
      cycleShot();
      break;
    case 'x':
      toggleExplode();
      break;
    case '?':
    case 'h':
      openHelp();
      break;
    default:
      break;
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// PWA (install prompt + offline badge) + boot
// ---------------------------------------------------------------------------

function initPwaUi(): void {
  const installBtn = document.querySelector<HTMLButtonElement>('#btn-install');
  const offlineBadge = document.querySelector<HTMLElement>('#offline-badge');
  if (installBtn && isStandalone()) installBtn.hidden = true;
  try {
    initPwa({
      onInstallReady: (install) => {
        if (!installBtn) return;
        installBtn.hidden = false;
        installBtn.onclick = () => {
          installBtn.hidden = true;
          try {
            void install();
          } catch {
            /* install prompt is best-effort */
          }
        };
      },
      onOffline: (off) => {
        if (offlineBadge) offlineBadge.hidden = !off;
        studioEl.classList.toggle('is-offline', !!off);
      },
    });
  } catch {
    /* PWA support is optional — the app still runs offline once loaded */
  }
}

applyAiOptIn();
void initAiDiscovery();
updateStressLabels();
twin = await initTwin();
loadPreset('pet-plant', { silent: true });
// Shared state bridge: modules read the live plant through plantSnapshot().
setPlantProvider(() => ({
  doc,
  cart,
  viewCart,
  revision,
  step: currentStep,
  stress,
  selectedId,
  lastFixApplied,
  aiCaptures: aiState.captures,
  interventions: aiState.interventions,
  judge: {
    active: judgeActive,
    builtAt: judgeBuiltAt,
    step: judgeNext === 'export' ? 2 : 1,
    done: { capture: false, fix: judgeNext === 'export', export: false },
  },
}));
renderPresetButtons();
if (twin && twin.webgl) {
  twin.setCartridge(viewCart);
  setViewUi('diorama');
  syncPlay(false);
}
setExploded(false);
syncGhostUi();
syncShotUi('hero');
// Cold load lands on 01 Capture → Shift Loss Detective (the hero workflow).
void openCapture();
syncTime(0);
renderAudit();
initPwaUi();
void mountAiLayer();
void mountDetectivePanel();
void ensureExcelPanel();
const bootWorst = worstOffender(viewCart.assets);
if (bootWorst) toast(`Loaded ${doc.title} · ${doc.assets.length} machines · worst offender ${bootWorst.name} at NPR ${fmt(bootWorst.burn)}/hr`);
