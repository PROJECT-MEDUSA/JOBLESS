import * as THREE from 'three';
import { gridToMap18 } from './capture';
import { colorForAsset, riskColor, rgbCss, thermalColor, type LensMode, type RGB } from './colors';
import { clearanceAt, wrapPi } from './rail';
import { GRID, MAP, clamp, type Asset, type Cartridge, type RailPoint } from './types';
import {
  createSharedMaterials,
  createStudioEnvironment,
  GeoPool,
  makeContactShadowTexture,
  makeDioramaSkyTexture,
  makeOilStainTexture,
  makeWalkSkyTexture,
} from './scene/materials';
import {
  buildArchitecturalWalls,
  buildBridgeCrane,
  buildFloorSlab,
  buildIndustrialBays,
  buildMaquetteStage,
  buildWalkCeiling,
  type BridgeCraneRig,
} from './scene/architecture';
import * as machinesModule from './scene/machines';
import { buildMachine, type MachineRec } from './scene/machines';
import {
  buildBeacon,
  buildProductionLine,
  buildRailVisuals,
  type BeaconVisuals,
  type ProductionLineVisuals,
  type RailVisuals,
} from './scene/rail';
import {
  createFloorHeatmapMaterial,
  createSteamPlumeSystem,
  MAX_HEAT_NODES,
  type FloorHeatmapUniforms,
  type SteamPlumeSystem,
  type SteamSource,
} from './scene/shaders';
import { createPostPipeline, type PostPipeline } from './scene/post';

export type TwinView = 'diorama' | 'walk';
export type CameraShot = 'hero' | 'bottleneck' | 'cutaway' | 'walk';

export interface CameraState {
  x: number; // map18 x
  y: number; // map18 y (world z)
  yaw: number; // radians; 0 = +x, positive toward +y
  pitch: number; // radians, positive looks up
  mode: 'rail' | 'free' | 'diorama';
}

export interface TwinCallbacks {
  onFrame?: (state: CameraState, t: number) => void;
  onModeChange?: (state: CameraState, t: number, playing: boolean, following: boolean) => void;
  onAssetClick?: (id: number) => void;
}

export interface TwinOptions {
  reduceMotion?: boolean;
  labelHost?: HTMLElement;
  /** Screen-space rectangles (relative to the stage) that callouts should avoid. */
  obstacles?: () => Array<{ x: number; y: number; w: number; h: number }>;
}

export interface TwinHandle {
  readonly webgl: boolean;
  setCartridge(c: Cartridge): void;
  setLens(lens: LensMode): void;
  /** Additive thermal-camera look for burn lens (3D materials + floor heatmap). Default off. */
  setThermalLens(on: boolean): void;
  setRailVisible(v: boolean): void;
  setLabelsVisible(v: boolean): void;
  setT(t: number): void;
  getT(): number;
  setPlaying(p: boolean): void;
  isPlaying(): boolean;
  setSpeed(mult: number): void;
  setFollowRail(f: boolean): void;
  isFollowing(): boolean;
  setView(v: TwinView): void;
  getView(): TwinView;
  setShot(shot: CameraShot, opts?: { durationMs?: number }): void;
  getShot(): CameraShot;
  setExploded(amount: number): void;
  playScanSweep(durationMs?: number): void;
  /** Before/after ghost floor heat halo: 0 = off (default), 1 = full baseline "was" halo. */
  setGhost(amount: number): void;
  getGhost(): number;
  focusAsset(id: number): void;
  clearFocus(): void;
  playRiseAnimation(): void;
  /**
   * P3.7 cinematic build reveal: a real-time build-up of the existing scene (floor tiles sweep in
   * → machines rise/drop → rail draws itself → camera dollies to the affected machine with an
   * orange halo pulse) that lands in the normal bottleneck orbit. No-op without a cartridge or
   * assets; reduced motion jumps straight to the final state. Skippable via canvas click / Esc.
   */
  playBuildReveal(opts?: BuildRevealOptions): void;
  /** Skip/cancel an in-flight build reveal and land on its normal final state. */
  stopBuildReveal(): void;
  getCamera(): CameraState;
  /** Off-screen render for the workbook: a clean still of the 3D model (no DOM labels). */
  snapshot?(opts?: TwinSnapshotOptions): TwinSnapshot | null;
  dispose(): void;
}

export interface TwinSnapshotOptions {
  view?: 'hero' | 'bottleneck' | 'cutaway' | 'asset';
  /** For view 'asset': the machine to frame. */
  assetId?: number;
  width?: number;
  height?: number;
  mime?: 'image/jpeg' | 'image/png';
  quality?: number;
}

export interface TwinSnapshot {
  dataUrl: string;
  mime: string;
  width: number;
  height: number;
}

export interface BuildRevealOptions {
  /** Machine the camera dollies to at the end (falls back to the worst offender). */
  assetId?: number | null;
  /** Timeline length in ms (default 6500, clamped to 800..30000). */
  durationMs?: number;
  /** Called once when the reveal finishes, is skipped, or is a no-op. */
  onDone?: () => void;
}

/** Pure weights of the P3.7 build-reveal timeline (all clamped 0..1). */
export interface BuildRevealWeights {
  /** Overall linear progress 0..1 (1 under reduced motion). */
  progress: number;
  /** Floor tiles sweep in: 0–40% of the timeline. */
  tiles: number;
  /** Machines rise + drop into place: 30–70%. */
  machines: number;
  /** Rail path draws itself: 60–80%. */
  rail: number;
  /** Camera eases hero → affected machine: 70–100%. */
  camera: number;
  /** Orange halo pulse envelope: 70–85%. */
  halo: number;
  /** True once the timeline has finished (always true under reduced motion). */
  done: boolean;
}

export const BUILD_REVEAL_DEFAULT_MS = 6500;
export const BUILD_REVEAL_MIN_MS = 800;
export const BUILD_REVEAL_MAX_MS = 30000;

// ---------------------------------------------------------------- constants --
const EYE_H = 1.56;
const FOV_DIORAMA = 30;
const FOV_WALK = 68;
const FOV_CUTAWAY = 34;
const RAIL_SPEED = 6.0; // Path_T units per second -> full 100-step tour in ~16.7 s
// Confident 3/4 establishing view: slightly lower + closer than the old survey
// angle, and biased toward the forming bay so the worst machine reads on a projector.
const ORB_HOME = { theta: 0.86, elev: 0.33, radius: 15.2, cx: 7.7, cz: 7.9 };
const HERO_TARGET_Y = 1.35;
const HERO_AUTO_ORBIT = 0.02; // rad/s — calm drift that settles and holds (not a turntable)
const HERO_IDLE_RESUME = 3.2; // seconds before auto-orbit resumes after user drag/wheel
const GHOST_ALPHA = 0.9; // opacity multiplier for the baseline "was" halo at setGhost(1)
const BOTTLENECK_ELEV = 0.46;
const BOTTLENECK_BREATH_AMP = 0.06; // rad
const BOTTLENECK_BREATH_RATE = 0.08; // rad/s
const CUTAWAY_POSE = { theta: 0.78, elev: 0.62, radius: 15.5, cx: 9, cz: 9, ty: 1.1 };
const ELEV_MIN = 0.22;
const ELEV_MAX = 1.15;
const RADIUS_MIN = 7.2;
const RADIUS_MAX = 26;

const SHOT_DUR = { hero: 0.9, bottleneck: 0.8, cutaway: 0.8, walk: 0.5 };
const ARC_DIORAMA = 0.6; // raised quadratic target arc mid-transition (m)
const ARC_VIEW = 1.2; // walk <-> diorama arc (m)

const BG_HEX = '#121110';
const FOG_HEX = '#1D1A16';
const FOG_DIORAMA = 0.0082;
const FOG_WALK = 0.0105;
const GLASS_CUTAWAY_OPACITY = 0.18;

const RISE_DURATION = 0.65;
const RISE_MACHINE_DUR = 0.53;
const RISE_STAGGER = 0.12;
const SCAN_HEIGHT = 2.4;
const SCAN_DEFAULT_MS = 900;
const ROOF_LIFT_DELAY = 0.35;
const ROOF_LIFT_DUR = 0.45;
const ROOF_LIFT_HEIGHT = 1.2;
const EXPLODE_ROOF_LIFT = 1.2;

const PRIORITY_OFFSETS: Array<[number, number]> = [
  [0, 0],
  [0, 82],
  [0, -72],
  [-108, 0],
  [108, 0],
  [-112, 82],
  [112, 82],
  [0, 152],
  [-148, 152],
  [148, 152],
  [0, -138],
];
const MINOR_OFFSETS: Array<[number, number]> = [
  [0, 0],
  [0, -72],
  [0, 72],
  [-104, 0],
  [104, 0],
  [0, 140],
];
const EMPTY_OBSTACLES: Array<{ x: number; y: number; w: number; h: number }> = [];

interface OrbitPose {
  theta: number;
  elev: number;
  radius: number;
  cx: number;
  cz: number;
  ty: number;
  fov: number;
}

interface VisState {
  heatFactor: number;
  risk: number;
  burn: number;
  temp: number;
  active: number;
}

/** One node of the stored "before" heat/risk snapshot (linear RGB, same values fed to the heatmap). */
interface GhostNode {
  x: number;
  z: number;
  heat: number;
  r: number;
  g: number;
  b: number;
}

interface GhostSnapshot {
  nodes: GhostNode[];
  maxBurn: number;
}

function toColor(c: RGB, out = new THREE.Color()): THREE.Color {
  return out.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
}

function escHtml(v: unknown): string {
  return String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function easeOutCubic(p: number): number {
  const q = 1 - p;
  return 1 - q * q * q;
}

function easeInOutCubic(p: number): number {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

/** Gentle "settle" ease: rises past 1 by ~5% at p≈0.64, then relaxes to exactly 1. */
function easeOutBackSoft(p: number): number {
  const q = p - 1;
  return 1 + 2.2 * q * q * q + 1.2 * q * q;
}

/**
 * Pure timeline math for the P3.7 build reveal — no WebGL/DOM, unit-testable.
 * Segment weights are linear progress clamped to 0..1:
 *   tiles 0–40% · machines 30–70% · rail 60–80% · camera 70–100% · halo 70–85%.
 * `reduceMotion` returns the final state (all weights 1, done) immediately.
 */
export function buildRevealWeights(
  elapsedMs: number,
  durationMs: number = BUILD_REVEAL_DEFAULT_MS,
  reduceMotion = false,
): BuildRevealWeights {
  const dur = clamp(
    Number.isFinite(durationMs) ? durationMs : BUILD_REVEAL_DEFAULT_MS,
    BUILD_REVEAL_MIN_MS,
    BUILD_REVEAL_MAX_MS,
  );
  const el = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const progress = reduceMotion ? 1 : clamp(el / dur, 0, 1);
  const seg = (a: number, b: number): number => clamp((progress - a) / (b - a), 0, 1);
  return {
    progress,
    tiles: seg(0, 0.4),
    machines: seg(0.3, 0.7),
    rail: seg(0.6, 0.8),
    camera: seg(0.7, 1),
    halo: seg(0.7, 0.85),
    done: reduceMotion || el >= dur,
  };
}

/**
 * Staggered per-item weight: `progress` is the segment weight (0..1), `order` the item's
 * normalised delay (0 = first, 1 = last, e.g. grid distance), `stagger` the share of the
 * segment spent staggering. Monotonic in `progress` and clamped to 0..1.
 */
export function buildRevealStagger(progress: number, order: number, stagger = 0.5): number {
  const p = clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  const o = clamp(Number.isFinite(order) ? order : 0, 0, 1);
  const s = clamp(Number.isFinite(stagger) ? stagger : 0.5, 0, 0.9);
  const start = o * s;
  const span = Math.max(1e-6, 1 - s);
  return clamp((p - start) / span, 0, 1);
}

/**
 * Resolve the reveal's target machine: an explicit valid assetId wins, otherwise the worst
 * offender, otherwise null (the reveal is a no-op when there is nothing to focus).
 */
export function resolveRevealTarget(
  assetId: number | null | undefined,
  hasAsset: (id: number) => boolean,
  worstId: number | null,
): number | null {
  if (assetId != null && Number.isFinite(assetId) && hasAsset(assetId)) return assetId;
  return worstId != null && hasAsset(worstId) ? worstId : null;
}

function copyPose(dst: OrbitPose, src: OrbitPose): void {
  dst.theta = src.theta;
  dst.elev = src.elev;
  dst.radius = src.radius;
  dst.cx = src.cx;
  dst.cz = src.cz;
  dst.ty = src.ty;
  dst.fov = src.fov;
}

/** Warm paper sheet texture (#F3EEE4, faint 16x16 drafting grid + orange registration frame). */
function makePaperTexture(): THREE.CanvasTexture {
  const size = 1024;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#F3EEE4';
  ctx.fillRect(0, 0, size, size);

  // Subtle paper fibre mottling
  for (let i = 0; i < 1400; i++) {
    const x = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1) * size;
    const y = Math.abs((Math.sin(i * 78.233) * 12543.4543) % 1) * size;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(120,104,84,0.05)' : 'rgba(255,252,244,0.06)';
    ctx.fillRect(x, y, 2 + (i % 3), 2 + ((i >> 1) % 3));
  }

  // Faint 16x16 grid
  const step = size / 16;
  ctx.lineWidth = 1.6;
  for (let i = 0; i <= 16; i++) {
    const p = i * step;
    ctx.strokeStyle = i === 0 || i === 16 ? 'rgba(70,60,48,0.22)' : 'rgba(70,60,48,0.11)';
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Faint signal-orange registration frame
  ctx.strokeStyle = 'rgba(255,77,0,0.28)';
  ctx.lineWidth = 2.4;
  ctx.strokeRect(step * 0.5, step * 0.5, size - step, size - step);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Calmer, lighter callout styling for the 3D twin labels (injected here so the
 * global stylesheet stays untouched). Frosted light cards with dark ink and a
 * thin risk-coloured left rule read like CAD annotations instead of dark HUD boxes.
 */
function ensureLabelStyle(): void {
  const STYLE_ID = 'tw-label-style';
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.tw-labels .tw-label {
  gap: 1px;
  max-width: 182px;
  padding: 5px 10px 6px 9px;
  background: rgba(246, 248, 250, 0.93);
  border: 1px solid rgba(12, 20, 30, 0.14);
  border-left: 3px solid var(--acc, #FF5A1F);
  border-radius: 3px;
  color: #10161D;
  box-shadow: 0 1px 2px rgba(4, 8, 14, 0.25), 0 8px 18px rgba(4, 8, 14, 0.26);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}
.tw-labels .tw-label:hover, .tw-labels .tw-label.focused {
  background: #FFFFFF;
  z-index: 3;
}
.tw-labels .tw-label.focused {
  box-shadow: 0 0 0 1.5px var(--acc, #FF5A1F), 0 10px 24px rgba(4, 8, 14, 0.34);
}
.tw-labels .tw-label .tl-top { color: #58636F; font-size: 8.5px; font-weight: 600; letter-spacing: 0.07em; }
.tw-labels .tw-label .tl-top b {
  color: #0C1116;
  background: var(--acc, #FF5A1F);
  border-radius: 2px;
  padding: 0 4px;
  line-height: 1.35;
  font-weight: 700;
}
.tw-labels .tw-label .tl-risk { color: #3D4854; }
.tw-labels .tw-label .tl-name { color: #0E141B; font-size: 12px; font-weight: 600; line-height: 1.18; }
.tw-labels .tw-label .tl-burn { color: #46515D; font-size: 9.5px; }
.tw-labels .tw-label .tl-stem { background: rgba(16, 22, 29, 0.55); bottom: -9px; height: 9px; }
.tw-labels .tw-label .tl-stem::after {
  background: var(--acc, #FF5A1F);
  box-shadow: 0 0 0 1.5px rgba(246, 248, 250, 0.92);
  left: -2.5px;
  bottom: -2.5px;
  width: 5px;
  height: 5px;
}
.tw-labels .tw-label.offline { opacity: 0.6; }
`;
  document.head.appendChild(style);
}

/** Software rasterisers (SwiftShader / llvmpipe) get a lighter render path so the twin stays interactive. */
function detectSoftwareGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = (probe.getContext('webgl2') || probe.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

export function createTwin(canvas: HTMLCanvasElement, callbacks: TwinCallbacks = {}, opts: TwinOptions = {}): TwinHandle {
  const reduceMotion = !!opts.reduceMotion;
  // Manual override for slow projectors: add ?low=1 (or set window.__PT_LOW_POWER__).
  let manualLow = false;
  let forceHigh = false;
  try {
    const qs = new URLSearchParams(window.location.search);
    manualLow =
      qs.has('low') ||
      (window as unknown as { __PT_LOW_POWER__?: boolean }).__PT_LOW_POWER__ === true;
    forceHigh = qs.has('hq');
  } catch {
    manualLow = false;
  }
  // ?hq=1 forces the full render path (shadows, AO, reflections) even on software GL — used for press stills.
  const lowPower = manualLow || (!forceHigh && detectSoftwareGL());
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG_HEX);
  scene.fog = new THREE.FogExp2(FOG_HEX, FOG_DIORAMA);

  const camera = new THREE.PerspectiveCamera(FOV_DIORAMA, 1, 0.05, 130);
  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !lowPower,
      powerPreference: lowPower ? 'low-power' : 'high-performance',
    });
    renderer.setPixelRatio(lowPower ? 0.65 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !lowPower;
    renderer.shadowMap.type = lowPower ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } catch {
    renderer = null;
  }
  const webgl = !!renderer;
  if (renderer) renderer.setClearColor(0x121110, 1);

  // Neutral studio IBL via PMREMGenerator + RoomEnvironment.
  const studioEnv = renderer ? createStudioEnvironment(renderer) : null;
  if (studioEnv) {
    scene.environment = studioEnv.texture;
    scene.environmentIntensity = 0.38;
  }

  // ---- Daylight studio lighting rig: cool sky fill + warm key + cool rim ----
  const hemi = new THREE.HemisphereLight('#C8D8E8', '#3E3B36', 0.24);
  scene.add(hemi);

  const key = new THREE.DirectionalLight('#FFEBD2', 3.9);
  key.position.set(19, 21, 11);
  key.target.position.set(9, 0, 9);
  key.castShadow = true;
  key.shadow.mapSize.set(lowPower ? 1024 : 2048, lowPower ? 1024 : 2048);
  key.shadow.camera.left = -12.5;
  key.shadow.camera.right = 12.5;
  key.shadow.camera.top = 12.5;
  key.shadow.camera.bottom = -12.5;
  key.shadow.camera.near = 6;
  key.shadow.camera.far = 54;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  scene.add(key, key.target);

  // Cool sky rim from the opposite quadrant for shape separation.
  const rim = new THREE.DirectionalLight('#A9C4E0', 1.35);
  rim.position.set(-9, 13, -7);
  rim.target.position.set(9, 0.8, 9);
  scene.add(rim, rim.target);

  // 4 high-bay cool-white spots pointing at the plant from the hall corners.
  const bayPositions = [
    [3.2, 3.2, 5.0, 5.0],
    [14.8, 3.2, 13.0, 5.0],
    [3.2, 14.8, 5.0, 13.0],
    [14.8, 14.8, 13.0, 13.0],
  ] as const;
  for (const [hx, hz, tx, tz] of bayPositions) {
    const bay = new THREE.SpotLight('#FFE8CC', 11, 22, Math.PI / 4.4, 0.75, 1.7);
    bay.position.set(hx, 5.6, hz);
    bay.target.position.set(tx, 0, tz);
    scene.add(bay, bay.target);
  }

  // Studio cyclorama sky dome (palette-tuned textures from materials.ts).
  const dioramaSkyTex = makeDioramaSkyTexture();
  const walkSkyTex = makeWalkSkyTexture();
  const skyMat = new THREE.MeshBasicMaterial({ map: dioramaSkyTex, side: THREE.BackSide, fog: false, depthWrite: false });
  const skyGeo = new THREE.SphereGeometry(86, 32, 20);
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.position.set(9, 6, 9);
  scene.add(sky);

  // Grounded obsidian basalt plinth + 512x512 planar Reflector.
  const maquetteStage = buildMaquetteStage(scene, lowPower ? 512 : 1024);
  // Software GL: the planar reflection re-renders the whole scene — skip it there (floor is ~90% opaque anyway).
  if (lowPower) maquetteStage.reflector.visible = false;

  // Shared assets & scene roots (`floorGroup` stays planted; `riseGroup` extrudes on build).
  const root = new THREE.Group();
  const floorGroup = new THREE.Group();
  const riseGroup = new THREE.Group();
  root.add(floorGroup, riseGroup);
  scene.add(root);

  const sharedMats = createSharedMaterials();
  const sharedMatSet = new Set<THREE.Material>();
  const sharedTexSet = new Set<THREE.Texture>();
  for (const v of Object.values(sharedMats)) {
    if (!v || typeof v !== 'object' || !(v as THREE.Material).isMaterial) continue;
    const m = v as THREE.Material & {
      map?: THREE.Texture | null;
      roughnessMap?: THREE.Texture | null;
      metalnessMap?: THREE.Texture | null;
      normalMap?: THREE.Texture | null;
      emissiveMap?: THREE.Texture | null;
    };
    sharedMatSet.add(m);
    for (const tx of [m.map, m.roughnessMap, m.metalnessMap, m.normalMap, m.emissiveMap]) {
      if (tx) sharedTexSet.add(tx);
    }
  }
  const glassBase = { machine: sharedMats.machineGlass.opacity, wall: sharedMats.wallGlass.opacity };
  const contactTex = makeContactShadowTexture();
  let geoPool = new GeoPool();

  // ---- Persistent rise / scan / cutaway FX (live outside the rebuilt roots) ----
  const paperTex = makePaperTexture();
  const paperMat = new THREE.MeshStandardMaterial({
    map: paperTex,
    roughness: 0.92,
    metalness: 0.0,
    transparent: true,
    opacity: 0,
    depthWrite: true,
  });
  const paperGeo = new THREE.PlaneGeometry(18, 18);
  const paperMesh = new THREE.Mesh(paperGeo, paperMat);
  paperMesh.rotation.x = -Math.PI / 2;
  paperMesh.position.set(9, 0.01, 9);
  paperMesh.receiveShadow = true;
  paperMesh.visible = false;
  paperMesh.userData.noPick = true;
  scene.add(paperMesh);

  // Additive orange scan band (0.08m tall, emissive 3.0, #FF4D00) sweeping y 0 -> 2.4m.
  const scanBarMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#FF4D00').multiplyScalar(3),
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const scanFillMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#FF4D00'),
    transparent: true,
    opacity: 0.06,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  const scanGeoX = new THREE.BoxGeometry(18.6, 0.08, 0.1);
  const scanGeoZ = new THREE.BoxGeometry(0.1, 0.08, 18.6);
  const scanFillGeo = new THREE.PlaneGeometry(18.2, 18.2);
  const scanBand = new THREE.Group();
  {
    const b1 = new THREE.Mesh(scanGeoX, scanBarMat);
    b1.position.set(9, 0, 0.25);
    const b2 = new THREE.Mesh(scanGeoX, scanBarMat);
    b2.position.set(9, 0, 17.75);
    const b3 = new THREE.Mesh(scanGeoZ, scanBarMat);
    b3.position.set(0.25, 0, 9);
    const b4 = new THREE.Mesh(scanGeoZ, scanBarMat);
    b4.position.set(17.75, 0, 9);
    const fill = new THREE.Mesh(scanFillGeo, scanFillMat);
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(9, -0.01, 9);
    scanBand.add(b1, b2, b3, b4, fill);
  }
  scanBand.visible = false;
  scene.add(scanBand);

  // Orange wireframe floor overlay for exploded / cutaway shot.
  const cutawayOverlay = new THREE.Group();
  const cutGrid = new THREE.GridHelper(18.4, 18, '#FF4D00', '#FF4D00');
  cutGrid.position.set(9, 0.022, 9);
  const cutGridMat = cutGrid.material as THREE.LineBasicMaterial;
  cutGridMat.transparent = true;
  cutGridMat.opacity = 0;
  cutGridMat.depthWrite = false;
  cutGridMat.toneMapped = false;
  cutGridMat.fog = false;
  cutGrid.renderOrder = 2;
  cutawayOverlay.add(cutGrid);
  const cutFrameMat = new THREE.MeshBasicMaterial({
    color: '#FF4D00',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const cutFrameGeoX = new THREE.BoxGeometry(18.4, 0.012, 0.06);
  const cutFrameGeoZ = new THREE.BoxGeometry(0.06, 0.012, 18.4);
  for (const [fx, fz, fg] of [
    [9, 0.3, cutFrameGeoX],
    [9, 17.7, cutFrameGeoX],
    [0.3, 9, cutFrameGeoZ],
    [17.7, 9, cutFrameGeoZ],
  ] as const) {
    const bar = new THREE.Mesh(fg, cutFrameMat);
    bar.position.set(fx, 0.026, fz);
    cutawayOverlay.add(bar);
  }
  cutawayOverlay.visible = false;
  scene.add(cutawayOverlay);

  // ---- Before/after ghost heat halo: persistent additive floor plane (y = 0.0135) ----
  // Lives outside floorGroup/riseGroup so clearRoot() never disposes it and the stored
  // baseline survives Apply Fix rebuilds; hidden whenever ghost amount is 0.
  const ghostHeat = createFloorHeatmapMaterial();
  const ghostUniforms = ghostHeat.uniforms;
  ghostUniforms.uAlpha.value = 0;
  ghostUniforms.uCount.value = 0;
  ghostUniforms.uLens.value = 1;
  const ghostGeo = new THREE.PlaneGeometry(MAP - 0.2, MAP - 0.2);
  const ghostMesh = new THREE.Mesh(ghostGeo, ghostHeat.material);
  ghostMesh.rotation.x = -Math.PI / 2;
  ghostMesh.position.set(9, 0.0135, 9);
  ghostMesh.renderOrder = 1;
  ghostMesh.userData.noPick = true;
  ghostMesh.visible = false;
  scene.add(ghostMesh);

  // HTML labels live in the stage container above the canvas.
  const labelHost = opts.labelHost ?? canvas.parentElement;
  let labelLayer: HTMLDivElement | null = null;
  if (labelHost) {
    ensureLabelStyle();
    labelLayer = document.createElement('div');
    labelLayer.className = 'tw-labels';
    labelHost.appendChild(labelLayer);
  }

  // ------------------------------------------------------------------ state --
  let cartridge: Cartridge | null = null;
  let gridMap: number[][] = [];
  let lens: LensMode = 'risk';
  let thermalLens = false;
  let railVisible = true;
  let labelsVisible = true;
  let t = 0;
  let playing = false;
  let speedMult = 1;
  let followRail = true;
  let focusId: number | null = null;
  let view: TwinView = 'diorama';
  let shot: CameraShot = 'hero';
  let walkMode: 'rail' | 'free' = 'rail';
  let freeMoving = false;
  const free = { x: 8.5, y: 8.5, yaw: 0, pitch: 0 };

  let walkCeiling: THREE.Group | null = null;
  let dimensionsGroup: THREE.Object3D | null = null;
  let craneRig: BridgeCraneRig | null = null;
  let prodLine: ProductionLineVisuals | null = null;
  let railVis: RailVisuals | null = null;
  let beaconVis: BeaconVisuals | null = null;
  let steamSystem: SteamPlumeSystem | null = null;
  let heatmapUniforms: FloorHeatmapUniforms | null = null;
  let ghostAmount = 0;
  let ghostBase: GhostSnapshot | null = null;
  let ghostBaseSig: string | null = null;
  let beaconBaseY = 2.4;
  const recs = new Map<number, MachineRec>();
  let recList: MachineRec[] = [];
  let recGroups: THREE.Object3D[] = [];
  let labelOrder: MachineRec[] = [];
  let assetById = new Map<number, Asset>();

  // Orbit pose + shot transition state.
  const orb: OrbitPose = {
    theta: ORB_HOME.theta,
    elev: ORB_HOME.elev,
    radius: ORB_HOME.radius,
    cx: ORB_HOME.cx,
    cz: ORB_HOME.cz,
    ty: HERO_TARGET_Y,
    fov: FOV_DIORAMA,
  };
  const targetPose: OrbitPose = { ...orb };
  const fromPose: OrbitPose = { ...orb };
  const trans = { active: false, elapsed: 0, dur: 0.9, arc: ARC_DIORAMA };

  // Hero manual orbit controls (persist across shots).
  let heroTheta = ORB_HOME.theta;
  let heroElev = ORB_HOME.elev;
  let heroRadius = ORB_HOME.radius;

  // Bottleneck framing controls.
  let bnId: number | null = null;
  let bnBearing = 0;
  let bnBaseRadius = 8;
  let bnTy = 1.0;
  let bnThetaOff = 0;
  let bnElevOff = 0;
  let bnRadiusMul = 1;

  // Cutaway framing controls.
  let cutTheta = CUTAWAY_POSE.theta;
  let cutElev = CUTAWAY_POSE.elev;
  let cutRadius = CUTAWAY_POSE.radius;

  const camCur = new THREE.Vector3();
  const tgtCur = new THREE.Vector3(ORB_HOME.cx, HERO_TARGET_Y, ORB_HOME.cz);
  {
    const ce0 = Math.cos(ORB_HOME.elev);
    const se0 = Math.sin(ORB_HOME.elev);
    camCur.set(
      ORB_HOME.cx + ORB_HOME.radius * ce0 * Math.cos(ORB_HOME.theta),
      HERO_TARGET_Y + ORB_HOME.radius * se0,
      ORB_HOME.cz + ORB_HOME.radius * ce0 * Math.sin(ORB_HOME.theta),
    );
  }
  const desPos = new THREE.Vector3();
  const desTgt = new THREE.Vector3();
  let fovCur = FOV_DIORAMA;
  const viewBlend = {
    active: false,
    elapsed: 0,
    dur: SHOT_DUR.walk,
    arc: ARC_VIEW,
    fromPos: new THREE.Vector3(),
    fromTgt: new THREE.Vector3(),
    fromFov: FOV_DIORAMA,
  };
  let lastOrbitInteract = -10;
  let lastSig = '';
  let introPlayed = false;

  // Explode / cutaway state.
  let explodeCur = 0;
  let explodeTarget = 0;
  let lastExplodeApplied = -1;
  const explodeAnim = { active: false, from: 0, elapsed: 0, dur: 0.8 };
  let roofGroups: Array<{ obj: THREE.Object3D; baseY: number; baseVisible: boolean }> = [];
  const roofLift = { active: false, elapsed: 0 };

  // Rise / paper / scan state.
  let riseActive = false;
  let riseElapsed = 0;
  const paperFade = { active: false, elapsed: 0, dur: RISE_DURATION };
  const scanState = { active: false, elapsed: 0, dur: 0.45 };

  // Build reveal (P3.7) state — a wall-clock rAF timeline over the existing scene.
  const reveal = {
    active: false,
    t0: -1,
    durMs: BUILD_REVEAL_DEFAULT_MS,
    onDone: null as (() => void) | null,
    targetId: null as number | null,
    w: null as BuildRevealWeights | null,
    tiles: null as THREE.InstancedMesh | null,
    tileOrder: null as Float32Array | null,
    tilePos: null as Float32Array | null,
    tilesDone: false,
    floorSlab: null as THREE.Mesh | null,
    floorSlabVisible: true,
    heatmap: null as THREE.Mesh | null,
    heatmapVisible: true,
    machines: [] as Array<{ rec: MachineRec; scaleY: number; posY: number; order: number }>,
    rail: [] as Array<{
      obj: THREE.Object3D;
      kind: 'tube' | 'inst' | 'dock' | 'fx';
      indexCount: number;
      drawStart: number;
      count: number;
      visible: boolean;
    }>,
    startPose: null as OrbitPose | null,
    heroPose: null as OrbitPose | null,
    targetPose: null as OrbitPose | null,
    snap: null as { orb: OrbitPose; shot: CameraShot; focusId: number | null } | null,
    head: null as THREE.Mesh | null,
    coneBase: 0.055,
    prodLineScaleY: null as number | null,
  };
  let floorSlabMesh: THREE.Mesh | null = null;
  let heatmapMesh: THREE.Mesh | null = null;
  let skipPickThisClick = false;
  const revealMat = new THREE.Matrix4();
  const revealPos = new THREE.Vector3();
  const revealQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  const revealScale = new THREE.Vector3();
  const revealPose: OrbitPose = { theta: 0, elev: 0.3, radius: 15, cx: 9, cz: 9, ty: 1, fov: FOV_DIORAMA };

  // Smoothed per-machine thermal state so Apply Fix cools visibly over ~1s.
  const visMap = new Map<number, VisState>();
  const steamSent = new Map<number, { heat: number; hot: boolean }>();
  const labelSig = new Map<number, string>();
  let burnIgnite = 0;

  // Hoisted color/scratch objects (no per-frame allocations).
  const tmpCol = new THREE.Color();
  const burnOrange = new THREE.Color('#FF4D00');
  const offlineGrey = new THREE.Color('#4A4A50');
  const ledOkCol = new THREE.Color('#3DDC97');
  const ledAmberCol = new THREE.Color('#FFB020');
  const ledDangerCol = new THREE.Color('#FF3B1F');
  const ledOffCol = new THREE.Color('#4A4A50');
  const ledColdCol = new THREE.Color('#6E93B8');
  const projV = new THREE.Vector3();
  const curvePt = new THREE.Vector3();
  const curveTan = new THREE.Vector3();
  const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];

  function clearRoot(): void {
    if (reveal.active) cancelBuildReveal();
    floorSlabMesh = null;
    heatmapMesh = null;
    if (steamSystem) {
      riseGroup.remove(steamSystem.points);
      steamSystem.dispose();
      steamSystem = null;
    }
    const disposeGroupChildren = (grp: THREE.Group) => {
      for (const child of [...grp.children]) {
        child.traverse((obj) => {
          const anyObj = obj as THREE.Mesh & {
            material?: THREE.Material | THREE.Material[];
            geometry?: THREE.BufferGeometry;
          };
          // THREE.Sprite shares one module-level geometry — never dispose it.
          const isSprite = (obj as THREE.Sprite).isSprite === true;
          if (!isSprite && anyObj.geometry && !geoPool.has(anyObj.geometry)) {
            anyObj.geometry.dispose();
          }
          const mats = Array.isArray(anyObj.material) ? anyObj.material : anyObj.material ? [anyObj.material] : [];
          for (const m of mats) {
            if (!sharedMatSet.has(m)) {
              const mm = m as THREE.Material & { map?: THREE.Texture | null; roughnessMap?: THREE.Texture | null };
              if (mm.map && mm.map !== contactTex && !sharedTexSet.has(mm.map)) mm.map.dispose();
              if (mm.roughnessMap && !sharedTexSet.has(mm.roughnessMap)) mm.roughnessMap.dispose();
              m.dispose();
            }
          }
        });
        grp.remove(child);
      }
    };
    disposeGroupChildren(floorGroup);
    disposeGroupChildren(riseGroup);
    geoPool.dispose();
    geoPool = new GeoPool();

    if (labelLayer) labelLayer.innerHTML = '';
    recs.clear();
    recList = [];
    recGroups = [];
    labelOrder = [];
    roofGroups = [];
    roofLift.active = false;
    walkCeiling = null;
    dimensionsGroup = null;
    craneRig = null;
    prodLine = null;
    railVis = null;
    beaconVis = null;
    heatmapUniforms = null;
    steamSent.clear();
    labelSig.clear();
    lastExplodeApplied = -1;
  }

  function maxBurnOfAssets(): number {
    return cartridge ? Math.max(0, ...cartridge.assets.map((a) => a.burn)) : 0;
  }

  // ------------------------------------------------------- ghost heat halo --
  /** Snapshot the exact per-node values just written to the main heatmap uniforms. */
  function captureGhostBaseline(): void {
    if (!heatmapUniforms) {
      ghostBase = null;
      return;
    }
    const u = heatmapUniforms;
    const count = Math.min(MAX_HEAT_NODES, Math.max(0, Math.floor(u.uCount.value)));
    const nodes: GhostNode[] = [];
    for (let i = 0; i < count; i++) {
      const p = u.uMachinePos.value[i];
      const c = u.uMachineColor.value[i];
      nodes.push({ x: p.x, z: p.y, heat: u.uMachineHeat.value[i], r: c.x, g: c.y, b: c.z });
    }
    ghostBase = { nodes, maxBurn: maxBurnOfAssets() };
  }

  /** Push the stored baseline snapshot into the ghost plane uniforms (no allocations). */
  function syncGhost(): void {
    const snap = ghostBase;
    const n = snap ? Math.min(MAX_HEAT_NODES, snap.nodes.length) : 0;
    const visible = ghostAmount > 0.001 && n > 0;
    if (snap) {
      for (let i = 0; i < n; i++) {
        const nd = snap.nodes[i];
        ghostUniforms.uMachinePos.value[i].set(nd.x, nd.z);
        ghostUniforms.uMachineHeat.value[i] = nd.heat;
        ghostUniforms.uMachineColor.value[i].set(nd.r, nd.g, nd.b);
      }
    }
    ghostUniforms.uCount.value = visible ? n : 0;
    ghostUniforms.uLens.value = 1;
    ghostUniforms.uFocusedIdx.value = -1;
    ghostUniforms.uAlpha.value = ghostAmount * GHOST_ALPHA;
    ghostUniforms.uTime.value = clock;
    ghostMesh.visible = visible;
  }

  function setGhost(amount: number): void {
    ghostAmount = clamp(amount, 0, 1);
    syncGhost();
  }

  function worstAssetId(): number | null {
    if (!cartridge) return null;
    let bestAct: Asset | null = null;
    let bestAny: Asset | null = null;
    for (const a of cartridge.assets) {
      if (!recs.has(a.id)) continue;
      if (!bestAny || a.burn > bestAny.burn || (a.burn === bestAny.burn && a.risk > bestAny.risk)) bestAny = a;
      if (a.active && (!bestAct || a.burn > bestAct.burn || (a.burn === bestAct.burn && a.risk > bestAct.risk))) bestAct = a;
    }
    return (bestAct ?? bestAny)?.id ?? null;
  }

  function rebuildLabelOrder(): void {
    labelOrder = [...recList].sort((a, b) => {
      const fa = a.id === focusId ? 0 : 1;
      const fb = b.id === focusId ? 0 : 1;
      if (fa !== fb) return fa - fb;
      const ra = a.rank === 1 ? 0 : 1;
      const rb = b.rank === 1 ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return (a.rank ?? 99) - (b.rank ?? 99) || a.id - b.id;
    });
  }

  function updateMachineColors(): void {
    if (!cartridge) return;
    const maxBurn = maxBurnOfAssets();
    const lensCode = lens === 'natural' ? 0 : lens === 'risk' ? 1 : 2;
    const useThermal = lens === 'burn' && thermalLens;
    const wid = worstAssetId();
    let heatIdx = 0;
    let focusedHeatIdx = -1;

    for (const rec of recList) {
      const a = assetById.get(rec.id);
      const v = visMap.get(rec.id);
      const activeNum = v ? v.active : a && a.active ? 1 : 0;
      const active = activeNum > 0.5;
      const risk = v ? v.risk : a ? a.risk : 0;
      const burn = v ? v.burn : a ? a.burn : 0;
      const temp = v ? v.temp : a ? a.temp : 25;
      const isBn = a != null && (a.id === focusId || a.rank === 1 || (focusId == null && a.id === wid));

      let rgb: RGB = [184, 182, 176];
      if (useThermal) {
        rgb = active ? thermalColor(burn, maxBurn) : thermalColor(0, 1);
      } else if (a) {
        rgb = colorForAsset({ risk, burn, active: active ? 1 : 0, kind: a.kind }, lens, maxBurn);
      }
      toColor(rgb, tmpCol);
      // Burn lens ignites the bottleneck toward signal orange.
      if (!useThermal && active && lens === 'burn' && isBn) tmpCol.lerp(burnOrange, 0.85 * burnIgnite);

      // Status strip / accent: painted signal orange with a restrained self-lit lift
      // (no neon wash; the burn lens adds a little more glow on the bottleneck only).
      rec.statusMat.emissive.copy(tmpCol);
      rec.statusMat.emissiveIntensity = active ? 0.3 + (lens === 'burn' && isBn ? burnIgnite * 0.3 : 0) : 0.04;
      rec.accentMat.color.copy(tmpCol);

      const ledCol = !active
        ? ledOffCol
        : risk >= 65
          ? ledDangerCol
          : risk >= 45
            ? ledAmberCol
            : a?.kind === 'cool'
              ? ledColdCol
              : ledOkCol;
      for (const led of rec.leds) led.mat.emissive.copy(ledCol);

      if (a) {
        rec.active = a.active === 1;
        const baseSpeed = rec.active ? clamp(0.35 + (a.load / 100) * 1.45, 0.25, 2.0) : 0;
        // Fault-state stutter: high-risk / overheating machines run slow with periodic dips.
        const faulty = risk >= 65 || temp >= 72;
        rec.speedFactor = baseSpeed * (faulty ? 0.55 + 0.45 * (Math.sin(clock * 9.7 + rec.id * 2.1) > -0.25 ? 1 : 0.12) : 1);
        rec.heatFactor = v ? v.heatFactor : 0;
        const hot = active && (temp >= 68 || risk >= 65);
        for (const cm of rec.coilMats) {
          if (!active) {
            cm.emissiveIntensity = 0.04;
          } else {
            cm.emissive.copy(!useThermal && (hot || (lens === 'burn' && isBn)) ? burnOrange : tmpCol);
            cm.emissiveIntensity = (hot ? 0.68 : 0.44) + (lens === 'burn' && isBn ? burnIgnite * 0.22 : 0);
          }
        }
        rec.panelMat.emissive.copy(active ? tmpCol : offlineGrey);
        rec.panelMat.emissiveIntensity = active ? 0.16 : 0.03;

        if (steamSystem) {
          const steamHeat = active && temp >= 45 ? clamp((temp - 35) / 65, 0.15, 1.25) : 0;
          const steamHot = temp >= 65;
          const prev = steamSent.get(rec.id);
          if (!prev || Math.abs(prev.heat - steamHeat) > 0.012 || prev.hot !== steamHot) {
            steamSystem.setSourceHeat(rec.id, steamHeat, steamHot);
            steamSent.set(rec.id, { heat: steamHeat, hot: steamHot });
          }
        }

        // Feed unified continuous 2D Gaussian/RBF GLSL floor heatmap.
        if (heatmapUniforms && heatIdx < MAX_HEAT_NODES) {
          heatmapUniforms.uMachinePos.value[heatIdx].set(rec.cx, rec.cz);
          let heatVal = !active
            ? 0
            : lensCode === 2 && maxBurn > 0
              ? clamp(0.25 + (burn / maxBurn) * 0.75, 0.15, 1.0)
              : clamp(0.2 + (risk / 100) * 0.8, 0.15, 1.0);
          if (active && lensCode === 2 && isBn) heatVal = Math.max(heatVal, 1.0);
          heatmapUniforms.uMachineHeat.value[heatIdx] = heatVal;
          heatmapUniforms.uMachineColor.value[heatIdx].set(tmpCol.r, tmpCol.g, tmpCol.b);
          if (rec.id === focusId) focusedHeatIdx = heatIdx;
          heatIdx++;
        }

        const label = rec.label;
        if (label) {
          const acc = rgbCss(riskColor(a.risk));
          const riskTxt = `${Math.round(a.risk)}% risk`;
          const burnTxt = a.active ? `NPR ${Math.round(a.burn).toLocaleString('en-US')}/hr` : 'offline';
          const sig = `${acc}|${riskTxt}|${burnTxt}|${a.active}`;
          if (labelSig.get(rec.id) !== sig) {
            labelSig.set(rec.id, sig);
            label.style.setProperty('--acc', acc);
            label.classList.toggle('offline', !a.active);
            const riskEl = label.querySelector('.tl-risk');
            if (riskEl) riskEl.textContent = riskTxt;
            const burnEl = label.querySelector('.tl-burn');
            if (burnEl) burnEl.textContent = burnTxt;
          }
        }
      }
    }

    if (heatmapUniforms) {
      heatmapUniforms.uCount.value = heatIdx;
      heatmapUniforms.uLens.value = useThermal ? 3 : lensCode;
      heatmapUniforms.uFocusedIdx.value = focusedHeatIdx;
    }
  }

  function buildSteam(c: Cartridge): void {
    if (reduceMotion) return;
    const sources: SteamSource[] = [];
    for (const a of c.assets) {
      const rec = recs.get(a.id);
      if (!rec) continue;
      // Start from the smoothed thermal state so Apply Fix cools plumes over ~1s.
      const v = visMap.get(a.id);
      const active = v ? v.active > 0.5 : a.active === 1;
      const temp = v ? v.temp : a.temp;
      sources.push({
        assetId: a.id,
        x: rec.cx,
        y: rec.h + 0.15,
        z: rec.cz,
        w: rec.w,
        d: rec.d,
        heat: active && temp >= 45 ? clamp((temp - 35) / 65, 0.15, 1.25) : 0,
        isHot: temp >= 65,
      });
    }
    if (!sources.length) return;
    steamSystem = createSteamPlumeSystem(sources, 26);
    steamSent.clear();
    riseGroup.add(steamSystem.points);
  }

  function markFocusedLabel(): void {
    for (const rec of recList) {
      if (rec.label) rec.label.classList.toggle('focused', rec.id === focusId);
    }
    rebuildLabelOrder();
    updateMachineColors();
  }

  function placeBeacon(): void {
    if (!beaconVis) return;
    let targetRec: MachineRec | undefined;
    if (focusId != null) targetRec = recs.get(focusId);
    if (!targetRec) {
      const wid = worstAssetId();
      if (wid != null) targetRec = recs.get(wid);
    }
    if (!targetRec) {
      beaconVis.group.visible = false;
      return;
    }
    beaconVis.group.visible = true;
    beaconBaseY = targetRec.h + 0.9;
    beaconVis.group.position.set(targetRec.cx, beaconBaseY, targetRec.cz);
    const focused = focusId != null;
    const col = '#FF5A1F';
    const coneCol = focused ? '#FFD9BC' : '#EAF0F8';
    beaconVis.octaMat.color.set(col);
    beaconVis.octaMat.emissive.set(col);
    beaconVis.octaMat.emissiveIntensity = focused ? 1.15 : 0.95;
    beaconVis.ringAMat.color.set(col);
    beaconVis.ringAMat.emissive.set(col);
    beaconVis.ringBMat.color.set('#FFB03A');
    beaconVis.ringBMat.emissive.set('#FFB03A');
    beaconVis.coneUniforms.uColor.value.set(coneCol);
    const tight = lens === 'burn' ? 0.78 : 1;
    beaconVis.coneMesh.scale.set(tight, 1, tight);
    beaconVis.coneUniforms.uIntensity.value = (view === 'walk' ? 0.03 : 0.055) * (lens === 'burn' ? 1.25 : 1);
    beaconVis.coneMesh.position.y = -(beaconBaseY * 0.5) + 1.25;
  }

  // ------------------------------------------------------- rise / scan / fx --
  function armMachineRise(): void {
    let maxDist = 0.001;
    for (const rec of recList) {
      const d = Math.hypot(rec.cx - 9, rec.cz - 9);
      if (d > maxDist) maxDist = d;
    }
    for (const rec of recList) {
      const d = Math.hypot(rec.cx - 9, rec.cz - 9);
      rec.born = clock + RISE_STAGGER * clamp(d / maxDist, 0, 1);
      rec.group.scale.y = 0.04;
    }
  }

  function riseScale(rec: MachineRec): number {
    if (rec.born === undefined) return 1;
    const p = (clock - rec.born) / RISE_MACHINE_DUR;
    if (p >= 1) {
      rec.born = undefined;
      return 1;
    }
    if (p <= 0) return 0.04;
    return 0.04 + 0.96 * easeOutCubic(p);
  }

  function startScan(durSec: number): void {
    if (reduceMotion) {
      scanState.active = false;
      scanBand.visible = false;
      return;
    }
    scanState.active = true;
    scanState.elapsed = 0;
    scanState.dur = Math.max(0.05, durSec);
    scanBand.visible = true;
    scanBand.position.y = 0.02;
    scanBarMat.opacity = 0.92;
    scanFillMat.opacity = 0.06;
  }

  function playScanSweep(durationMs?: number): void {
    startScan(clamp(durationMs ?? SCAN_DEFAULT_MS, 40, 20000) / 1000);
  }

  function collectRoofGroups(): void {
    roofGroups = [];
    const recSet = new Set<THREE.Object3D>(recGroups);
    const skip = new Set<THREE.Object3D>();
    if (walkCeiling) skip.add(walkCeiling);
    if (craneRig) skip.add(craneRig.group);
    const hasPoints = (o: THREE.Object3D): boolean => {
      let found = false;
      o.traverse((c) => {
        if ((c as THREE.Points).isPoints) found = true;
      });
      return found;
    };
    const isRoofLike = (o: THREE.Object3D): boolean => {
      if (typeof o.userData?.riseLift === 'number' || typeof o.userData?.explodeLift === 'number' || o.userData?.roof === true) {
        return true;
      }
      if (/truss|roof|highbay|high[-_ ]?bay|rafter|pendant.?lamp|ceiling/i.test(o.name)) return true;
      // hero-architecture attaches the steel structure (trusses, lamps, catwalks + dust motes) as an
      // unnamed group inside buildIndustrialBays; the only Points cloud in riseGroup identifies it.
      return o.parent === riseGroup && (o as THREE.Group).isGroup === true && !recSet.has(o) && hasPoints(o);
    };
    const visit = (parent: THREE.Object3D): void => {
      for (const child of parent.children) {
        if (skip.has(child) || recSet.has(child)) continue;
        if (isRoofLike(child)) {
          roofGroups.push({ obj: child, baseY: child.position.y, baseVisible: child.visible });
          continue;
        }
        visit(child);
      }
    };
    visit(riseGroup);
  }

  function restoreRoofGroups(): void {
    for (const rg of roofGroups) {
      rg.obj.position.y = rg.baseY;
      rg.obj.visible = rg.baseVisible;
    }
  }

  function startRoofLift(): void {
    if (reduceMotion || !roofGroups.length) {
      restoreRoofGroups();
      roofLift.active = false;
      return;
    }
    roofLift.active = true;
    roofLift.elapsed = 0;
    for (const rg of roofGroups) {
      rg.obj.visible = false;
      rg.obj.position.y = rg.baseY - ROOF_LIFT_HEIGHT;
    }
  }

  function playRiseAnimation(): void {
    if (reveal.active) cancelBuildReveal();
    if (reduceMotion) {
      riseActive = false;
      riseGroup.scale.y = 1;
      for (const rec of recList) {
        rec.born = undefined;
        rec.group.scale.y = 1;
      }
      paperFade.active = false;
      paperMesh.visible = false;
      paperMat.opacity = 0;
      scanState.active = false;
      scanBand.visible = false;
      roofLift.active = false;
      restoreRoofGroups();
      return;
    }
    riseActive = true;
    riseElapsed = 0;
    riseGroup.scale.y = 0.04;
    armMachineRise();
    paperMesh.visible = true;
    paperMat.opacity = 1;
    paperFade.active = true;
    paperFade.elapsed = 0;
    paperFade.dur = RISE_DURATION;
    startScan(0.45);
    startRoofLift();
    // Storyboard beat: hero orbit eases from top-down to establishing 3/4 over 1200ms.
    if (view === 'diorama' && shot === 'hero') {
      orb.theta = heroTheta - 0.35;
      orb.elev = 1.15;
      orb.radius = 23;
      orb.cx = ORB_HOME.cx;
      orb.cz = ORB_HOME.cz;
      orb.ty = HERO_TARGET_Y;
      orb.fov = FOV_DIORAMA;
      startTransition(1.2, ARC_DIORAMA);
    }
  }

  // ------------------------------------------------------ P3.7 build reveal --
  function callRevealDone(cb: (() => void) | null | undefined): void {
    if (!cb) return;
    try {
      cb();
    } catch {
      /* a caller callback must never break the twin */
    }
  }

  function revealDataset(state: 'playing' | 'done' | null): void {
    try {
      if (state) canvas.dataset.buildReveal = state;
      else delete canvas.dataset.buildReveal;
    } catch {
      /* dataset is best-effort */
    }
  }

  /** Lazily build the 16×16 floor-tile overlay used by the reveal (persistent, hidden when idle). */
  function ensureRevealTiles(): THREE.InstancedMesh | null {
    if (reveal.tiles) return reveal.tiles;
    try {
      const n = GRID * GRID;
      const cell = MAP / GRID;
      const geo = new THREE.PlaneGeometry(cell - 0.07, cell - 0.07);
      const mat = new THREE.MeshStandardMaterial({
        color: '#35322F',
        roughness: 0.7,
        metalness: 0.12,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, n);
      mesh.name = 'build-reveal-tiles';
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.userData.noPick = true;
      mesh.renderOrder = 0;
      const order = new Float32Array(n);
      const pos = new Float32Array(n * 3);
      for (let gy = 0; gy < GRID; gy++) {
        for (let gx = 0; gx < GRID; gx++) {
          const i = gy * GRID + gx;
          pos[i * 3] = (gx + 0.5) * cell;
          pos[i * 3 + 1] = 0.008;
          pos[i * 3 + 2] = (gy + 0.5) * cell;
          revealMat.compose(
            revealPos.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]),
            revealQuat,
            revealScale.set(0.0001, 0.0001, 0.0001),
          );
          mesh.setMatrixAt(i, revealMat);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      scene.add(mesh);
      reveal.tiles = mesh;
      reveal.tileOrder = order;
      reveal.tilePos = pos;
      return mesh;
    } catch {
      return null;
    }
  }

  /** Lazily build the glowing "draw head" that leads the rail path while it draws itself. */
  function ensureRevealHead(): THREE.Mesh | null {
    if (reveal.head) return reveal.head;
    try {
      const mat = new THREE.MeshStandardMaterial({
        color: '#FF5A1F',
        emissive: new THREE.Color('#FF5A1F'),
        emissiveIntensity: 3.4,
        roughness: 0.35,
        metalness: 0.15,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.14), mat);
      mesh.name = 'build-reveal-rail-head';
      mesh.visible = false;
      mesh.userData.noPick = true;
      scene.add(mesh);
      reveal.head = mesh;
      return mesh;
    } catch {
      return null;
    }
  }

  function snapshotRevealRail(): void {
    reveal.rail = [];
    if (!railVis) return;
    const cartSet = new Set<THREE.Object3D>(railVis.carts.map((c) => c.g));
    for (const child of railVis.group.children) {
      const inst = child as THREE.InstancedMesh;
      const mesh = child as THREE.Mesh;
      if (inst.isInstancedMesh) {
        reveal.rail.push({
          obj: child,
          kind: 'inst',
          indexCount: 0,
          drawStart: 0,
          count: inst.count,
          visible: child.visible,
        });
      } else if (mesh.isMesh && mesh.geometry && mesh.geometry.type === 'TubeGeometry' && mesh.geometry.index) {
        const g = mesh.geometry;
        const idx = mesh.geometry.index;
        const dr = g.drawRange;
        reveal.rail.push({
          obj: child,
          kind: 'tube',
          indexCount: Number.isFinite(dr.count) ? Math.min(dr.count, idx.count) : idx.count,
          drawStart: dr.start,
          count: 0,
          visible: child.visible,
        });
      } else {
        const isDock = (child as THREE.Group).isGroup === true && !cartSet.has(child);
        reveal.rail.push({
          obj: child,
          kind: isDock ? 'dock' : 'fx',
          indexCount: 0,
          drawStart: 0,
          count: 0,
          visible: child.visible,
        });
      }
    }
  }

  /** Restore every transform/opacity/draw-range touched by the reveal to its pre-reveal value. */
  function restoreRevealScene(): void {
    if (post) post.setFast(false);
    reveal.tilesDone = false;
    if (reveal.tiles) {
      reveal.tiles.visible = false;
      (reveal.tiles.material as THREE.MeshStandardMaterial).opacity = 1;
    }
    if (reveal.floorSlab) reveal.floorSlab.visible = reveal.floorSlabVisible;
    if (reveal.heatmap) reveal.heatmap.visible = reveal.heatmapVisible;
    for (const ms of reveal.machines) {
      ms.rec.born = undefined;
      ms.rec.group.scale.y = ms.scaleY;
      ms.rec.group.position.y = ms.posY;
    }
    for (const rc of reveal.rail) {
      if (rc.kind === 'tube') {
        const g = (rc.obj as THREE.Mesh).geometry;
        if (g) g.setDrawRange(rc.drawStart, rc.indexCount);
      } else if (rc.kind === 'inst') {
        (rc.obj as THREE.InstancedMesh).count = rc.count;
      }
      rc.obj.visible = rc.visible;
    }
    if (beaconVis) {
      beaconVis.octaMat.emissiveIntensity = focusId != null ? 1.15 : 0.95;
      beaconVis.ringAMat.emissiveIntensity = 0.7;
      if (beaconVis.group.children[1]) beaconVis.group.children[1].scale.setScalar(1);
      beaconVis.coneUniforms.uIntensity.value = reveal.coneBase;
      placeBeacon();
    }
    if (reveal.head) reveal.head.visible = false;
    if (prodLine && reveal.prodLineScaleY != null) {
      prodLine.group.scale.y = reveal.prodLineScaleY;
      reveal.prodLineScaleY = null;
    }
    reveal.machines = [];
    reveal.rail = [];
    reveal.floorSlab = null;
    reveal.heatmap = null;
    reveal.startPose = null;
    reveal.heroPose = null;
    reveal.targetPose = null;
    reveal.w = null;
  }

  /** Per-frame scene application: tiles sweep, machines rise, rail draws. */
  function applyRevealScene(w: BuildRevealWeights): void {
    const tiles = reveal.tiles;
    const order = reveal.tileOrder;
    const pos = reveal.tilePos;
    // Cross-fade back to the real slab + heatmap during the final dolly (camera 82%→100%).
    const tileFade = 1 - clamp((w.camera - 0.82) / 0.18, 0, 1);
    if (tiles && order && pos) {
      const mat = tiles.material as THREE.MeshStandardMaterial;
      mat.opacity = clamp(w.tiles * 1.25, 0, 1) * tileFade;
      tiles.visible = w.tiles > 0 && tileFade > 0.001;
      // Once every tile has landed (w.tiles = 1 at 40% of the timeline) the instance
      // matrices never change again — skip the 256-matrix update for the rest of the run.
      if (!reveal.tilesDone) {
        for (let i = 0; i < order.length; i++) {
          const local = buildRevealStagger(w.tiles, order[i], 0.55);
          const s = local <= 0 ? 0.0001 : easeOutCubic(local);
          revealMat.compose(
            // Tiles land onto the slab from a small height instead of only growing in place.
            revealPos.set(pos[i * 3], pos[i * 3 + 1] + (1 - s) * 0.42, pos[i * 3 + 2]),
            revealQuat,
            revealScale.set(s, s, s),
          );
          tiles.setMatrixAt(i, revealMat);
        }
        tiles.instanceMatrix.needsUpdate = true;
        if (w.tiles >= 1) reveal.tilesDone = true;
      }
    }
    const slabOn = w.camera >= 0.82;
    if (reveal.floorSlab) reveal.floorSlab.visible = reveal.floorSlabVisible && slabOn;
    if (reveal.heatmap) reveal.heatmap.visible = reveal.heatmapVisible && slabOn;
    for (const ms of reveal.machines) {
      const local = buildRevealStagger(w.machines, ms.order, 0.5);
      // Rise with a small overshoot that settles to exactly 1, while dropping into place.
      ms.rec.group.scale.y = Math.max(0.04, easeOutBackSoft(local));
      ms.rec.group.position.y = ms.posY + (1 - easeOutCubic(local)) * 0.7;
    }
    // The inter-machine production line grows with the machines instead of bridging nothing.
    if (prodLine && reveal.prodLineScaleY != null) {
      prodLine.group.scale.y = Math.max(0.04, easeOutBackSoft(buildRevealStagger(w.machines, 0.35, 0.5)));
    }
    if (reveal.rail.length) {
      const e = easeOutCubic(w.rail);
      for (const rc of reveal.rail) {
        if (rc.kind === 'tube') {
          const g = (rc.obj as THREE.Mesh).geometry;
          if (g) g.setDrawRange(rc.drawStart, Math.floor(rc.indexCount * e));
        } else if (rc.kind === 'inst') {
          (rc.obj as THREE.InstancedMesh).count = Math.floor(rc.count * e);
        } else if (rc.kind === 'dock') {
          rc.obj.visible = rc.visible && w.rail >= 0.45;
        } else {
          rc.obj.visible = rc.visible && w.rail >= 0.999;
        }
      }
    }
    const head = reveal.head;
    if (head) {
      const show = railVisible && !!cartridge && cartridge.rail.length >= 2 && w.rail > 0.004 && w.rail < 0.996;
      head.visible = show;
      if (show) {
        const rp = railPointAt(w.rail * 100);
        head.position.set(rp.x, 0.06, rp.y);
        head.rotation.y = -rp.yaw;
        head.scale.setScalar(1 + 0.35 * Math.sin(clock * 26));
      }
    }
  }

  /** Per-frame camera path: build view → hero pose (0–70%) → dolly to affected machine (70–100%). */
  function applyRevealCamera(w: BuildRevealWeights): void {
    const s = reveal.startPose;
    const h = reveal.heroPose;
    const t = reveal.targetPose;
    if (!s || !h || !t) return;
    const pose = revealPose;
    const e0 = easeInOutCubic(clamp(w.progress / 0.7, 0, 1));
    pose.theta = s.theta + (h.theta - s.theta) * e0;
    pose.elev = s.elev + (h.elev - s.elev) * e0;
    pose.radius = s.radius + (h.radius - s.radius) * e0;
    pose.cx = h.cx;
    pose.cz = h.cz;
    pose.ty = s.ty + (h.ty - s.ty) * e0;
    pose.fov = h.fov;
    if (w.camera > 0) {
      const e1 = easeInOutCubic(w.camera);
      // Aim at the machine ahead of the move so it stays framed (never at the bottom edge).
      const eLead = easeInOutCubic(clamp(w.camera * 1.45, 0, 1));
      const bump = 4 * w.camera * (1 - w.camera);
      pose.theta = h.theta + wrapPi(t.theta - h.theta) * e1;
      // Lift the camera mid-dolly so it clears the roof trusses before settling on the machine.
      pose.elev = clamp(h.elev + (t.elev - h.elev) * e1 + 0.05 * bump, ELEV_MIN, ELEV_MAX);
      pose.radius = h.radius + (t.radius - h.radius) * easeInOutCubic(clamp(w.camera * 1.3, 0, 1));
      pose.cx = h.cx + (t.cx - h.cx) * eLead;
      pose.cz = h.cz + (t.cz - h.cz) * eLead;
      pose.ty = h.ty + (t.ty - h.ty) * eLead + 0.3 * bump;
      pose.fov = h.fov + (t.fov - h.fov) * e1;
    }
    // Ease out of the pose the twin had before the reveal (no hard cut), over the first 8%.
    const en = reveal.snap ? reveal.snap.orb : null;
    const eIn = easeInOutCubic(clamp(w.progress / 0.08, 0, 1));
    if (en && eIn < 1) {
      orb.theta = en.theta + wrapPi(pose.theta - en.theta) * eIn;
      orb.elev = en.elev + (pose.elev - en.elev) * eIn;
      orb.radius = en.radius + (pose.radius - en.radius) * eIn;
      orb.cx = en.cx + (pose.cx - en.cx) * eIn;
      orb.cz = en.cz + (pose.cz - en.cz) * eIn;
      orb.ty = en.ty + (pose.ty - en.ty) * eIn;
      orb.fov = en.fov + (pose.fov - en.fov) * eIn;
    } else {
      copyPose(orb, pose);
    }
  }

  /** Abort a reveal because the scene is being rebuilt/removed or another command took over. */
  function cancelBuildReveal(): void {
    if (!reveal.active) return;
    const cb = reveal.onDone;
    const snap = reveal.snap;
    reveal.active = false;
    reveal.t0 = -1;
    reveal.onDone = null;
    reveal.targetId = null;
    try {
      restoreRevealScene();
      if (snap) {
        // Put the camera / shot / focus / beacon back where they were before the reveal.
        copyPose(orb, snap.orb);
        shot = snap.shot;
        focusId = snap.focusId;
        placeBeacon();
        markFocusedLabel();
      }
    } catch {
      /* best-effort restore */
    }
    revealDataset('done');
    callRevealDone(cb);
  }

  /** Finish or skip the reveal: restore the scene and land in the normal focused orbit. */
  function finishBuildReveal(): void {
    if (!reveal.active) return;
    const cb = reveal.onDone;
    const targetId = reveal.targetId;
    const snap = reveal.snap;
    reveal.active = false;
    reveal.t0 = -1;
    reveal.onDone = null;
    reveal.targetId = null;
    try {
      restoreRevealScene();
      if (targetId != null && recs.has(targetId)) {
        // Normal bottleneck orbit; emits mode so the HUD shows the machine.
        focusAsset(targetId);
      } else if (snap) {
        copyPose(orb, snap.orb);
        shot = snap.shot;
        focusId = snap.focusId;
        placeBeacon();
        markFocusedLabel();
        emitMode();
      }
    } finally {
      revealDataset('done');
      callRevealDone(cb);
    }
  }

  function stopBuildReveal(): void {
    try {
      finishBuildReveal();
    } catch {
      reveal.active = false;
      reveal.onDone = null;
    }
  }

  function playBuildReveal(opts: BuildRevealOptions = {}): void {
    try {
      if (disposed) {
        callRevealDone(opts.onDone);
        return;
      }
      // Honest no-op when there is no cartridge / no machines.
      if (!cartridge || !cartridge.assets.length || !recList.length) {
        callRevealDone(opts.onDone);
        return;
      }
      const wanted = opts.assetId;
      const targetId: number | null = resolveRevealTarget(wanted, (id) => recs.has(id), worstAssetId());
      if (targetId == null || !recs.has(targetId)) {
        callRevealDone(opts.onDone);
        return;
      }
      // Stop any in-flight reveal first (fires its onDone).
      if (reveal.active) cancelBuildReveal();
      if (reduceMotion) {
        // Jump straight to the final state; still call onDone.
        focusAsset(targetId);
        revealDataset('done');
        callRevealDone(opts.onDone);
        return;
      }
      const targetRec = recs.get(targetId)!;
      const durMs = clamp(
        Number.isFinite(opts.durationMs) ? (opts.durationMs as number) : BUILD_REVEAL_DEFAULT_MS,
        BUILD_REVEAL_MIN_MS,
        BUILD_REVEAL_MAX_MS,
      );
      const snap = { orb: { ...orb }, shot, focusId };

      // Cancel competing motion timelines so only the reveal drives the scene.
      riseActive = false;
      riseElapsed = 0;
      riseGroup.scale.y = 1;
      paperFade.active = false;
      paperMat.opacity = 0;
      paperMesh.visible = false;
      scanState.active = false;
      scanBand.visible = false;
      roofLift.active = false;
      restoreRoofGroups();
      explodeAnim.active = false;
      explodeCur = 0;
      explodeTarget = 0;
      applyExplode(true);
      trans.active = false;
      if (view !== 'diorama') setView('diorama');

      // Camera poses: high build view → hero orbit → bottleneck orbit of the affected machine.
      const startPose: OrbitPose = {
        theta: heroTheta - 0.35,
        elev: Math.min(ELEV_MAX, heroElev + 0.42),
        radius: heroRadius * 1.28,
        cx: ORB_HOME.cx,
        cz: ORB_HOME.cz,
        ty: HERO_TARGET_Y,
        fov: FOV_DIORAMA,
      };
      const heroPose: OrbitPose = {
        theta: heroTheta,
        elev: heroElev,
        radius: heroRadius,
        cx: ORB_HOME.cx,
        cz: ORB_HOME.cz,
        ty: HERO_TARGET_Y,
        fov: FOV_DIORAMA,
      };
      const bearing = Math.atan2(targetRec.cz - ORB_HOME.cz, targetRec.cx - ORB_HOME.cx);
      const targetPose: OrbitPose = {
        theta: bearing + 0.55,
        elev: BOTTLENECK_ELEV,
        radius: 5.6 + Math.max(targetRec.w, targetRec.d) * 0.62,
        cx: targetRec.cx,
        cz: targetRec.cz,
        ty: targetRec.h * 0.5,
        fov: FOV_DIORAMA,
      };

      // Floor tiles sweep in (slab + heatmap hidden while the tiles build the floor).
      const tiles = ensureRevealTiles();
      reveal.floorSlab = floorSlabMesh;
      reveal.floorSlabVisible = floorSlabMesh ? floorSlabMesh.visible : true;
      reveal.heatmap = heatmapMesh;
      reveal.heatmapVisible = heatmapMesh ? heatmapMesh.visible : true;
      if (tiles && reveal.tileOrder) {
        const order = reveal.tileOrder;
        const cell = MAP / GRID;
        let maxD = 0.001;
        for (let gy = 0; gy < GRID; gy++) {
          for (let gx = 0; gx < GRID; gx++) {
            const i = gy * GRID + gx;
            const d = Math.hypot((gx + 0.5) * cell - targetRec.cx, (gy + 0.5) * cell - targetRec.cz);
            order[i] = d;
            if (d > maxD) maxD = d;
          }
        }
        for (let i = 0; i < order.length; i++) order[i] = clamp(order[i] / maxD, 0, 1);
        tiles.visible = false;
        (tiles.material as THREE.MeshStandardMaterial).opacity = 0;
        if (floorSlabMesh) floorSlabMesh.visible = false;
        if (heatmapMesh) heatmapMesh.visible = false;
      }

      // Machines: snapshot transforms, stagger by radial distance from the affected machine.
      reveal.machines = [];
      let maxMD = 0.001;
      for (const rec of recList) {
        const d = Math.hypot(rec.cx - targetRec.cx, rec.cz - targetRec.cz);
        if (d > maxMD) maxMD = d;
      }
      for (const rec of recList) {
        const order = clamp(Math.hypot(rec.cx - targetRec.cx, rec.cz - targetRec.cz) / maxMD, 0, 1);
        const baseScaleY = rec.born !== undefined ? 1 : rec.group.scale.y;
        reveal.machines.push({ rec, scaleY: baseScaleY, posY: rec.group.position.y, order });
        rec.born = undefined;
        rec.group.scale.y = 0.04;
        rec.group.position.y = rec.group.position.y + 0.7;
      }

      // Rail: snapshot tube draw ranges / instance counts / visibilities (+ glowing draw head).
      snapshotRevealRail();
      reveal.prodLineScaleY = prodLine ? prodLine.group.scale.y : null;
      if (prodLine) prodLine.group.scale.y = 0.04;
      ensureRevealHead();
      if (reveal.head) reveal.head.visible = false;
      reveal.coneBase = beaconVis ? beaconVis.coneUniforms.uIntensity.value : 0.055;

      // Halo target + starting state.
      focusId = targetId;
      placeBeacon();
      reveal.snap = snap;
      reveal.startPose = startPose;
      reveal.heroPose = heroPose;
      reveal.targetPose = targetPose;
      reveal.targetId = targetId;
      reveal.durMs = durMs;
      reveal.t0 = -1;
      reveal.onDone = opts.onDone ?? null;
      reveal.w = buildRevealWeights(0, durMs);
      reveal.active = true;
      reveal.tilesDone = false;
      if (post) post.setFast(true);
      copyPose(orb, startPose);
      applyRevealScene(reveal.w);
      revealDataset('playing');
    } catch {
      // Never throw from the reveal path: fall back to the final focused state.
      try {
        reveal.active = false;
        reveal.onDone = null;
        restoreRevealScene();
        revealDataset('done');
      } catch {
        /* ignore */
      }
      callRevealDone(opts.onDone);
    }
  }

  // --------------------------------------------------------------- explode --
  function applyExplode(force = false): void {
    if (force || explodeCur !== lastExplodeApplied) {
      for (const rec of recList) machinesModule.setMachineExplode?.(rec, explodeCur);
      lastExplodeApplied = explodeCur;
      for (const rg of roofGroups) rg.obj.position.y = rg.baseY + explodeCur * EXPLODE_ROOF_LIFT;
      sharedMats.machineGlass.opacity = glassBase.machine + (GLASS_CUTAWAY_OPACITY - glassBase.machine) * explodeCur;
      sharedMats.wallGlass.opacity = glassBase.wall + (GLASS_CUTAWAY_OPACITY - glassBase.wall) * explodeCur;
      cutGridMat.opacity = explodeCur * 0.55;
      cutFrameMat.opacity = explodeCur * 0.8;
    }
    cutawayOverlay.visible = view === 'diorama' && explodeCur > 0.004;
  }

  function setExplodeTarget(v: number, dur: number): void {
    explodeTarget = clamp(v, 0, 1);
    if (reduceMotion || dur <= 0.001) {
      explodeAnim.active = false;
      explodeCur = explodeTarget;
      applyExplode(true);
      return;
    }
    if (Math.abs(explodeCur - explodeTarget) < 0.0005) return;
    explodeAnim.active = true;
    explodeAnim.from = explodeCur;
    explodeAnim.elapsed = 0;
    explodeAnim.dur = dur;
  }

  function setExploded(amount: number): void {
    if (reveal.active) cancelBuildReveal();
    setExplodeTarget(amount, 0.8);
  }

  // ------------------------------------------------------------- transitions --
  function aimBottleneck(id: number): boolean {
    const rec = recs.get(id);
    if (!rec) return false;
    bnId = id;
    bnBearing = Math.atan2(rec.cz - ORB_HOME.cz, rec.cx - ORB_HOME.cx);
    bnBaseRadius = 5.6 + Math.max(rec.w, rec.d) * 0.62;
    bnTy = rec.h * 0.5;
    bnThetaOff = 0;
    bnElevOff = 0;
    bnRadiusMul = 1;
    return true;
  }

  function computeTargetPose(out: OrbitPose): void {
    if (shot === 'bottleneck' && bnId != null) {
      const rec = recs.get(bnId);
      if (rec) {
        const breath = Math.sin(clock * BOTTLENECK_BREATH_RATE) * BOTTLENECK_BREATH_AMP;
        out.theta = bnBearing + 0.55 + breath + bnThetaOff;
        out.elev = clamp(BOTTLENECK_ELEV + bnElevOff, ELEV_MIN, ELEV_MAX);
        out.radius = bnBaseRadius * bnRadiusMul;
        out.cx = rec.cx;
        out.cz = rec.cz;
        out.ty = bnTy;
        out.fov = FOV_DIORAMA;
        return;
      }
    }
    if (shot === 'cutaway') {
      out.theta = cutTheta;
      out.elev = cutElev;
      out.radius = cutRadius;
      out.cx = CUTAWAY_POSE.cx;
      out.cz = CUTAWAY_POSE.cz;
      out.ty = CUTAWAY_POSE.ty;
      out.fov = FOV_CUTAWAY;
      return;
    }
    out.theta = heroTheta;
    out.elev = heroElev;
    out.radius = heroRadius;
    out.cx = ORB_HOME.cx;
    out.cz = ORB_HOME.cz;
    out.ty = HERO_TARGET_Y;
    out.fov = FOV_DIORAMA;
  }

  function snapOrbToTarget(): void {
    computeTargetPose(targetPose);
    copyPose(orb, targetPose);
  }

  function startTransition(dur: number, arc: number): void {
    if (reduceMotion || dur <= 0.001) {
      trans.active = false;
      snapOrbToTarget();
      return;
    }
    copyPose(fromPose, orb);
    trans.active = true;
    trans.elapsed = 0;
    trans.dur = dur;
    trans.arc = arc;
  }

  function startViewBlend(dur: number): void {
    if (reduceMotion || dur <= 0.001) {
      viewBlend.active = false;
      return;
    }
    viewBlend.active = true;
    viewBlend.elapsed = 0;
    viewBlend.dur = dur;
    viewBlend.arc = ARC_VIEW;
    viewBlend.fromPos.copy(camCur);
    viewBlend.fromTgt.copy(tgtCur);
    viewBlend.fromFov = fovCur;
  }

  // -------------------------------------------------------------- cartridge --
  function setCartridge(c: Cartridge): void {
    cartridge = c;
    assetById = new Map(c.assets.map((a) => [a.id, a]));
    gridMap = gridToMap18(c.grid);
    const sig = c.assets
      .map((a) => `${a.id}:${a.kind}`)
      .sort()
      .join('|');
    const changed = sig !== lastSig;
    lastSig = sig;

    // Keep smoothed thermal state across Apply Fix (same machine layout) so cooling is visible.
    const nextIds = new Set(c.assets.map((a) => a.id));
    for (const id of [...visMap.keys()]) if (!nextIds.has(id)) visMap.delete(id);
    for (const a of c.assets) {
      const tgt: VisState = {
        heatFactor: a.active ? clamp((a.temp - 25) / 75, 0, 1.35) : 0,
        risk: a.risk,
        burn: a.burn,
        temp: a.temp,
        active: a.active ? 1 : 0,
      };
      if (changed || !visMap.has(a.id)) visMap.set(a.id, tgt);
    }
    if (focusId != null && !assetById.has(focusId)) focusId = null;

    clearRoot();
    riseGroup.scale.y = 1;
    riseActive = false;

    // 1. Honed dark concrete floor slab + unified continuous GLSL thermal heatmap.
    floorSlabMesh = buildFloorSlab(floorGroup, sharedMats, geoPool);
    const heatmap = createFloorHeatmapMaterial();
    heatmapUniforms = heatmap.uniforms;
    const heatmapPlane = new THREE.Mesh(geoPool.plane(MAP - 0.2, MAP - 0.2), heatmap.material);
    heatmapPlane.rotation.x = -Math.PI / 2;
    heatmapPlane.position.set(9, 0.012, 9);
    heatmapPlane.renderOrder = 1;
    heatmapPlane.userData.noPick = true;
    floorGroup.add(heatmapPlane);
    heatmapMesh = heatmapPlane;

    // 2. Architectural shell, steel structure & crane (hero-architecture attaches hall/trusses).
    buildArchitecturalWalls(riseGroup, gridMap, sharedMats, geoPool);
    craneRig = buildBridgeCrane(riseGroup, sharedMats, geoPool);
    craneRig.group.visible = view === 'diorama';
    buildIndustrialBays(riseGroup, gridMap, sharedMats, geoPool);
    dimensionsGroup = riseGroup.getObjectByName('dimensions') ?? null;
    if (dimensionsGroup) dimensionsGroup.visible = labelsVisible;

    // 3. Walk-mode gantry ceiling deck + trusses (hidden until camera descends inside hall).
    walkCeiling = buildWalkCeiling(riseGroup, sharedMats, geoPool);
    walkCeiling.visible = view === 'walk' && camera.position.y < 3.35;

    // 4. CAD-grade machinery.
    const cellsByAsset = new Map<number, Array<{ x: number; y: number }>>();
    for (let y = 0; y < MAP; y++) {
      for (let x = 0; x < MAP; x++) {
        const v = gridMap[y][x];
        if (v >= 1 && v <= 40) {
          const list = cellsByAsset.get(v) ?? [];
          list.push({ x, y });
          cellsByAsset.set(v, list);
        }
      }
    }
    const orderedAssets = [...c.assets].sort((a, b) => (a.rank || 99) - (b.rank || 99) || a.id - b.id);
    orderedAssets.forEach((a) => {
      const cells = cellsByAsset.get(a.id);
      if (!cells || !cells.length) return;
      recs.set(a.id, buildMachine(riseGroup, a, cells, sharedMats, geoPool, contactTex));
    });
    recList = [...recs.values()];
    recGroups = recList.map((r) => r.group);

    // 4b. Oil-stain floor decals under the highest-risk machines (≤6, shared geo/material).
    {
      const hotspots = c.assets
        .filter((a) => a.risk >= 55 && recs.has(a.id))
        .sort((a, b) => b.risk - a.risk || a.id - b.id)
        .slice(0, 6);
      if (hotspots.length) {
        const oilTex = makeOilStainTexture();
        const oilMat = new THREE.MeshStandardMaterial({
          map: oilTex,
          transparent: true,
          opacity: 0.94,
          roughness: 0.24,
          metalness: 0.16,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const oilGeo = geoPool.plane(1.3, 0.9);
        hotspots.forEach((a, i) => {
          const rec = recs.get(a.id)!;
          const side = i % 2 === 0 ? 1 : -1;
          const decal = new THREE.Mesh(oilGeo, oilMat);
          decal.position.set(
            rec.cx + side * (rec.w * 0.34 + 0.12),
            0.007,
            rec.cz + ((i % 3) - 1) * rec.d * 0.26,
          );
          decal.rotation.set(-Math.PI / 2, 0, (i * 1.37 + 0.4) * side);
          decal.renderOrder = 0;
          decal.castShadow = false;
          decal.receiveShadow = false;
          decal.userData.noPick = true;
          floorGroup.add(decal);
        });
      }
    }

    // 5. Continuous inter-machine production line + AGV rail + steam plumes + beacon.
    prodLine = buildProductionLine(riseGroup, gridMap, recList, sharedMats, geoPool, reduceMotion);
    railVis = buildRailVisuals(riseGroup, c.rail, geoPool, sharedMats, reduceMotion, railVisible);
    buildSteam(c);
    beaconVis = buildBeacon(riseGroup);

    // 6. Crisp HTML callouts anchored to machines (max 4 visible per §3).
    const ranked = c.assets
      .filter((a) => recs.has(a.id))
      .sort((a, b) => (a.active === b.active ? (a.rank || 99) - (b.rank || 99) || a.id - b.id : a.active ? -1 : 1));
    if (labelLayer) {
      for (const a of ranked.slice(0, 12)) {
        const rec = recs.get(a.id)!;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tw-label';
        btn.dataset.id = String(a.id);
        const prov = `${a.zone} · load ${Math.round(a.load)}% · ${Math.round(a.temp)}°C · ${Math.round(a.kw)} kW · simulated from sketch + shift log`;
        btn.title = prov;
        btn.dataset.prov = prov;
        btn.style.setProperty('--acc', rgbCss(riskColor(a.risk)));
        btn.innerHTML = `
          <span class="tl-top"><b>${a.active ? `#${a.rank}` : 'OFF'}</b><span class="tl-risk">${Math.round(a.risk)}% risk</span></span>
          <span class="tl-name">${escHtml(a.name)}</span>
          <span class="tl-burn">${a.active ? `NPR ${Math.round(a.burn).toLocaleString('en-US')}/hr` : 'offline'}</span>
          <i class="tl-stem"></i>`;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          callbacks.onAssetClick?.(a.id);
        });
        labelLayer.appendChild(btn);
        rec.label = btn;
      }
      labelLayer.style.display = labelsVisible && view === 'diorama' ? '' : 'none';
    }

    collectRoofGroups();

    // 7. Keep the active shot coherent after a rebuild.
    let modeChanged = false;
    if (view === 'diorama' && shot === 'bottleneck') {
      let id = focusId;
      if (id == null || !recs.has(id)) {
        id = worstAssetId();
        focusId = id;
      }
      if (id != null && aimBottleneck(id)) {
        if (changed && !reduceMotion) startTransition(0.6, ARC_DIORAMA);
      } else {
        shot = 'hero';
        modeChanged = true;
      }
    }

    // 8. Establishing intro on the first populated cartridge.
    if (!introPlayed && c.assets.length && view === 'diorama' && shot === 'hero' && !reduceMotion) {
      introPlayed = true;
      heroTheta = ORB_HOME.theta;
      heroElev = ORB_HOME.elev;
      heroRadius = ORB_HOME.radius;
      orb.theta = heroTheta - 0.35;
      orb.elev = 1.15;
      orb.radius = 23;
      orb.cx = ORB_HOME.cx;
      orb.cz = ORB_HOME.cz;
      orb.ty = HERO_TARGET_Y;
      orb.fov = FOV_DIORAMA;
      startTransition(1.2, ARC_DIORAMA);
    } else if (changed && !reduceMotion && view === 'diorama' && shot === 'hero' && c.assets.length) {
      startTransition(0.7, ARC_DIORAMA);
    }

    // 9. Radial machine stagger on layout changes.
    if (changed && !reduceMotion && recList.length) armMachineRise();

    rebuildLabelOrder();
    markFocusedLabel();
    // Ghost baseline: first cartridge seen for an asset-id signature becomes the "before"
    // snapshot; later cartridges with the same ids (e.g. after Apply Fix) keep it.
    if (sig !== ghostBaseSig) {
      ghostBaseSig = sig;
      captureGhostBaseline();
    }
    syncGhost();
    placeBeacon();
    applyExplode(true);
    if (modeChanged) emitMode();
  }

  // ------------------------------------------------------------------ lens ---
  function setLens(l: LensMode): void {
    lens = l;
    if (reduceMotion) burnIgnite = l === 'burn' ? 1 : 0;
    updateMachineColors();
    placeBeacon();
  }

  function setThermalLens(on: boolean): void {
    thermalLens = !!on;
    updateMachineColors();
  }

  function setRailVisible(v: boolean): void {
    railVisible = v;
    if (railVis) railVis.group.visible = v;
  }

  function setLabelsVisible(v: boolean): void {
    labelsVisible = v;
    if (labelLayer) labelLayer.style.display = v && view === 'diorama' ? '' : 'none';
    if (dimensionsGroup) dimensionsGroup.visible = v;
  }

  // ------------------------------------------------------------------ walk ---
  function railPointAt(tv: number): { x: number; y: number; yaw: number } {
    const rail: RailPoint[] = cartridge?.rail ?? [];
    if (!rail.length) return { x: 8.5, y: 8.5, yaw: 0 };
    const f = (clamp(tv, 0, 100) / 100) * 99;
    const i0 = Math.floor(f);
    const i1 = Math.min(99, i0 + 1);
    const k = f - i0;
    const a = rail[Math.min(99, i0)];
    const b = rail[i1];
    return {
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
      yaw: a.yaw + wrapPi(b.yaw - a.yaw) * k,
    };
  }

  function walkState(): CameraState {
    if (walkMode === 'free') return { ...free, mode: 'free' };
    const rp = railPointAt(t);
    return { x: rp.x, y: rp.y, yaw: rp.yaw, pitch: 0, mode: 'rail' };
  }

  function currentState(): CameraState {
    if (view === 'diorama') {
      return { x: camera.position.x, y: camera.position.z, yaw: orb.theta, pitch: 0, mode: 'diorama' };
    }
    return walkState();
  }

  function emitMode(): void {
    callbacks.onModeChange?.(currentState(), t, playing, followRail);
  }

  /**
   * Render one clean still of the 3D model into a JPEG/PNG data URL, without
   * touching the live camera or the DOM label layer. Used to embed the twin in
   * the exported Excel workbook. Restores the renderer/camera synchronously, so
   * the next rAF frame redraws the interactive view unchanged.
   */
  function snapshot(o?: TwinSnapshotOptions): TwinSnapshot | null {
    if (!renderer) return null;
    const w = clamp(Math.round(o?.width ?? 1280), 320, 2560);
    const h = clamp(Math.round(o?.height ?? 720), 180, 1440);
    const canvasEl = renderer.domElement;
    const prevSize = new THREE.Vector2();
    renderer.getSize(prevSize);
    const prevPixelRatio = renderer.getPixelRatio();
    const prevPos = camera.position.clone();
    const prevQuat = camera.quaternion.clone();
    const prevFov = camera.fov;
    const prevAspect = camera.aspect;

    const pose: OrbitPose = {
      theta: ORB_HOME.theta,
      elev: ORB_HOME.elev,
      radius: ORB_HOME.radius,
      cx: ORB_HOME.cx,
      cz: ORB_HOME.cz,
      ty: HERO_TARGET_Y,
      fov: FOV_DIORAMA,
    };
    if (o?.view === 'cutaway') {
      pose.theta = CUTAWAY_POSE.theta;
      pose.elev = CUTAWAY_POSE.elev;
      pose.radius = CUTAWAY_POSE.radius;
      pose.cx = CUTAWAY_POSE.cx;
      pose.cz = CUTAWAY_POSE.cz;
      pose.ty = CUTAWAY_POSE.ty;
      pose.fov = FOV_CUTAWAY;
    } else if (o?.view === 'bottleneck' || o?.view === 'asset') {
      // Same framing math as aimBottleneck()/computeTargetPose().
      let id: number | null = null;
      if (o.view === 'asset' && o.assetId != null && recs.has(o.assetId)) id = o.assetId;
      else if (focusId != null && recs.has(focusId)) id = focusId;
      else id = worstAssetId();
      const rec = id != null ? recs.get(id) : undefined;
      if (rec) {
        const bearing = Math.atan2(rec.cz - ORB_HOME.cz, rec.cx - ORB_HOME.cx);
        pose.theta = bearing + 0.55;
        pose.elev = BOTTLENECK_ELEV;
        pose.radius = 5.6 + Math.max(rec.w, rec.d) * 0.62;
        pose.cx = rec.cx;
        pose.cz = rec.cz;
        pose.ty = rec.h * 0.5;
        pose.fov = FOV_DIORAMA;
      }
    }

    try {
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      if (post) post.setSize(w, h);
      camera.aspect = w / h;
      camera.fov = pose.fov;
      const ce = Math.cos(pose.elev);
      const se = Math.sin(pose.elev);
      camera.position.set(pose.cx + pose.radius * ce * Math.cos(pose.theta), pose.ty + pose.radius * se, pose.cz + pose.radius * ce * Math.sin(pose.theta));
      camera.lookAt(pose.cx, pose.ty, pose.cz);
      camera.updateProjectionMatrix();
      if (post) post.render();
      else renderer.render(scene, camera);
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(canvasEl, 0, 0, w, h);
      const mime = o?.mime === 'image/png' ? 'image/png' : 'image/jpeg';
      const dataUrl = mime === 'image/png' ? out.toDataURL('image/png') : out.toDataURL('image/jpeg', clamp(o?.quality ?? 0.86, 0.3, 0.95));
      if (!dataUrl || !dataUrl.startsWith(`data:${mime}`)) return null;
      return { dataUrl, mime, width: w, height: h };
    } catch {
      return null;
    } finally {
      // Restore the live renderer + camera; the next animation frame redraws normally.
      renderer.setPixelRatio(prevPixelRatio);
      renderer.setSize(prevSize.x, prevSize.y, false);
      if (post) post.setSize(prevSize.x, prevSize.y);
      camera.aspect = prevAspect;
      camera.fov = prevFov;
      camera.position.copy(prevPos);
      camera.quaternion.copy(prevQuat);
      camera.updateProjectionMatrix();
    }
  }

  function syncEnvironmentForView(v: TwinView): void {
    const isWalk = v === 'walk';
    if (scene.background instanceof THREE.Color) scene.background.set(BG_HEX);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(FOG_HEX);
      scene.fog.density = isWalk ? FOG_WALK : FOG_DIORAMA;
    }
    if (renderer) renderer.setClearColor(0x121110, 1);
    skyMat.map = isWalk ? walkSkyTex : dioramaSkyTex;
    skyMat.needsUpdate = true;
    if (walkCeiling) walkCeiling.visible = isWalk && camera.position.y < 3.35;
    if (craneRig) craneRig.group.visible = !isWalk;
    if (beaconVis) {
      beaconVis.coneUniforms.uIntensity.value = (isWalk ? 0.03 : 0.055) * (lens === 'burn' ? 1.25 : 1);
    }
    applyExplode();
  }

  function switchToWalk(dur: number): void {
    view = 'walk';
    shot = 'walk';
    focusId = null;
    followRail = true;
    walkMode = 'rail';
    playing = false;
    free.pitch = 0;
    if (labelLayer) labelLayer.style.display = 'none';
    syncEnvironmentForView('walk');
    startViewBlend(dur);
    setExplodeTarget(0, 0.5);
    placeBeacon();
    markFocusedLabel();
  }

  function enterFree(): void {
    if (view !== 'walk') switchToWalk(SHOT_DUR.walk);
    if (walkMode === 'free') return;
    const rp = railPointAt(t);
    free.x = rp.x;
    free.y = rp.y;
    free.yaw = rp.yaw;
    free.pitch = 0;
    walkMode = 'free';
    followRail = false;
    playing = false;
    placeBeacon();
    markFocusedLabel();
    emitMode();
  }

  function setT(tv: number): void {
    t = clamp(tv, 0, 100);
  }

  function setView(v: TwinView): void {
    if (reveal.active) cancelBuildReveal();
    if (v === view) return;
    if (v === 'walk') {
      switchToWalk(SHOT_DUR.walk);
      emitMode();
      return;
    }
    // walk -> diorama: restore hero.
    view = 'diorama';
    shot = 'hero';
    focusId = null;
    playing = false;
    lastOrbitInteract = clock - HERO_IDLE_RESUME;
    if (labelLayer) labelLayer.style.display = labelsVisible ? '' : 'none';
    syncEnvironmentForView('diorama');
    snapOrbToTarget();
    startViewBlend(SHOT_DUR.walk);
    setExplodeTarget(0, 0.5);
    placeBeacon();
    markFocusedLabel();
    emitMode();
  }

  function setShot(next: CameraShot, o?: { durationMs?: number }): void {
    if (reveal.active) cancelBuildReveal();
    const durSec = o?.durationMs != null ? clamp(o.durationMs, 0, 20000) / 1000 : null;
    if (next === 'walk') {
      if (view === 'walk') {
        shot = 'walk';
        emitMode();
        return;
      }
      switchToWalk(durSec ?? SHOT_DUR.walk);
      emitMode();
      return;
    }

    let target: 'hero' | 'bottleneck' | 'cutaway' = next;
    if (target === 'bottleneck') {
      let id = focusId;
      if (id == null || !recs.has(id)) id = worstAssetId();
      if (id != null && aimBottleneck(id)) {
        focusId = id;
      } else {
        target = 'hero';
      }
    }
    if (target === 'hero') focusId = null;

    const fromWalk = view === 'walk';
    view = 'diorama';
    shot = target;
    playing = false;
    if (labelLayer) labelLayer.style.display = labelsVisible ? '' : 'none';

    if (target === 'cutaway') {
      cutTheta = CUTAWAY_POSE.theta;
      cutElev = CUTAWAY_POSE.elev;
      cutRadius = CUTAWAY_POSE.radius;
      setExplodeTarget(1, durSec ?? SHOT_DUR.cutaway);
    } else {
      setExplodeTarget(0, 0.6);
    }
    if (target === 'hero') lastOrbitInteract = clock - HERO_IDLE_RESUME;

    if (fromWalk) {
      syncEnvironmentForView('diorama');
      snapOrbToTarget();
      startViewBlend(durSec ?? SHOT_DUR.walk);
    } else {
      startTransition(durSec ?? SHOT_DUR[target], ARC_DIORAMA);
    }
    placeBeacon();
    markFocusedLabel();
    emitMode();
  }

  function setPlaying(p: boolean): void {
    if (reveal.active) cancelBuildReveal();
    if (p) {
      if (view === 'diorama') {
        switchToWalk(SHOT_DUR.walk);
      } else if (walkMode === 'free') {
        followRail = true;
        walkMode = 'rail';
      }
      if (t >= 100) t = 0;
    }
    playing = p;
    placeBeacon();
    markFocusedLabel();
    emitMode();
  }

  function setFollowRail(f: boolean): void {
    if (f) {
      if (view !== 'walk') switchToWalk(SHOT_DUR.walk);
      followRail = true;
      walkMode = 'rail';
      free.pitch = 0;
      placeBeacon();
      markFocusedLabel();
      emitMode();
    } else {
      enterFree();
    }
  }

  function focusAsset(id: number): void {
    if (reveal.active) cancelBuildReveal();
    if (!recs.has(id) || !aimBottleneck(id)) return;
    focusId = id;
    const fromWalk = view === 'walk';
    view = 'diorama';
    shot = 'bottleneck';
    playing = false;
    if (labelLayer) labelLayer.style.display = labelsVisible ? '' : 'none';
    setExplodeTarget(0, 0.6);
    if (fromWalk) {
      syncEnvironmentForView('diorama');
      snapOrbToTarget();
      startViewBlend(SHOT_DUR.walk);
    } else {
      startTransition(SHOT_DUR.bottleneck, ARC_DIORAMA);
    }
    placeBeacon();
    markFocusedLabel();
    emitMode();
  }

  function clearFocus(): void {
    if (reveal.active) cancelBuildReveal();
    focusId = null;
    lastOrbitInteract = clock - HERO_IDLE_RESUME;
    if (view === 'diorama') {
      shot = 'hero';
      setExplodeTarget(0, 0.6);
      startTransition(SHOT_DUR.hero, ARC_DIORAMA);
      placeBeacon();
      markFocusedLabel();
      emitMode();
      return;
    }
    // walk -> diorama hero
    view = 'diorama';
    shot = 'hero';
    playing = false;
    if (labelLayer) labelLayer.style.display = labelsVisible ? '' : 'none';
    syncEnvironmentForView('diorama');
    snapOrbToTarget();
    startViewBlend(SHOT_DUR.walk);
    setExplodeTarget(0, 0.6);
    placeBeacon();
    markFocusedLabel();
    emitMode();
  }

  // ----------------------------------------------------------------- input ---
  const keys = new Set<string>();
  const isTyping = (ev: KeyboardEvent): boolean => {
    const el = ev.target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  };
  const moveKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const onKeyDown = (ev: KeyboardEvent): void => {
    if (isTyping(ev) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    if (!moveKeys.has(ev.code)) return;
    if (view !== 'walk') setView('walk');
    if (walkMode === 'rail') enterFree();
    keys.add(ev.code);
    ev.preventDefault();
  };
  const onKeyUp = (ev: KeyboardEvent): void => {
    keys.delete(ev.code);
  };
  const onBlur = (): void => keys.clear();
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  // Esc skips an in-flight build reveal. Never preventDefault/stopPropagation so the app's
  // existing Esc shortcuts (stage mode, capture back, story/brief close) keep working.
  const onRevealKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || !reveal.active) return;
    if (isTyping(ev)) return;
    if (document.querySelector('dialog[open]')) return;
    stopBuildReveal();
  };
  window.addEventListener('keydown', onRevealKeyDown);

  let dragging = false;
  let dragMode: 'orbit' | 'look' | null = null;
  let lastX = 0;
  let lastY = 0;
  let downX = 0;
  let downY = 0;
  let dragMoved = false;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pickAsset = (ev: PointerEvent): void => {
    if (view !== 'diorama' || !recGroups.length) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -(((ev.clientY - r.top) / r.height) * 2 - 1));
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(recGroups, true);
    for (const h of hits) {
      if (h.object.userData?.noPick) continue;
      let obj: THREE.Object3D | null = h.object;
      while (obj) {
        const id = obj.userData?.assetId;
        if (typeof id === 'number') {
          callbacks.onAssetClick?.(id);
          return;
        }
        obj = obj.parent;
      }
    }
  };
  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0) return;
    // A click on the canvas cancels an in-flight build reveal (the click itself is consumed,
    // not treated as a machine pick). Dragging afterwards behaves exactly as before.
    skipPickThisClick = false;
    if (reveal.active) {
      skipPickThisClick = true;
      stopBuildReveal();
    }
    dragging = true;
    dragMoved = false;
    downX = ev.clientX;
    downY = ev.clientY;
    lastX = ev.clientX;
    lastY = ev.clientY;
    if (view === 'diorama') {
      dragMode = 'orbit';
      // User input cancels any in-flight Focus/Apply-Fix transition; damped follow
      // continues from the current orb pose instead of overriding the drag.
      if (trans.active) trans.active = false;
    } else {
      dragMode = 'look';
      if (walkMode === 'rail') enterFree();
    }
    canvas.setPointerCapture?.(ev.pointerId);
    canvas.classList.add('is-dragging');
  };
  const onPointerMove = (ev: PointerEvent): void => {
    if (!dragging) return;
    const dx = ev.clientX - lastX;
    const dy = ev.clientY - lastY;
    lastX = ev.clientX;
    lastY = ev.clientY;
    if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 6) dragMoved = true;
    if (dragMode === 'orbit') {
      if (shot === 'bottleneck') {
        bnThetaOff -= dx * 0.0055;
        bnElevOff = clamp(bnElevOff + dy * 0.0035, ELEV_MIN - BOTTLENECK_ELEV, ELEV_MAX - BOTTLENECK_ELEV);
      } else if (shot === 'cutaway') {
        cutTheta -= dx * 0.0055;
        cutElev = clamp(cutElev + dy * 0.0035, ELEV_MIN, ELEV_MAX);
      } else {
        heroTheta -= dx * 0.0055;
        heroElev = clamp(heroElev + dy * 0.0035, ELEV_MIN, ELEV_MAX);
      }
      lastOrbitInteract = clock;
    } else if (walkMode === 'free') {
      free.yaw = wrapPi(free.yaw + dx * 0.0042);
      free.pitch = clamp(free.pitch - dy * 0.0032, -0.85, 0.85);
    }
  };
  const endDrag = (ev: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    const wasOrbitClick = dragMode === 'orbit' && !dragMoved && !skipPickThisClick;
    skipPickThisClick = false;
    dragMode = null;
    canvas.releasePointerCapture?.(ev.pointerId);
    canvas.classList.remove('is-dragging');
    if (wasOrbitClick) pickAsset(ev);
  };
  const onWheel = (ev: WheelEvent): void => {
    if (view !== 'diorama') return;
    ev.preventDefault();
    if (trans.active) trans.active = false;
    const factor = 1 + ev.deltaY * 0.0012;
    if (shot === 'bottleneck') bnRadiusMul = clamp(bnRadiusMul * factor, 0.45, 2.6);
    else if (shot === 'cutaway') cutRadius = clamp(cutRadius * factor, RADIUS_MIN, RADIUS_MAX);
    else heroRadius = clamp(heroRadius * factor, RADIUS_MIN, RADIUS_MAX);
    lastOrbitInteract = clock;
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // Resize & optical bloom post-processing setup (skipped on software GL to keep frames interactive).
  let width = 640;
  let height = 360;
  let post: PostPipeline | null = renderer && !lowPower ? createPostPipeline(renderer, scene, camera, width, height) : null;

  // Pre-create + pre-compile the P3.7 reveal meshes once at boot (hidden) so the first
  // reveal does not hitch on a shader compile / geometry upload while the camera moves.
  try {
    if (renderer) {
      const warmTiles = ensureRevealTiles();
      const warmHead = ensureRevealHead();
      if (warmTiles) {
        warmTiles.visible = true;
        (warmTiles.material as THREE.MeshStandardMaterial).opacity = 0.0001;
      }
      if (warmHead) warmHead.visible = true;
      renderer.compile(scene, camera);
      if (warmTiles) {
        warmTiles.visible = false;
        (warmTiles.material as THREE.MeshStandardMaterial).opacity = 1;
      }
      if (warmHead) warmHead.visible = false;
    }
  } catch {
    /* pre-warm is best-effort */
  }

  const resize = (): void => {
    const parent = canvas.parentElement;
    const w = Math.max(240, Math.floor(parent?.clientWidth ?? canvas.clientWidth ?? 640));
    const h = Math.max(180, Math.floor(parent?.clientHeight ?? canvas.clientHeight ?? 360));
    if (w === width && h === height) return;
    width = w;
    height = h;
    if (renderer) renderer.setSize(w, h, false);
    if (post) post.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------- frame loop --
  let raf = 0;
  let lastTime = 0;
  let disposed = false;
  let clock = 0;

  const frame = (now: number): void => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.066, lastTime ? (now - lastTime) / 1000 : 0.016);
    lastTime = now;
    clock += dt;

    // ---- rise / paper / scan / roof-lift timelines ----
    if (riseActive) {
      riseElapsed += dt;
      const p = clamp(riseElapsed / RISE_DURATION, 0, 1);
      riseGroup.scale.y = 0.04 + 0.96 * easeOutCubic(p);
      if (p >= 1) {
        riseGroup.scale.y = 1;
        riseActive = false;
      }
    }
    if (paperFade.active) {
      paperFade.elapsed += dt;
      const p = clamp(paperFade.elapsed / paperFade.dur, 0, 1);
      paperMat.opacity = 1 - p * p * (3 - 2 * p);
      if (p >= 1) {
        paperFade.active = false;
        paperMat.opacity = 0;
        paperMesh.visible = false;
      }
    }
    if (scanState.active) {
      scanState.elapsed += dt;
      const p = clamp(scanState.elapsed / scanState.dur, 0, 1);
      scanBand.position.y = 0.02 + SCAN_HEIGHT * easeOutCubic(p);
      const fade = p > 0.72 ? 1 - (p - 0.72) / 0.28 : 1;
      scanBarMat.opacity = 0.92 * fade;
      scanFillMat.opacity = 0.06 * fade;
      if (p >= 1) {
        scanState.active = false;
        scanBand.visible = false;
      }
    }
    if (roofLift.active) {
      roofLift.elapsed += dt;
      const local = roofLift.elapsed - ROOF_LIFT_DELAY;
      if (local >= 0) {
        for (const rg of roofGroups) if (!rg.obj.visible) rg.obj.visible = true;
        const p = clamp(local / ROOF_LIFT_DUR, 0, 1);
        const e = easeOutCubic(p);
        for (const rg of roofGroups) rg.obj.position.y = rg.baseY - ROOF_LIFT_HEIGHT * (1 - e);
        if (p >= 1) {
          roofLift.active = false;
          restoreRoofGroups();
          if (explodeCur > 0.001) applyExplode(true);
        }
      }
    }
    if (explodeAnim.active) {
      explodeAnim.elapsed += dt;
      const p = clamp(explodeAnim.elapsed / explodeAnim.dur, 0, 1);
      explodeCur = explodeAnim.from + (explodeTarget - explodeAnim.from) * easeOutCubic(p);
      if (p >= 1) {
        explodeCur = explodeTarget;
        explodeAnim.active = false;
      }
      applyExplode();
    }

    // ---- P3.7 build reveal timeline (wall-clock driven so slow frames don't stretch it) ----
    if (reveal.active) {
      if (reveal.t0 < 0) reveal.t0 = now;
      const w = buildRevealWeights(Math.max(0, now - reveal.t0), reveal.durMs);
      reveal.w = w;
      applyRevealScene(w);
      if (w.done) finishBuildReveal();
    }

    // ---- rail tour advance ----
    if (playing && followRail && view === 'walk') {
      t += dt * RAIL_SPEED * speedMult;
      if (t >= 100) {
        if (reduceMotion) {
          t = 100;
          playing = false;
          emitMode();
        } else t = 0;
      }
    }

    // ---- free walk movement ----
    freeMoving = false;
    if (view === 'walk' && walkMode === 'free') {
      const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const s = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      if (f || s) {
        freeMoving = true;
        const sp = 3.1 * dt;
        const fx = Math.cos(free.yaw);
        const fy = Math.sin(free.yaw);
        const rx = -Math.sin(free.yaw);
        const ry = Math.cos(free.yaw);
        let dx = (fx * f + rx * s) * sp;
        let dy = (fy * f + ry * s) * sp;
        const len = Math.hypot(dx, dy);
        if (len > sp) {
          dx = (dx / len) * sp;
          dy = (dy / len) * sp;
        }
        const nx = free.x + dx;
        if (gridMap.length && clearanceAt(gridMap, nx, free.y) >= 0.3) free.x = nx;
        const ny = free.y + dy;
        if (gridMap.length && clearanceAt(gridMap, free.x, ny) >= 0.3) free.y = ny;
        free.x = clamp(free.x, 0.3, 17.7);
        free.y = clamp(free.y, 0.3, 17.7);
      }
    }

    // ---- camera ----
    if (view === 'diorama') {
      if (reveal.active && reveal.w) {
        applyRevealCamera(reveal.w);
      } else {
        if (shot === 'hero' && !reduceMotion && !dragging && clock - lastOrbitInteract > HERO_IDLE_RESUME) {
          heroTheta += dt * HERO_AUTO_ORBIT;
        }
        computeTargetPose(targetPose);
        if (trans.active) {
          trans.elapsed += dt;
          const p = clamp(trans.elapsed / trans.dur, 0, 1);
          const e = easeOutCubic(p);
          const dTheta = wrapPi(targetPose.theta - fromPose.theta);
          orb.theta = fromPose.theta + dTheta * e;
          orb.elev = fromPose.elev + (targetPose.elev - fromPose.elev) * e;
          orb.radius = fromPose.radius + (targetPose.radius - fromPose.radius) * e;
          orb.cx = fromPose.cx + (targetPose.cx - fromPose.cx) * e;
          orb.cz = fromPose.cz + (targetPose.cz - fromPose.cz) * e;
          orb.ty = fromPose.ty + (targetPose.ty - fromPose.ty) * e + trans.arc * 4 * p * (1 - p);
          orb.fov = fromPose.fov + (targetPose.fov - fromPose.fov) * e;
          if (p >= 1) {
            trans.active = false;
            copyPose(orb, targetPose);
          }
        } else {
          const k = reduceMotion ? 1 : 1 - Math.exp(-dt * 11);
          orb.theta += wrapPi(targetPose.theta - orb.theta) * k;
          orb.elev += (targetPose.elev - orb.elev) * k;
          orb.radius += (targetPose.radius - orb.radius) * k;
          orb.cx += (targetPose.cx - orb.cx) * k;
          orb.cz += (targetPose.cz - orb.cz) * k;
          orb.ty += (targetPose.ty - orb.ty) * k;
          orb.fov += (targetPose.fov - orb.fov) * k;
        }
      }
      const ce = Math.cos(orb.elev);
      const se = Math.sin(orb.elev);
      desPos.set(
        orb.cx + orb.radius * ce * Math.cos(orb.theta),
        orb.ty + orb.radius * se,
        orb.cz + orb.radius * ce * Math.sin(orb.theta),
      );
      desTgt.set(orb.cx, orb.ty, orb.cz);
    } else {
      const st = walkState();
      const moving = st.mode === 'rail' ? playing : freeMoving;
      const bob = moving && !reduceMotion ? Math.sin(clock * Math.PI * 2 * 1.6) * 0.015 : 0;
      const posY = EYE_H + bob;
      const lookPitch = st.pitch - 0.04;
      const cp = Math.cos(lookPitch);
      desPos.set(st.x, posY, st.y);
      desTgt.set(st.x + Math.cos(st.yaw) * cp, posY + Math.sin(lookPitch), st.y + Math.sin(st.yaw) * cp);
    }

    const wantFov = view === 'walk' ? FOV_WALK : orb.fov;
    if (viewBlend.active) {
      viewBlend.elapsed += dt;
      const p = clamp(viewBlend.elapsed / viewBlend.dur, 0, 1);
      const e = easeOutCubic(p);
      camCur.lerpVectors(viewBlend.fromPos, desPos, e);
      camCur.y += viewBlend.arc * 4 * p * (1 - p);
      tgtCur.lerpVectors(viewBlend.fromTgt, desTgt, e);
      fovCur = viewBlend.fromFov + (wantFov - viewBlend.fromFov) * e;
      if (p >= 1) {
        viewBlend.active = false;
        camCur.copy(desPos);
        tgtCur.copy(desTgt);
        fovCur = wantFov;
      }
    } else if (view === 'diorama') {
      camCur.copy(desPos);
      tgtCur.copy(desTgt);
      fovCur = wantFov;
    } else {
      const wk = reduceMotion ? 1 : 1 - Math.exp(-dt * 8.5);
      camCur.x += (desPos.x - camCur.x) * wk;
      camCur.y += (desPos.y - camCur.y) * wk;
      camCur.z += (desPos.z - camCur.z) * wk;
      tgtCur.lerp(desTgt, wk);
      fovCur += (wantFov - fovCur) * wk;
    }
    camera.position.copy(camCur);
    camera.lookAt(tgtCur);
    if (Math.abs(camera.fov - fovCur) > 0.01) {
      camera.fov = fovCur;
      camera.updateProjectionMatrix();
    }
    if (walkCeiling) walkCeiling.visible = view === 'walk' && camera.position.y < 3.35;

    // ---- unified GLSL floor thermal heatmap time ----
    if (heatmapUniforms) heatmapUniforms.uTime.value = clock;
    if (ghostMesh.visible) ghostUniforms.uTime.value = clock;

    // ---- smooth thermal state (visible ~1s cooling after Apply Fix) ----
    if (cartridge) {
      const k = reduceMotion ? 1 : 1 - Math.exp(-dt * 3.4);
      for (const a of cartridge.assets) {
        const v = visMap.get(a.id);
        if (!v) continue;
        const tgtHeat = a.active ? clamp((a.temp - 25) / 75, 0, 1.35) : 0;
        v.heatFactor += (tgtHeat - v.heatFactor) * k;
        v.risk += (a.risk - v.risk) * k;
        v.burn += (a.burn - v.burn) * k;
        v.temp += (a.temp - v.temp) * k;
        v.active += ((a.active ? 1 : 0) - v.active) * k;
      }
      const bi = lens === 'burn' ? 1 : 0;
      burnIgnite += (bi - burnIgnite) * (reduceMotion ? 1 : 1 - Math.exp(-dt * 4.5));
      updateMachineColors();
    }

    // ---- overhead bridge crane animation ----
    if (craneRig && craneRig.group.visible && !reduceMotion) {
      craneRig.bridge.position.z = 4.0 + Math.sin(clock * 0.22) * 1.4;
      craneRig.trolley.position.x = Math.cos(clock * 0.34) * 5.2;
    }

    // ---- machines: rise-in, LEDs, fans, pistons, robotic arms, conveyors ----
    for (const rec of recList) {
      if (rec.born !== undefined) rec.group.scale.y = riseScale(rec);
      const sf = rec.speedFactor;
      for (const led of rec.leds) {
        led.mat.emissiveIntensity = rec.active ? led.base + Math.sin(clock * led.speed + led.phase) * 0.55 : 0.1;
      }
      if (!reduceMotion && sf > 0) {
        for (const sp of rec.spins) sp.obj.rotation[sp.axis] += dt * sp.speed * sf;
        for (const ps of rec.pistons) {
          ps.obj.position[ps.axis] = ps.base + Math.sin(clock * ps.speed * sf + ps.phase) * ps.amp;
        }
        for (const arm of rec.arms) {
          const ph = clock * arm.speed * sf + arm.phase;
          arm.shoulder.rotation.y = Math.sin(ph * 0.7) * 0.65;
          arm.shoulder.rotation.x = Math.sin(ph) * arm.amp * 0.38;
          arm.forearm.rotation.x = 0.35 + Math.cos(ph) * arm.amp * 0.45;
        }
        for (const conv of rec.conveyors) {
          const n = conv.items.length;
          for (let i = 0; i < n; i++) {
            const frac = ((clock * conv.speed * sf + i / n) % 1 + 1) % 1;
            const pos = conv.baseOffset + (frac - 0.5) * conv.span;
            conv.items[i].position[conv.axis] = pos;
          }
        }
      }
    }

    // ---- continuous inter-machine production line flow ----
    if (prodLine && prodLine.curve && prodLine.items.length && !reduceMotion) {
      for (const item of prodLine.items) {
        const u = (item.offset + clock * item.speed) % 1;
        prodLine.curve.getPoint(u, curvePt);
        prodLine.curve.getTangent(u, curveTan);
        item.mesh.position.copy(curvePt);
        item.mesh.rotation.y = -Math.atan2(curveTan.z, curveTan.x);
      }
    }

    if (steamSystem) steamSystem.update(clock);

    if (railVis && railVis.flowPips.length && cartridge?.rail.length) {
      const base = ((clock * 6.5) % 100 + 100) % 100;
      for (let i = 0; i < railVis.flowPips.length; i++) {
        const tv = (base + i * (100 / railVis.flowPips.length)) % 100;
        const rp = railPointAt(tv);
        const pip = railVis.flowPips[i];
        pip.mesh.position.set(rp.x, 0.032, rp.y);
        pip.mesh.rotation.y = -rp.yaw;
        pip.mat.emissiveIntensity = 0.85 + 0.3 * Math.sin(clock * 4.5 + i * 0.6);
      }
      const behind = ((clock * 3.0) % 100 + 100) % 100;
      for (const crate of railVis.carts) {
        const tv = (behind + crate.off) % 100;
        const rp = railPointAt(tv);
        crate.g.position.set(rp.x, 0.018, rp.y);
        crate.g.rotation.y = -rp.yaw;
      }
    }

    if (beaconVis && beaconVis.group.visible) {
      beaconVis.coneUniforms.uTime.value = clock;
      const bob = reduceMotion ? 0 : Math.sin(clock * 2.1) * 0.07;
      beaconVis.group.position.y = beaconBaseY + bob;
      if (!reduceMotion) {
        beaconVis.group.rotation.y += dt * (focusId != null ? 1.8 : 1.15);
        const s = 1 + 0.06 * Math.sin(clock * 3.0);
        if (beaconVis.group.children[1]) beaconVis.group.children[1].scale.setScalar(s);
      }
    }

    // ---- P3.7 reveal halo: orange pulse on the affected machine during the dolly ----
    if (reveal.active && reveal.w && reveal.w.halo > 0 && beaconVis && beaconVis.group.visible) {
      const pulse = 0.5 + 0.5 * Math.sin(clock * Math.PI * 2 * 2.4);
      const hw = reveal.w.halo;
      beaconVis.octaMat.emissiveIntensity = 1.15 * (0.65 + 1.15 * pulse * hw);
      beaconVis.ringAMat.emissiveIntensity = 0.7 * (0.6 + 1.4 * pulse * hw);
      beaconVis.coneUniforms.uIntensity.value = reveal.coneBase * (1 + 0.55 * pulse * hw);
      if (beaconVis.group.children[1]) beaconVis.group.children[1].scale.setScalar(1 + 0.24 * pulse * hw);
      // The affected machine's own status strip breathes with the halo (reset every frame by updateMachineColors).
      const hRec = reveal.targetId != null ? recs.get(reveal.targetId) : null;
      if (hRec) hRec.statusMat.emissiveIntensity *= 1 + 0.9 * pulse * hw;
    }

    // ---- HTML labels (non-overlapping, stage-clamped, max 4 visible) ----
    if (labelLayer && view === 'diorama' && labelsVisible) {
      if (reveal.active) {
        // Labels stay hidden while the floor builds; they return with the final HUD state.
        for (const rec of recList) {
          const el = rec.label;
          if (el && el.style.display !== 'none') el.style.display = 'none';
        }
      } else {
      const obstacles = opts.obstacles ? opts.obstacles() : EMPTY_OBSTACLES;
      const margin = 8;
      const hits = (
        b: { x: number; y: number; w: number; h: number },
        r: { x: number; y: number; w: number; h: number },
      ): boolean =>
        b.x < r.x + r.w + margin && b.x + b.w > r.x - margin && b.y < r.y + r.h + margin && b.y + b.h > r.y - margin;
      const placed = placedBoxes;
      placed.length = 0;
      const blockedAny = (b: { x: number; y: number; w: number; h: number }): boolean =>
        obstacles.some((r) => hits(b, r)) || placed.some((r) => hits(b, r));
      const maxShown = 3;
      let shownCount = 0;

      for (const rec of labelOrder) {
        const el = rec.label;
        if (!el) continue;
        if (shownCount >= maxShown) {
          if (el.style.display !== 'none') el.style.display = 'none';
          continue;
        }
        projV.set(rec.cx, rec.h + 0.42, rec.cz).project(camera);
        const sx = (projV.x * 0.5 + 0.5) * width;
        const sy = (-projV.y * 0.5 + 0.5) * height;
        const focused = rec.id === focusId;
        const hero = rec.rank === 1;
        const priority = hero || focused;
        const off = projV.z > 1 || sx < -80 || sx > width + 80 || sy < 0 || sy > height + 20;
        let hide = off && !priority;
        const bw = el.offsetWidth || 152;
        const bh = el.offsetHeight || 64;
        const minX = Math.min(width / 2, bw / 2 + 12);
        const maxX = Math.max(minX, width - bw / 2 - 12);
        const minY = Math.min(height - 16, bh + 18);
        const maxY = Math.max(minY, height - 18);

        let tx = clamp(sx, minX, maxX);
        let ty = clamp(sy, minY, maxY);
        if (!hide) {
          const offsets = priority ? PRIORITY_OFFSETS : MINOR_OFFSETS;
          let ok = false;
          for (const [dx, dy] of offsets) {
            const cx = clamp(sx + dx, minX, maxX);
            const cy = clamp(sy + dy, minY, maxY);
            const b = { x: cx - bw / 2, y: cy - bh, w: bw, h: bh };
            if (!blockedAny(b)) {
              tx = cx;
              ty = cy;
              placed.push(b);
              ok = true;
              break;
            }
          }
          if (!ok) hide = true;
        }
        if (hide) {
          if (el.style.display !== 'none') el.style.display = 'none';
          continue;
        }
        shownCount++;
        if (el.style.display === 'none') el.style.display = '';
        el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
      }
    }

    if (post) post.render();
    else if (renderer) renderer.render(scene, camera);
    callbacks.onFrame?.(currentState(), t);
  };
  raf = requestAnimationFrame(frame);

  // Initial empty cartridge so the scene exists before the first compile.
  setCartridge({
    schemaVersion: '2.1',
    id: 'empty',
    title: 'Paper Twin',
    grid: new Uint8Array(GRID * GRID),
    assets: [],
    rail: [],
    params: { downtimeNprHr: 2500, tariffNprKwh: 12.5, unitsPerHr: 600, unitMarginNpr: 18 },
    meta: { source: 'preset', compileMs: 0, warnings: [] },
  });

  function dispose(): void {
    disposed = true;
    cancelAnimationFrame(raf);
    cancelBuildReveal();
    revealDataset(null);
    if (reveal.tiles) {
      scene.remove(reveal.tiles);
      reveal.tiles.geometry.dispose();
      (reveal.tiles.material as THREE.Material).dispose();
      reveal.tiles = null;
      reveal.tileOrder = null;
      reveal.tilePos = null;
    }
    if (reveal.head) {
      scene.remove(reveal.head);
      reveal.head.geometry.dispose();
      (reveal.head.material as THREE.Material).dispose();
      reveal.head = null;
    }
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keydown', onRevealKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', resize);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', endDrag);
    canvas.removeEventListener('pointercancel', endDrag);
    canvas.removeEventListener('wheel', onWheel);
    ro?.disconnect();
    clearRoot();
    scene.remove(paperMesh, scanBand, cutawayOverlay, ghostMesh);
    ghostGeo.dispose();
    ghostHeat.material.dispose();
    paperGeo.dispose();
    paperMat.dispose();
    paperTex.dispose();
    scanGeoX.dispose();
    scanGeoZ.dispose();
    scanFillGeo.dispose();
    scanBarMat.dispose();
    scanFillMat.dispose();
    cutGrid.geometry.dispose();
    cutGridMat.dispose();
    cutFrameGeoX.dispose();
    cutFrameGeoZ.dispose();
    cutFrameMat.dispose();
    maquetteStage.dispose();
    sharedMats.dispose();
    skyGeo.dispose();
    skyMat.dispose();
    dioramaSkyTex.dispose();
    walkSkyTex.dispose();
    contactTex.dispose();
    if (studioEnv) studioEnv.target.dispose();
    if (post) {
      post.dispose();
      post = null;
    }
    if (labelLayer) labelLayer.remove();
    if (renderer) {
      renderer.dispose();
      renderer = null;
    }
  }

  return {
    webgl,
    setCartridge,
    setLens,
    setThermalLens,
    setRailVisible,
    setLabelsVisible,
    setT,
    getT: () => t,
    setPlaying,
    isPlaying: () => playing,
    setSpeed: (m: number) => {
      speedMult = clamp(m, 0.25, 4);
    },
    setFollowRail,
    isFollowing: () => followRail,
    setView,
    getView: () => view,
    setShot,
    getShot: () => shot,
    setExploded,
    playScanSweep,
    setGhost,
    getGhost: () => ghostAmount,
    focusAsset,
    clearFocus,
    playRiseAnimation,
    playBuildReveal,
    stopBuildReveal,
    getCamera: () => currentState(),
    snapshot,
    dispose,
  };
}

/** Nearest rail T (0..100) for arbitrary coordinates; used by tests and debugging. */
export function nearestRailT(rail: RailPoint[], x: number, y: number): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < rail.length; i++) {
    const d = Math.hypot(rail[i].x - x, rail[i].y - y);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return Math.round((best / Math.max(1, rail.length - 1)) * 100);
}
