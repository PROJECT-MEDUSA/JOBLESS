import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { MAP } from '../types';
import { clearanceAt } from '../rail';
import {
  makeContactShadowTexture,
  makeFloorRoughnessTexture,
  makeFloorTexture,
  withBump,
  type GeoPool,
  type SharedMaterials,
} from './materials';
import { createVolumetricConeMaterial } from './shaders';

export const WALL_H = 1.24;

export interface StagePropsResult {
  group: THREE.Group;
  reflector: Reflector;
  dispose(): void;
}

export interface BridgeCraneRig {
  group: THREE.Group;
  bridge: THREE.Group;
  trolley: THREE.Group;
}

// ---------------------------------------------------------------------------
// Hall constants (DESIGN.md §6.2): 30 x 30 m bay around the 18 x 18 m slab
// centred at (9, 9) -> hall spans x/z in [-6, 24], back walls at -6, fronts at 24.
// ---------------------------------------------------------------------------
const HALL_SPAN = 30;
const HALL_LEN = HALL_SPAN + 0.8; // walls extend 0.4 m past the corner on both ends
const HALL_H = 5.2;
/** H-beam column / roof truss grid along each side (every 4.5 m, symmetric about x/z = 9). */
const COL_GRID = [-4.5, 0, 4.5, 9, 13.5, 18, 22.5] as const;
const WALL_LINE = 5.86; // column centreline distance from hall centre (wall inner face sits at 6.0)
const BACK_Z = -6.0;
const BACK_X = -6.0;
const FRONT_Z = 24.0;
const FRONT_X = 24.0;
/**
 * Diorama roof cutaway plane: truss lines at z <= TRUSS_CUT_Z (the far half of
 * the hall, away from the hero +x/+z camera quadrant) stay in buildTrusses;
 * the near-half trusses + purlin run move to buildWalkCeiling so walk mode
 * still has a complete roof while the hero sight-line to the slab stays open.
 */
const TRUSS_CUT_Z = 9;
/** Purlin lines every 3 m along x (11 lines, -6..24); full roof spans z -6..24. */
const PURLIN_XS: readonly number[] = Array.from({ length: 11 }, (_, i) => -6 + i * 3);
const ROOF_Z_MIN = -6;
const ROOF_Z_MAX = 24;
/** High-bay pendant lamp centres (x, z) — each sits directly under a roof truss. */
const LAMP_POS: ReadonlyArray<readonly [number, number]> = [
  [4.5, 4.5],
  [13.5, 4.5],
  [4.5, 13.5],
  [13.5, 13.5],
];

// Shared scratch objects (builders run synchronously on the main thread).
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();

/** Deterministic hash in [0, 1) for repeatable dust-mote placement. */
function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// ---------------------------------------------------------------------------
// Local hall materials (palette §2.3). Fresh instances per build so twin.ts's
// clearRoot() disposes them together with the rebuild; the shared
// SharedMaterials fields remain untouched.
// ---------------------------------------------------------------------------
function createHallMats() {
  return {
    // Light cool-grey insulated cladding + steel structure (a lit hall, not a black void).
    graphite: withBump(new THREE.MeshStandardMaterial({ color: '#53565A', roughness: 0.64, metalness: 0.30 }), 5, 0.02),
    rib: new THREE.MeshStandardMaterial({ color: '#484C51', roughness: 0.52, metalness: 0.46 }),
    panel: withBump(new THREE.MeshStandardMaterial({ color: '#77767A', roughness: 0.72, metalness: 0.14 }), 4, 0.016),
    base: withBump(new THREE.MeshStandardMaterial({ color: '#4D4B4A', roughness: 0.78, metalness: 0.10 }), 5, 0.022),
    steelDark: new THREE.MeshStandardMaterial({ color: '#414A55', roughness: 0.44, metalness: 0.70 }),
    steelMid: new THREE.MeshStandardMaterial({ color: '#64666A', roughness: 0.40, metalness: 0.72 }),
    alu: new THREE.MeshStandardMaterial({ color: '#AEB2B6', roughness: 0.36, metalness: 0.88 }),
    signal: new THREE.MeshStandardMaterial({ color: '#FF5A1F', roughness: 0.46, metalness: 0.20 }),
    yellow: new THREE.MeshStandardMaterial({ color: '#E8B414', roughness: 0.50, metalness: 0.22 }),
    bone: new THREE.MeshStandardMaterial({ color: '#D2D5D3', roughness: 0.48, metalness: 0.24 }),
    window: new THREE.MeshStandardMaterial({
      color: '#AFC4D6',
      emissive: '#D6E6F5',
      emissiveIntensity: 1.05,
      roughness: 0.30,
      metalness: 0.10,
    }),
    lampLens: new THREE.MeshStandardMaterial({
      color: '#1A1C1F',
      emissive: '#FFF3DC',
      emissiveIntensity: 2.0,
      roughness: 0.4,
      metalness: 0.1,
    }),
    apron: withBump(new THREE.MeshStandardMaterial({ color: '#383E46', roughness: 0.80, metalness: 0.08 }), 6, 0.022),
    rubber: new THREE.MeshStandardMaterial({ color: '#16181B', roughness: 0.86, metalness: 0.06 }),
    wood: new THREE.MeshStandardMaterial({ color: '#9A7F5C', roughness: 0.82, metalness: 0.05 }),
  };
}
type HallMats = ReturnType<typeof createHallMats>;

/** Soft radial sprite for dust motes. */
function makeDotTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 32;
  cv.height = 32;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp stenciled bay number decal (canvas texture, painted warm off-white, not emissive). */
function makeBayDecalTexture(label: string): THREE.CanvasTexture {
  const W = 512;
  const H = 320;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(26, 32, 40, 0.88)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 246px "Space Grotesk", "Arial Black", "Helvetica Neue", sans-serif';
  ctx.fillText(label, W / 2, H * 0.53);

  // Stencil bridge cuts
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillRect(W * 0.5 - 5, H * 0.12, 10, H * 0.76);
  ctx.fillRect(W * 0.14, H * 0.53, W * 0.72, 8);
  ctx.globalCompositeOperation = 'source-over';

  // Signal-orange datum bar + micro label
  ctx.fillStyle = 'rgba(255, 90, 31, 0.95)';
  ctx.fillRect(W * 0.2, H * 0.885, W * 0.6, 7);
  ctx.fillStyle = 'rgba(26, 32, 40, 0.78)';
  ctx.font = '600 30px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('BAY', W / 2, H * 0.085);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ===========================================================================
// 1. Maquette stage — studio cyclorama, basalt plinth, Reflector (planted once)
// ===========================================================================

/**
 * Obsidian studio cyclorama (#0B0B0D), basalt plinth (#121214, rough 0.62,
 * metal 0.35), and a 512x512 planar Reflector blended cleanly under the
 * semi-transparent honed-concrete floor slab.
 */
export function buildMaquetteStage(scene: THREE.Scene, texSize?: number): StagePropsResult {
  const group = new THREE.Group();
  const disposables: Array<{ dispose(): void }> = [];
  const reg = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  // Studio cyclorama (deep slate, softly lit)
  const cycloGeo = reg(new THREE.CircleGeometry(96, 64));
  const cycloMat = reg(withBump(new THREE.MeshStandardMaterial({ color: '#16130F', roughness: 0.9, metalness: 0.05 }), 8, 0.02));
  const cyclo = new THREE.Mesh(cycloGeo, cycloMat);
  cyclo.rotation.x = -Math.PI / 2;
  cyclo.position.set(9, -0.38, 9);
  cyclo.receiveShadow = true;
  group.add(cyclo);

  // Soft contact shadow skirt under plinth
  const plinthAoTex = reg(makeContactShadowTexture());
  const plinthAoGeo = reg(new THREE.PlaneGeometry(23.0, 23.0));
  const plinthAoMat = reg(
    new THREE.MeshBasicMaterial({
      map: plinthAoTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    }),
  );
  const plinthAo = new THREE.Mesh(plinthAoGeo, plinthAoMat);
  plinthAo.rotation.x = -Math.PI / 2;
  plinthAo.position.set(9, -0.375, 9);
  group.add(plinthAo);

  // Basalt plinth
  const plinthGeo = reg(new RoundedBoxGeometry(18.5, 0.3, 18.5, 2, 0.03));
  const plinthMat = reg(withBump(new THREE.MeshStandardMaterial({ color: '#1E242C', roughness: 0.66, metalness: 0.28 }), 6, 0.02));
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.position.set(9, -0.23, 9);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // Anodized perimeter datum lip sitting in the slab reveal gutter
  const bandGeo = reg(new THREE.BoxGeometry(18.52, 0.028, 18.52));
  const bandMat = reg(new THREE.MeshStandardMaterial({ color: '#48525D', roughness: 0.38, metalness: 0.80 }));
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.set(9, -0.066, 9);
  group.add(band);

  // Real-time planar Reflector (512 px) directly beneath the semi-transparent slab
  const reflGeo = reg(new THREE.PlaneGeometry(MAP, MAP));
  const reflPx = texSize ?? 512;
  const reflector = new Reflector(reflGeo, {
    clipBias: 0.003,
    textureWidth: reflPx,
    textureHeight: reflPx,
    color: 0x25221f,
    multisample: 0,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.set(9, -0.002, 9);
  group.add(reflector);

  scene.add(group);

  return {
    group,
    reflector,
    dispose() {
      scene.remove(group);
      reflector.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}

// ===========================================================================
// 2. Floor slab, hall apron, markings & drains (planted in floorGroup)
// ===========================================================================

/**
 * Honed dark concrete slab (opacity 0.90 over the planar Reflector) plus
 * hall apron ring, bay pads, signal-orange safety aisle lines, bone aisle
 * dashes, corner ticks and drainage grates. No zone letters, no neon halos.
 */
export function buildFloorSlab(root: THREE.Group, mats: SharedMaterials, pool: GeoPool): THREE.Mesh {
  const hm = createHallMats();
  const floorTex = makeFloorTexture();
  const roughTex = makeFloorRoughnessTexture();
  const topMat = withBump(
    new THREE.MeshStandardMaterial({
      map: floorTex,
      roughnessMap: roughTex,
      roughness: 1.0,
      metalness: 0.08,
      transparent: true,
      opacity: 0.87,
      side: THREE.FrontSide,
    }),
    10,
    0.02,
  );
  const slabEdgeMat = new THREE.MeshStandardMaterial({ color: '#3A4149', roughness: 0.62, metalness: 0.38 });

  // Perimeter curb ring around the reflector well
  for (const [px, pz, sx, sz] of [
    [9, -0.02, 18.08, 0.06],
    [9, 18.02, 18.08, 0.06],
    [-0.02, 9, 0.06, 18.0],
    [18.02, 9, 0.06, 18.0],
  ] as const) {
    const rim = new THREE.Mesh(pool.box(sx, 0.08, sz), slabEdgeMat);
    rim.position.set(px, -0.04, pz);
    root.add(rim);
  }

  // Honed concrete slab over the Reflector
  const floorMesh = new THREE.Mesh(pool.plane(MAP, MAP), topMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(9, 0.002, 9);
  floorMesh.receiveShadow = true;
  root.add(floorMesh);

  // ---- Hall apron ring (30.8 x 30.8 m, from cyclorama up to y = -0.055) ----
  const apronTop = -0.055;
  const apronH = 0.325;
  const apronCy = -0.38 + apronH / 2;
  const apronPieces: Array<[number, number, number, number]> = [
    [9, -3.325, 30.8, 6.15], // north strip  (z -6.4 .. -0.25)
    [9, 21.325, 30.8, 6.15], // south strip  (z 18.25 .. 24.4)
    [-3.325, 9, 6.15, 18.5], // west strip   (x -6.4 .. -0.25)
    [21.325, 9, 6.15, 18.5], // east strip   (x 18.25 .. 24.4)
  ];
  for (const [cx, cz, w, d] of apronPieces) {
    const a = new THREE.Mesh(pool.box(w, apronH, d), hm.apron);
    a.position.set(cx, apronCy, cz);
    a.receiveShadow = true;
    root.add(a);
  }

  // Apron perimeter trim (dark anodized lip on the open dollhouse edges)
  for (const [cx, cz, w, d] of [
    [9, -6.41, 30.88, 0.06],
    [9, 24.41, 30.88, 0.06],
    [-6.41, 9, 0.06, 30.88],
    [24.41, 9, 0.06, 30.88],
  ] as const) {
    const t = new THREE.Mesh(pool.box(w, 0.06, d), hm.steelDark);
    t.position.set(cx, apronTop - 0.02, cz);
    root.add(t);
  }

  // Apron expansion joints (only visible on the apron — hidden under slab/plinth)
  const jointMat = new THREE.MeshStandardMaterial({ color: '#22262B', roughness: 0.72, metalness: 0.16 });
  for (const [cx, cz, w, d] of [
    [-3, 9, 0.03, 30.8],
    [21, 9, 0.03, 30.8],
    [9, -3, 30.8, 0.03],
    [9, 21, 30.8, 0.03],
  ] as const) {
    const j = new THREE.Mesh(pool.box(w, 0.008, d), jointMat);
    j.position.set(cx, apronTop + 0.004, cz);
    root.add(j);
  }

  // ---- Bay pads (four quadrants, slightly lifted honed concrete + hairline frame) ----
  const padMat = withBump(new THREE.MeshStandardMaterial({ color: '#40464E', roughness: 0.74, metalness: 0.10 }), 5, 0.018);
  const padBorderMat = new THREE.MeshStandardMaterial({ color: '#5A646F', roughness: 0.58, metalness: 0.30 });
  const padCenters: Array<[number, number]> = [
    [4.6, 4.6],
    [13.4, 4.6],
    [4.6, 13.4],
    [13.4, 13.4],
  ];
  const padSize = 6.4;
  for (const [cx, cz] of padCenters) {
    const pad = new THREE.Mesh(pool.box(padSize, 0.003, padSize), padMat);
    pad.position.set(cx, 0.0035, cz);
    pad.receiveShadow = true;
    root.add(pad);
  }
  {
    const inst = new THREE.InstancedMesh(pool.box(padSize, 0.003, 0.035), padBorderMat, padCenters.length * 4);
    let i = 0;
    const edge = padSize / 2 - 0.0175;
    for (const [cx, cz] of padCenters) {
      for (const s of [-1, 1]) {
        _m.makeTranslation(cx, 0.0055, cz + s * edge);
        inst.setMatrixAt(i++, _m);
        _e.set(0, Math.PI / 2, 0);
        _q.setFromEuler(_e);
        _p.set(cx + s * edge, 0.0055, cz);
        _m.compose(_p, _q, _s);
        inst.setMatrixAt(i++, _m);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
  }

  // ---- Signal-orange safety aisle loop (inset 0.85 m from slab edge) ----
  const lineY = 0.006;
  const lineT = 0.004;
  const loopC = 0.85;
  const loopLen = 16.39; // outer span 0.805 .. 17.195
  for (const [cx, cz, w, d] of [
    [9, loopC, loopLen, 0.09],
    [9, 18 - loopC, loopLen, 0.09],
    [loopC, 9, 0.09, loopLen - 0.18],
    [18 - loopC, 9, 0.09, loopLen - 0.18],
  ] as const) {
    const l = new THREE.Mesh(pool.box(w, lineT, d), hm.signal);
    l.position.set(cx, lineY, cz);
    root.add(l);
  }

  // ---- Bone aisle dashes (#E8E4DA) along the centre cross aisles ----
  const dashMat = new THREE.MeshStandardMaterial({ color: '#E8E4DA', roughness: 0.52, metalness: 0.1 });
  {
    const inst = new THREE.InstancedMesh(pool.box(0.055, 0.004, 0.42), dashMat, 30);
    let i = 0;
    for (let k = 0; k < 15; k++) {
      const d = 1.45 + k * 1.08;
      _m.makeTranslation(9, 0.006, d);
      inst.setMatrixAt(i++, _m);
      _e.set(0, Math.PI / 2, 0);
      _q.setFromEuler(_e);
      _p.set(d, 0.006, 9);
      _m.compose(_p, _q, _s);
      inst.setMatrixAt(i++, _m);
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
  }

  // ---- Corner tick marks (orange L brackets at the four slab corners) ----
  {
    const inst = new THREE.InstancedMesh(pool.box(0.48, lineT, 0.07), hm.signal, 8);
    const qH = new THREE.Quaternion();
    _e.set(0, Math.PI / 2, 0);
    const qV = new THREE.Quaternion().setFromEuler(_e);
    let i = 0;
    for (const [cx, cz, ix, iz] of [
      [0.25, 0.25, 1, 1],
      [17.75, 0.25, -1, 1],
      [0.25, 17.75, 1, -1],
      [17.75, 17.75, -1, -1],
    ] as const) {
      _p.set(cx + ix * 0.24, lineY, cz);
      _m.compose(_p, qH, _s);
      inst.setMatrixAt(i++, _m);
      _p.set(cx, lineY, cz + iz * 0.275);
      _m.compose(_p, qV, _s);
      inst.setMatrixAt(i++, _m);
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
  }

  // ---- Drainage grates: 4 slab corner drains + 2 apron trench drains ----
  const grateFrameMat = mats.wallPlinth;
  const slabDrains: Array<[number, number]> = [
    [1.15, 1.15],
    [16.85, 1.15],
    [1.15, 16.85],
    [16.85, 16.85],
  ];
  for (const [cx, cz] of slabDrains) {
    const fr = new THREE.Mesh(pool.box(0.52, 0.006, 0.52), grateFrameMat);
    fr.position.set(cx, 0.005, cz);
    root.add(fr);
  }
  {
    const inst = new THREE.InstancedMesh(pool.box(0.42, 0.006, 0.03), hm.steelMid, slabDrains.length * 5);
    let i = 0;
    for (const [cx, cz] of slabDrains) {
      for (let k = -2; k <= 2; k++) {
        _m.makeTranslation(cx, 0.0085, cz + k * 0.085);
        inst.setMatrixAt(i++, _m);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
  }
  // Apron linear trench drains along north (z = -1.9) and west (x = -1.9) edges
  for (const [cx, cz, w, d] of [
    [9, -1.9, 16.8, 0.26],
    [-1.9, 9, 0.26, 16.8],
  ] as const) {
    const fr = new THREE.Mesh(pool.box(w, 0.012, d), grateFrameMat);
    fr.position.set(cx, apronTop + 0.006, cz);
    root.add(fr);
  }
  {
    const n = 120;
    const instN = new THREE.InstancedMesh(pool.box(0.03, 0.012, 0.22), hm.steelMid, n);
    const instW = new THREE.InstancedMesh(pool.box(0.22, 0.012, 0.03), hm.steelMid, n);
    for (let k = 0; k < n; k++) {
      const p = 0.9 + k * (16.2 / (n - 1));
      _m.makeTranslation(p, apronTop + 0.008, -1.9);
      instN.setMatrixAt(k, _m);
      _m.makeTranslation(-1.9, apronTop + 0.008, p);
      instW.setMatrixAt(k, _m);
    }
    instN.instanceMatrix.needsUpdate = true;
    instW.instanceMatrix.needsUpdate = true;
    root.add(instN, instW);
  }

  return floorMesh;
}

// ===========================================================================
// 3. Hall shell — corrugated back walls, clerestory windows, bay numbers 01–04
// ===========================================================================

interface WallDecal {
  x: number;
  label: string;
}

interface WallFaceOpts {
  length: number;
  decals?: WallDecal[];
  door?: { x: number; w: number; h: number };
}

/**
 * Builds one corrugated graphite wall in local space: inner face at z = 0,
 * interior on +z, wall body extending to z = -0.42, spanning y = -0.08 .. 5.20.
 */
function buildWallFace(host: THREE.Group, hm: HallMats, pool: GeoPool, opts: WallFaceOpts): void {
  const L = opts.length;
  const door = opts.door;
  const cut = door ? door.w + 0.28 : 0;

  const add = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    cast = false,
    receive = false,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    if (cast) mesh.castShadow = true;
    if (receive) mesh.receiveShadow = true;
    host.add(mesh);
    return mesh;
  };

  // 1. Concrete base plinth + cap + signal-orange datum stripe
  if (!door) {
    add(pool.box(L, 1.13, 0.44), hm.base, 0, 0.485, -0.2, false, true);
    add(pool.box(L, 0.045, 0.48), hm.steelDark, 0, 1.0725, -0.2);
    add(pool.box(L, 0.06, 0.012), hm.signal, 0, 0.16, 0.026);
  } else {
    const segW = (L - cut) / 2;
    const cx = cut / 2 + segW / 2;
    for (const s of [-1, 1]) {
      add(pool.box(segW, 1.13, 0.44), hm.base, s * cx, 0.485, -0.2, false, true);
      add(pool.box(segW, 0.045, 0.48), hm.steelDark, s * cx, 1.0725, -0.2);
      add(pool.box(segW, 0.06, 0.012), hm.signal, s * cx, 0.16, 0.026);
    }
  }

  // 2. Corrugated panel backing (y 1.095 .. 4.095)
  if (!door) {
    add(pool.box(L, 3.0, 0.3), hm.graphite, 0, 2.595, -0.15, true, true);
  } else {
    const segW = (L - cut) / 2;
    const cx = cut / 2 + segW / 2;
    for (const s of [-1, 1]) add(pool.box(segW, 3.0, 0.3), hm.graphite, s * cx, 2.595, -0.15, true, true);
    const lintelTop = 4.095;
    const lintelBottom = door.h + 0.16;
    const lintelH = lintelTop - lintelBottom;
    add(pool.box(cut, lintelH, 0.3), hm.graphite, door.x, lintelBottom + lintelH / 2, -0.15, true, true);
  }

  // 3. Corrugation ribs — instanced vertical ribs on both faces (0.30 m pitch)
  const ribXs: number[] = [];
  const half = L / 2 - 0.2;
  for (let x = -half; x <= half + 1e-6; x += 0.3) {
    if (door && Math.abs(x - door.x) < cut / 2 + 0.04) continue;
    ribXs.push(x);
  }
  if (ribXs.length) {
    const ribInst = new THREE.InstancedMesh(pool.box(0.055, 2.94, 0.05), hm.rib, ribXs.length * 2);
    let idx = 0;
    for (const x of ribXs) {
      _m.makeTranslation(x, 2.595, 0.005);
      ribInst.setMatrixAt(idx++, _m);
      _m.makeTranslation(x, 2.595, -0.305);
      ribInst.setMatrixAt(idx++, _m);
    }
    ribInst.instanceMatrix.needsUpdate = true;
    host.add(ribInst);
  }

  // 4. Clerestory strip windows (dim warm emissive, below bloom threshold)
  add(pool.box(L, 0.65, 0.1), hm.window, 0, 4.625, -0.12);
  add(pool.box(L, 0.205, 0.36), hm.steelDark, 0, 4.1975, -0.16);
  add(pool.box(L, 0.21, 0.42), hm.steelDark, 0, 5.055, -0.18);
  add(pool.box(L + 0.02, 0.04, 0.46), hm.alu, 0, 5.18, -0.18);

  // 5. Window mullions (instanced, 1.5 m pitch)
  const mullXs: number[] = [];
  for (let x = -15; x <= 15.001; x += 1.5) mullXs.push(x);
  {
    const mulInst = new THREE.InstancedMesh(pool.box(0.07, 0.65, 0.1), hm.steelDark, mullXs.length);
    mullXs.forEach((x, i) => {
      _m.makeTranslation(x, 4.625, -0.04);
      mulInst.setMatrixAt(i, _m);
    });
    mulInst.instanceMatrix.needsUpdate = true;
    host.add(mulInst);
  }

  // 6. Optional sectional overhead door
  if (door) {
    const hw = door.w / 2;
    add(pool.box(0.14, door.h + 0.16, 0.36), hm.steelDark, door.x - hw - 0.07, door.h / 2, -0.02, true, false);
    add(pool.box(0.14, door.h + 0.16, 0.36), hm.steelDark, door.x + hw + 0.07, door.h / 2, -0.02, true, false);
    add(pool.box(door.w + 0.28, 0.16, 0.36), hm.steelDark, door.x, door.h + 0.08, -0.02, true, false);
    add(pool.box(cut, 0.06, 0.3), hm.steelDark, door.x, -0.025, -0.15);
    const slats = 11;
    const slatH = (door.h - 0.12) / slats;
    for (let i = 0; i < slats; i++) {
      const slat = new THREE.Mesh(pool.box(door.w - 0.04, slatH - 0.03, 0.07), hm.steelMid);
      slat.position.set(door.x, 0.06 + (i + 0.5) * slatH, 0.05);
      host.add(slat);
    }
    add(pool.box(door.w - 0.04, 0.07, 0.075), hm.signal, door.x, 0.1, 0.052);
  }

  // 7. Stenciled bay number decals (painted, lit, crisp)
  for (const d of opts.decals ?? []) {
    const tex = makeBayDecalTexture(d.label);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      transparent: true,
      roughness: 0.82,
      metalness: 0.05,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const decal = new THREE.Mesh(pool.plane(2.1, 1.25), mat);
    decal.position.set(d.x, 2.35, 0.045);
    host.add(decal);
  }
}

/**
 * Hall shell (DESIGN.md §6.2): two full-height corrugated graphite back walls
 * (z = -6, x = -6) with dim clerestory strip windows, big stenciled bay numbers
 * 01–04, wall-mounted process pipes and vertical drops. The two front sides
 * stay open in diorama (dollhouse cutaway) and are closed by buildWalkCeiling.
 * Attached to `root` (riseGroup) so it rebuilds and rises with the cartridge.
 */
export function buildHallShell(root: THREE.Group, mats: SharedMaterials, pool: GeoPool): THREE.Group {
  const g = new THREE.Group();
  root.add(g);
  const hm = createHallMats();

  // North back wall (inner face z = -6, interior toward +z)
  const north = new THREE.Group();
  north.position.set(9, 0, BACK_Z);
  g.add(north);
  buildWallFace(north, hm, pool, {
    length: HALL_LEN,
    decals: [
      { x: 6.75 - 9, label: '01' },
      { x: 15.75 - 9, label: '02' },
    ],
  });

  // West back wall (inner face x = -6, interior toward +x)
  const west = new THREE.Group();
  west.position.set(BACK_X, 0, 9);
  west.rotation.y = Math.PI / 2;
  g.add(west);
  buildWallFace(west, hm, pool, {
    length: HALL_LEN,
    decals: [
      { x: 9 - 11.25, label: '03' },
      { x: 9 - 20.25, label: '04' },
    ],
  });

  // ---- Process pipes along the back walls (behind the columns, visible between bays) ----
  const pipeLen = HALL_LEN - 1.0;
  const steelN = new THREE.Mesh(pool.cyl(0.05, 0.05, pipeLen, 12), mats.pipeSteel);
  steelN.rotation.z = Math.PI / 2;
  steelN.position.set(9, 2.34, -5.93);
  const copperN = new THREE.Mesh(pool.cyl(0.038, 0.038, pipeLen, 12), mats.machineCopper);
  copperN.rotation.z = Math.PI / 2;
  copperN.position.set(9, 2.5, -5.93);
  const steelW = new THREE.Mesh(pool.cyl(0.05, 0.05, pipeLen, 12), mats.pipeSteel);
  steelW.rotation.x = Math.PI / 2;
  steelW.position.set(-5.93, 2.34, 9);
  const copperW = new THREE.Mesh(pool.cyl(0.038, 0.038, pipeLen, 12), mats.machineCopper);
  copperW.rotation.x = Math.PI / 2;
  copperW.position.set(-5.93, 2.5, 9);
  g.add(steelN, copperN, steelW, copperW);

  // Pipe brackets at the column grid (instanced)
  {
    const bn = new THREE.InstancedMesh(pool.box(0.05, 0.36, 0.09), hm.steelDark, COL_GRID.length);
    const bw = new THREE.InstancedMesh(pool.box(0.09, 0.36, 0.05), hm.steelDark, COL_GRID.length);
    COL_GRID.forEach((p, i) => {
      _m.makeTranslation(p, 2.42, -5.95);
      bn.setMatrixAt(i, _m);
      _m.makeTranslation(-5.95, 2.42, p);
      bw.setMatrixAt(i, _m);
    });
    bn.instanceMatrix.needsUpdate = true;
    bw.instanceMatrix.needsUpdate = true;
    g.add(bn, bw);
  }

  // Vertical copper drops
  for (const p of [2.2, 11.2]) {
    const dn = new THREE.Mesh(pool.cyl(0.032, 0.032, 2.35, 10), mats.machineCopper);
    dn.position.set(p, 1.325, -5.9);
    const dw = new THREE.Mesh(pool.cyl(0.032, 0.032, 2.35, 10), mats.machineCopper);
    dw.position.set(-5.9, 1.325, p);
    g.add(dn, dw);
  }

  // ---- Wall service panels + conduit elbows (instanced, restrained) ----
  // Small painted cabinets with a dark door and a rigid conduit up to the pipe
  // manifold — the sort of unglamorous infrastructure a real hall always has.
  {
    const cabinetGeo = pool.rbox(0.34, 0.46, 0.15, 0.02, 1);
    const doorGeo = pool.box(0.29, 0.39, 0.014);
    const conduitGeo = pool.cyl(0.018, 0.018, 1.5, 8);
    const cabinets = new THREE.InstancedMesh(cabinetGeo, mats.panelLight, 4);
    const doors = new THREE.InstancedMesh(doorGeo, hm.steelDark, 4);
    const conduits = new THREE.InstancedMesh(conduitGeo, mats.pipeSteel, 4);
    let i = 0;
    const place = (x: number, y: number, z: number, ry: number): void => {
      _e.set(0, ry, 0);
      _q.setFromEuler(_e);
      _p.set(x, y, z);
      _m.compose(_p, _q, _s);
      cabinets.setMatrixAt(i, _m);
      _p.set(x + Math.sin(ry) * 0.082, y, z + Math.cos(ry) * 0.082);
      _m.compose(_p, _q, _s);
      doors.setMatrixAt(i, _m);
      _p.set(x + Math.sin(ry) * 0.02, y + 0.23 + 0.75, z + Math.cos(ry) * 0.02);
      _m.compose(_p, _q, _s);
      conduits.setMatrixAt(i, _m);
      i++;
    };
    place(1.2, 1.05, -5.8, 0);
    place(19.0, 1.05, -5.8, 0);
    place(-5.8, 1.05, 2.4, Math.PI / 2);
    place(-5.8, 1.05, 16.4, Math.PI / 2);
    for (const im of [cabinets, doors, conduits]) {
      im.instanceMatrix.needsUpdate = true;
      g.add(im);
    }
  }

  return g;
}

// ===========================================================================
// 4. Steel structure — columns, trusses, purlins, high-bay lamps, catwalks,
//    cable ladders, volumetric cones, dust motes
// ===========================================================================

/**
 * Instanced roof truss lines running along x (30 m) at the given z positions:
 * bottom chord at y = 5.2 m, top chord at y = 5.8 m, verticals + alternating
 * diagonals. Shared by buildTrusses (far half, diorama + walk) and
 * buildWalkCeiling (near half, walk only) so both halves are identical.
 */
function addTrussLines(g: THREE.Group, hm: HallMats, pool: GeoPool, zLines: readonly number[]): void {
  if (!zLines.length) return;
  const NODES = 21; // x = -6 .. 24 every 1.5 m
  const DIAG_LEN = Math.hypot(1.5, 0.56);
  const DIAG_ANG = Math.atan2(0.56, 1.5);
  const chords = new THREE.InstancedMesh(pool.box(30.0, 0.085, 0.14), hm.steelMid, zLines.length * 2);
  const verticals = new THREE.InstancedMesh(pool.box(0.045, 0.47, 0.05), hm.steelDark, zLines.length * NODES);
  const diagonals = new THREE.InstancedMesh(pool.box(DIAG_LEN, 0.042, 0.045), hm.steelDark, zLines.length * (NODES - 1));
  chords.castShadow = true;
  let ci = 0;
  let vi = 0;
  let di = 0;
  for (const z of zLines) {
    for (const y of [5.245, 5.805]) {
      _m.makeTranslation(9, y, z);
      chords.setMatrixAt(ci++, _m);
    }
    for (let k = 0; k < NODES; k++) {
      _m.makeTranslation(-6 + k * 1.5, 5.525, z);
      verticals.setMatrixAt(vi++, _m);
    }
    for (let k = 0; k < NODES - 1; k++) {
      _e.set(0, 0, k % 2 === 0 ? DIAG_ANG : -DIAG_ANG);
      _q.setFromEuler(_e);
      _p.set(-6 + k * 1.5 + 0.75, 5.525, z);
      _m.compose(_p, _q, _s);
      diagonals.setMatrixAt(di++, _m);
    }
  }
  chords.instanceMatrix.needsUpdate = true;
  verticals.instanceMatrix.needsUpdate = true;
  diagonals.instanceMatrix.needsUpdate = true;
  g.add(chords, verticals, diagonals);
}

/** Instanced purlins on all 11 x-lines (y = 5.875) spanning the z range [z0, z1]. */
function addPurlins(g: THREE.Group, hm: HallMats, pool: GeoPool, z0: number, z1: number): void {
  const len = z1 - z0;
  if (len <= 0) return;
  const purlins = new THREE.InstancedMesh(pool.box(0.055, 0.08, len), hm.steelMid, PURLIN_XS.length);
  purlins.castShadow = true;
  PURLIN_XS.forEach((x, i) => {
    _m.makeTranslation(x, 5.875, (z0 + z1) / 2);
    purlins.setMatrixAt(i, _m);
  });
  purlins.instanceMatrix.needsUpdate = true;
  g.add(purlins);
}

/**
 * H-beam perimeter columns every 4.5 m, roof trusses at y = 5.2 m with
 * verticals + diagonal web members, purlins at 5.875 m, 4 high-bay pendant
 * lamps with warm volumetric cones, catwalks at 3.2 m on the two back walls
 * with railings and a stair, vertical cable ladders on columns, ~120 dust
 * motes. Attached to `root` (riseGroup).
 *
 * Diorama cutaway: only the far half of the roof (truss lines z <= 9, indices
 * 0–3, plus the purlin run z -6..9) is built here; the near-half trusses and
 * purlin run live in buildWalkCeiling (walk only). All perimeter columns, top
 * plates, lamps, catwalks, stairs and ladders stay in both views.
 */
export function buildTrusses(root: THREE.Group, mats: SharedMaterials, pool: GeoPool): THREE.Group {
  const g = new THREE.Group();
  root.add(g);
  const hm = createHallMats();

  // ---- 1. Perimeter H-beam columns on the 4.5 m grid + corner posts ----
  const colPos: Array<{ x: number; z: number; rot: number }> = [];
  for (const p of COL_GRID) {
    colPos.push({ x: p, z: -WALL_LINE, rot: 0 });
    colPos.push({ x: p, z: FRONT_Z - 0.14, rot: 0 });
    colPos.push({ x: -WALL_LINE, z: p, rot: Math.PI / 2 });
    colPos.push({ x: FRONT_X - 0.14, z: p, rot: Math.PI / 2 });
  }
  for (const cx of [-WALL_LINE, FRONT_X - 0.14]) {
    for (const cz of [-WALL_LINE, FRONT_Z - 0.14]) colPos.push({ x: cx, z: cz, rot: 0 });
  }
  const NC = colPos.length;
  const COL_BASE_Y = 0.21;
  const colH = HALL_H - COL_BASE_Y; // 4.99 m
  const colCy = COL_BASE_Y + colH / 2;

  const baseInst = new THREE.InstancedMesh(pool.box(0.46, 0.26, 0.46), hm.base, NC);
  const plateInst = new THREE.InstancedMesh(pool.box(0.36, 0.03, 0.36), hm.steelDark, NC);
  const flangeInst = new THREE.InstancedMesh(pool.box(0.3, colH, 0.032), hm.steelDark, NC * 2);
  const webInst = new THREE.InstancedMesh(pool.box(0.032, colH, 0.21), hm.steelDark, NC);
  const collarInst = new THREE.InstancedMesh(pool.box(0.34, 0.07, 0.34), hm.yellow, NC);
  flangeInst.castShadow = true;
  webInst.castShadow = true;
  baseInst.receiveShadow = true;
  plateInst.receiveShadow = true;

  colPos.forEach((c, i) => {
    _e.set(0, c.rot, 0);
    const q = new THREE.Quaternion().setFromEuler(_e);
    const place = (im: THREE.InstancedMesh, idx: number, x: number, y: number, z: number): void => {
      _p.set(x, y, z);
      _m.compose(_p, q, _s);
      im.setMatrixAt(idx, _m);
    };
    place(baseInst, i, c.x, 0.05, c.z);
    place(plateInst, i, c.x, 0.195, c.z);
    place(webInst, i, c.x, colCy, c.z);
    place(collarInst, i, c.x, 0.4, c.z);
    const ox = c.rot === 0 ? 0 : 0.105;
    const oz = c.rot === 0 ? 0.105 : 0;
    place(flangeInst, i * 2, c.x + ox, colCy, c.z + oz);
    place(flangeInst, i * 2 + 1, c.x - ox, colCy, c.z - oz);
  });
  for (const im of [baseInst, plateInst, flangeInst, webInst, collarInst]) {
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }

  // ---- 2. Wall top plates (carry the truss ends) ----
  for (const [w, d, x, z] of [
    [30.6, 0.34, 9, -WALL_LINE],
    [30.6, 0.34, 9, FRONT_Z - 0.14],
    [0.34, 30.6, -WALL_LINE, 9],
    [0.34, 30.6, FRONT_X - 0.14, 9],
  ] as const) {
    const plate = new THREE.Mesh(pool.box(w, 0.14, d), hm.steelDark);
    plate.position.set(x, HALL_H - 0.07, z);
    g.add(plate);
  }

  // ---- 3. Roof trusses — FAR half only in diorama (z <= 9, lines 0–3); near half is in buildWalkCeiling ----
  addTrussLines(g, hm, pool, COL_GRID.filter((z) => z <= TRUSS_CUT_Z));

  // ---- 4. Purlins — all 11 x-lines over the kept far half (z -6..9); near run is in buildWalkCeiling ----
  addPurlins(g, hm, pool, ROOF_Z_MIN, TRUSS_CUT_Z);

  // ---- 5. High-bay pendant lamps + warm volumetric cones ----
  const shadeGeo = new THREE.CylinderGeometry(0.085, 0.34, 0.24, 20, 1, true);
  const lensGeo = new THREE.CircleGeometry(0.3, 20);
  const stemGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.4, 8);
  const canopyGeo = new THREE.BoxGeometry(0.16, 0.07, 0.16);
  const collarGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.05, 12);
  const coneGeo = new THREE.CylinderGeometry(0.28, 1.65, 4.4, 24, 1, true);
  const shadeMat = new THREE.MeshStandardMaterial({
    color: '#C6CACE',
    roughness: 0.40,
    metalness: 0.45,
    side: THREE.DoubleSide,
  });
  const cone = createVolumetricConeMaterial('#F2F6FF', 0.05);
  cone.uniforms.uIntensity.value = 0.05;
  cone.uniforms.uColor.value.set('#F2F6FF');

  const NL = LAMP_POS.length;
  const stemInst = new THREE.InstancedMesh(stemGeo, hm.steelDark, NL);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, hm.steelDark, NL);
  const lampCollarInst = new THREE.InstancedMesh(collarGeo, hm.steelDark, NL);
  const shadeInst = new THREE.InstancedMesh(shadeGeo, shadeMat, NL);
  const lensInst = new THREE.InstancedMesh(lensGeo, hm.lampLens, NL);
  _e.set(Math.PI / 2, 0, 0);
  const lensQ = new THREE.Quaternion().setFromEuler(_e);
  const idQ = new THREE.Quaternion();
  LAMP_POS.forEach(([lx, lz], i) => {
    // Lamps on the far side hang from the kept truss above (short stem + canopy
    // under the bottom chord). Near-side lamps sit under a removed truss line in
    // diorama, so they hang from a slim drop rod up to the roof plane (y = 6.0),
    // where it meets the walk-mode ceiling deck — nothing floats.
    const near = lz > TRUSS_CUT_Z;
    const stemLen = near ? 1.2 : 0.4;
    _s.set(1, stemLen / 0.4, 1);
    _p.set(lx, 4.8 + stemLen / 2, lz);
    _m.compose(_p, idQ, _s);
    stemInst.setMatrixAt(i, _m);
    _s.set(1, 1, 1);
    _p.set(lx, near ? 5.96 : 5.16, lz);
    _m.compose(_p, idQ, _s);
    canopyInst.setMatrixAt(i, _m);
    _p.set(lx, 4.8, lz);
    _m.compose(_p, idQ, _s);
    lampCollarInst.setMatrixAt(i, _m);
    _p.set(lx, 4.68, lz);
    _m.compose(_p, idQ, _s);
    shadeInst.setMatrixAt(i, _m);
    _p.set(lx, 4.562, lz);
    _m.compose(_p, lensQ, _s);
    lensInst.setMatrixAt(i, _m);

    const coneMesh = new THREE.Mesh(coneGeo, cone.material);
    coneMesh.position.set(lx, 2.35, lz);
    coneMesh.renderOrder = 2;
    g.add(coneMesh);
  });
  for (const im of [stemInst, canopyInst, lampCollarInst, shadeInst, lensInst]) {
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }

  // ---- 6. Catwalks at y = 3.2 m along the west and north walls ----
  const CAT_Y = 3.2;
  const catDeckMat = hm.steelDark;
  // West catwalk deck: x -5.72..-4.76, z -5.72..22.5
  const westDeck = new THREE.Mesh(pool.box(0.96, 0.055, 28.22), catDeckMat);
  westDeck.position.set(-5.24, CAT_Y, 8.39);
  westDeck.castShadow = true;
  westDeck.receiveShadow = true;
  // North catwalk deck: x -4.76..22.5, z -5.72..-4.76
  const northDeck = new THREE.Mesh(pool.box(27.26, 0.055, 0.96), catDeckMat);
  northDeck.position.set(8.87, CAT_Y, -5.24);
  northDeck.castShadow = true;
  northDeck.receiveShadow = true;
  g.add(westDeck, northDeck);
  // Under-deck beams
  const westBeam = new THREE.Mesh(pool.box(0.1, 0.14, 28.22), mats.wallBeam);
  westBeam.position.set(-5.24, 3.1, 8.39);
  const northBeam = new THREE.Mesh(pool.box(27.26, 0.14, 0.1), mats.wallBeam);
  northBeam.position.set(8.87, 3.1, -5.24);
  g.add(westBeam, northBeam);

  // Diagonal support struts from the wall columns to the deck edges
  {
    const STRUT_LEN = 1.144;
    const STRUT_ANG = 0.385;
    const westStruts = new THREE.InstancedMesh(pool.box(STRUT_LEN, 0.055, 0.055), hm.steelDark, COL_GRID.length);
    const northStruts = new THREE.InstancedMesh(pool.box(0.055, 0.055, STRUT_LEN), hm.steelDark, COL_GRID.length);
    COL_GRID.forEach((p, i) => {
      _e.set(0, 0, STRUT_ANG);
      _q.setFromEuler(_e);
      _p.set(-5.33, 2.935, p);
      _m.compose(_p, _q, _s);
      westStruts.setMatrixAt(i, _m);
      _e.set(-STRUT_ANG, 0, 0);
      _q.setFromEuler(_e);
      _p.set(p, 2.935, -5.33);
      _m.compose(_p, _q, _s);
      northStruts.setMatrixAt(i, _m);
    });
    westStruts.instanceMatrix.needsUpdate = true;
    northStruts.instanceMatrix.needsUpdate = true;
    g.add(westStruts, northStruts);
  }

  // Railings on the hall side of both catwalks (orange top rail)
  const RAIL_Y = CAT_Y + 1.05;
  const railLen = 27.24;
  const railC = 8.81;
  const postXs: number[] = [];
  for (let k = 0; k < 19; k++) postXs.push(-4.79 + k * (railLen / 18));
  {
    const posts = new THREE.InstancedMesh(pool.box(0.045, 1.05, 0.045), hm.steelDark, postXs.length * 2);
    let i = 0;
    for (const p of postXs) {
      _m.makeTranslation(-4.79, CAT_Y + 0.0275 + 0.525, p);
      posts.setMatrixAt(i++, _m);
      _m.makeTranslation(p, CAT_Y + 0.0275 + 0.525, -4.79);
      posts.setMatrixAt(i++, _m);
    }
    posts.instanceMatrix.needsUpdate = true;
    g.add(posts);
  }
  // West rails (safety-yellow top rail, steel mid rail, dark kick plate)
  for (const [w, h, d, y, mat] of [
    [0.05, 0.05, railLen, RAIL_Y, hm.yellow],
    [0.035, 0.035, railLen, CAT_Y + 0.53, hm.steelMid],
    [0.025, 0.11, railLen, CAT_Y + 0.09, hm.steelDark],
  ] as const) {
    const rail = new THREE.Mesh(pool.box(w, h, d), mat);
    rail.position.set(-4.79, y, railC);
    g.add(rail);
    const railN = new THREE.Mesh(pool.box(d, h, w), mat);
    railN.position.set(railC, y, -4.79);
    g.add(railN);
  }

  // Stair from floor up to the east end of the north catwalk (12 risers)
  {
    const steps = 12;
    const rise = CAT_Y / steps;
    const run = 0.27;
    const stairX = 21.4;
    const stairZ = -4.35;
    const treads = new THREE.InstancedMesh(pool.box(run, 0.045, 0.82), hm.steelMid, steps);
    for (let k = 0; k < steps; k++) {
      _m.makeTranslation(stairX - (steps - 1 - k) * run - run / 2, (k + 1) * rise - 0.0225, stairZ);
      treads.setMatrixAt(k, _m);
    }
    treads.instanceMatrix.needsUpdate = true;
    g.add(treads);
    // Stringers
    for (const dz of [-0.43, 0.43]) {
      const str = new THREE.Mesh(pool.box(4.554, 0.22, 0.05), hm.steelDark);
      str.position.set(19.8, 1.67, stairZ + dz);
      str.rotation.z = 0.755;
      g.add(str);
    }
    // Handrail (hall side) + posts
    const hand = new THREE.Mesh(pool.box(4.17, 0.045, 0.045), hm.yellow);
    hand.position.set(19.78, 2.685, stairZ + 0.43);
    hand.rotation.z = 0.778;
    g.add(hand);
    for (const [px, py] of [
      [18.4, 0.85],
      [19.8, 2.22],
      [21.2, 3.6],
    ] as const) {
      const post = new THREE.Mesh(pool.box(0.045, 1.0, 0.045), hm.steelDark);
      post.position.set(px, py, stairZ + 0.43);
      g.add(post);
    }
  }

  // ---- 7. Cable ladders on six columns + vertical cable runs (instanced) ----
  const ladderRungs: Array<{ x: number; y: number; z: number; alongZ: boolean }> = [];
  const ladderCols = [0, 9, 18];
  {
    const railN = new THREE.InstancedMesh(pool.box(0.035, 4.0, 0.04), hm.steelMid, ladderCols.length * 2);
    const railW = new THREE.InstancedMesh(pool.box(0.04, 4.0, 0.035), hm.steelMid, ladderCols.length * 2);
    const cables = new THREE.InstancedMesh(pool.cyl(0.02, 0.02, 4.0, 8), hm.rubber, ladderCols.length * 4);
    let rni = 0;
    let rwi = 0;
    let ci = 0;
    ladderCols.forEach((p) => {
      // North wall column at (p, -5.86): ladder on the interior face
      for (let k = 0; k <= 12; k++) ladderRungs.push({ x: p, y: 0.8 + k * 0.32, z: -5.665, alongZ: false });
      for (const sx of [-0.17, 0.17]) {
        _m.makeTranslation(p + sx, 2.6, -5.665);
        railN.setMatrixAt(rni++, _m);
      }
      for (const sx of [-0.06, 0.07]) {
        _m.makeTranslation(p + sx, 2.6, -5.62);
        cables.setMatrixAt(ci++, _m);
      }
      // West wall column at (-5.86, p)
      for (let k = 0; k <= 12; k++) ladderRungs.push({ x: -5.665, y: 0.8 + k * 0.32, z: p, alongZ: true });
      for (const sz of [-0.17, 0.17]) {
        _m.makeTranslation(-5.665, 2.6, p + sz);
        railW.setMatrixAt(rwi++, _m);
      }
      for (const sz of [-0.06, 0.07]) {
        _m.makeTranslation(-5.62, 2.6, p + sz);
        cables.setMatrixAt(ci++, _m);
      }
    });
    railN.instanceMatrix.needsUpdate = true;
    railW.instanceMatrix.needsUpdate = true;
    cables.instanceMatrix.needsUpdate = true;
    g.add(railN, railW, cables);
  }
  {
    const rN = ladderRungs.filter((r) => !r.alongZ);
    const rW = ladderRungs.filter((r) => r.alongZ);
    const instN = new THREE.InstancedMesh(pool.box(0.34, 0.028, 0.035), hm.steelMid, rN.length);
    rN.forEach((r, i) => {
      _m.makeTranslation(r.x, r.y, r.z);
      instN.setMatrixAt(i, _m);
    });
    instN.instanceMatrix.needsUpdate = true;
    const instW = new THREE.InstancedMesh(pool.box(0.035, 0.028, 0.34), hm.steelMid, rW.length);
    rW.forEach((r, i) => {
      _m.makeTranslation(r.x, r.y, r.z);
      instW.setMatrixAt(i, _m);
    });
    instW.instanceMatrix.needsUpdate = true;
    g.add(instN, instW);
  }

  // ---- 8. Dust motes (THREE.Points, low alpha, warm) ----
  {
    const N = 120;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = 0.6 + hash01(i * 3 + 1) * 16.8;
      pos[i * 3 + 1] = 0.8 + hash01(i * 3 + 2) * 3.8;
      pos[i * 3 + 2] = 0.6 + hash01(i * 3 + 3) * 16.8;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dotTex = makeDotTexture();
    const mat = new THREE.PointsMaterial({
      map: dotTex,
      color: '#DCE8F5',
      size: 0.045,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    g.add(pts);
  }

  return g;
}

// ===========================================================================
// 5. Cutaway structural walls (16x16 grid -> map18) + hall shell call
// ===========================================================================

/**
 * Connected structural cutaway walls: dark steel kick-plate, matte graphite
 * concrete panels with sharp 0.025 bevels, dark-steel pilasters with anodized
 * aluminum flanges, anodized aluminum top coping (no glowing caps) and a thin
 * signal-orange base strip. Also builds the hall shell on `root`.
 */
export function buildArchitecturalWalls(
  root: THREE.Group,
  gridMap: number[][],
  mats: SharedMaterials,
  pool: GeoPool,
): void {
  // Hall shell always builds (back walls, bay numbers, clerestory windows, pipes).
  buildHallShell(root, mats, pool);

  const hm = createHallMats();

  const isWall = (x: number, y: number): boolean => {
    if (x < 0 || x >= MAP || y < 0 || y >= MAP) return false;
    const v = gridMap[y][x];
    return v !== 0 && !(v >= 1 && v <= 40);
  };

  const wallCells: Array<[number, number]> = [];
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      if (isWall(x, y)) wallCells.push([x, y]);
    }
  }
  if (!wallCells.length) return;

  const PLINTH_T = 0.28;
  const PLINTH_H = 0.24;
  const PANEL_T = 0.1;
  const TRANSOM_H = 0.036;
  const COPING_H = 0.05;
  const COPING_T = 0.24;
  const PILASTER_W = 0.24;
  const PANEL_H_BASE = WALL_H - PLINTH_H - COPING_H;

  // 1. Identify structural I-beam pilaster positions (corners, junctions, endpoints, bay piers).
  const pilasters: Array<[number, number]> = [];
  const pilasterKeys = new Set<number>();
  for (const [x, y] of wallCells) {
    const n = isWall(x, y - 1);
    const s = isWall(x, y + 1);
    const w = isWall(x - 1, y);
    const e = isWall(x + 1, y);
    const hasH = w || e;
    const hasV = n || s;
    const deg = (n ? 1 : 0) + (s ? 1 : 0) + (w ? 1 : 0) + (e ? 1 : 0);

    const isCornerOrJunction = hasH && hasV;
    const isEndpointOrIsolated = deg <= 1;
    const isBayPier =
      ((hasH && !hasV && x % 3 === 0) || (hasV && !hasH && y % 3 === 0)) &&
      !(x === 1 || x === MAP - 2 || y === 1 || y === MAP - 2);

    if (isCornerOrJunction || isEndpointOrIsolated || isBayPier) {
      pilasters.push([x, y]);
      pilasterKeys.add(y * MAP + x);
    }
  }

  // 2. Collect horizontal and vertical contiguous spans.
  interface Span {
    cx: number;
    cz: number;
    len: number;
    horiz: boolean;
    outer: boolean;
  }
  const spans: Span[] = [];

  for (let y = 0; y < MAP; y++) {
    let x = 0;
    while (x < MAP) {
      if (!isWall(x, y)) {
        x++;
        continue;
      }
      const x0 = x;
      while (x + 1 < MAP && isWall(x + 1, y)) x++;
      const x1 = x;
      if (x1 > x0) {
        spans.push({
          cx: (x0 + x1) * 0.5 + 0.5,
          cz: y + 0.5,
          len: x1 - x0 + PLINTH_T,
          horiz: true,
          outer: y === 0 || y === MAP - 1,
        });
      }
      x++;
    }
  }

  for (let x = 0; x < MAP; x++) {
    let y = 0;
    while (y < MAP) {
      if (!isWall(x, y)) {
        y++;
        continue;
      }
      const y0 = y;
      while (y + 1 < MAP && isWall(x, y + 1)) y++;
      const y1 = y;
      if (y1 > y0) {
        spans.push({
          cx: x + 0.5,
          cz: (y0 + y1) * 0.5 + 0.5,
          len: y1 - y0 + PLINTH_T,
          horiz: false,
          outer: x === 0 || x === MAP - 1,
        });
      }
      y++;
    }
  }

  for (const sp of spans) {
    const wallTop = sp.outer ? 0.94 : WALL_H;
    const panelH = wallTop - PLINTH_H - COPING_H;
    const bw = sp.horiz ? sp.len : PLINTH_T;
    const bd = sp.horiz ? PLINTH_T : sp.len;

    // Dark steel kick-plate
    const plinth = new THREE.Mesh(pool.rbox(bw, PLINTH_H, bd, 0.014, 1), mats.wallPlinth);
    plinth.position.set(sp.cx, PLINTH_H * 0.5, sp.cz);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    root.add(plinth);

    // Signal-orange thin base strip at the foot of the panel
    const sw = sp.horiz ? sp.len - 0.02 : PANEL_T + 0.02;
    const sd = sp.horiz ? PANEL_T + 0.02 : sp.len - 0.02;
    const strip = new THREE.Mesh(pool.box(sw, 0.03, sd), hm.signal);
    strip.position.set(sp.cx, PLINTH_H + 0.015, sp.cz);
    root.add(strip);

    // Matte graphite concrete panel with sharp 0.025 bevel
    const pw = sp.horiz ? sp.len - 0.04 : PANEL_T;
    const pd = sp.horiz ? PANEL_T : sp.len - 0.04;
    const panel = new THREE.Mesh(pool.rbox(pw, panelH, pd, 0.025, 1), hm.panel);
    panel.position.set(sp.cx, PLINTH_H + panelH * 0.5, sp.cz);
    panel.castShadow = true;
    panel.receiveShadow = true;
    root.add(panel);

    // Slim dark-steel mid transom bar
    const mw = sp.horiz ? sp.len - 0.06 : PANEL_T + 0.035;
    const md = sp.horiz ? PANEL_T + 0.035 : sp.len - 0.06;
    const transom = new THREE.Mesh(pool.box(mw, TRANSOM_H, md), mats.wallBeam);
    transom.position.set(sp.cx, PLINTH_H + panelH * 0.52, sp.cz);
    root.add(transom);

    // Anodized aluminum top coping (no emissive caps)
    const cw = sp.horiz ? sp.len : COPING_T;
    const cd = sp.horiz ? COPING_T : sp.len;
    const coping = new THREE.Mesh(pool.rbox(cw, COPING_H, cd, 0.012, 1), mats.wallCoping);
    coping.position.set(sp.cx, wallTop - COPING_H * 0.5, sp.cz);
    coping.castShadow = true;
    root.add(coping);
  }

  // 3. Instanced slim panel-seam mullions every 1 m along wall runs
  const hMullions: Array<{ x: number; z: number; h: number }> = [];
  const vMullions: Array<{ x: number; z: number; h: number }> = [];
  for (const [x, y] of wallCells) {
    if (pilasterKeys.has(y * MAP + x)) continue;
    const outer = x === 0 || x === MAP - 1 || y === 0 || y === MAP - 1;
    const wallTop = outer ? 0.94 : WALL_H;
    const h = wallTop - PLINTH_H - COPING_H;
    if (isWall(x - 1, y) || isWall(x + 1, y)) hMullions.push({ x: x + 0.5, z: y + 0.5, h });
    if (isWall(x, y - 1) || isWall(x, y + 1)) vMullions.push({ x: x + 0.5, z: y + 0.5, h });
  }
  if (hMullions.length) {
    const inst = new THREE.InstancedMesh(pool.box(0.055, PANEL_H_BASE, PANEL_T + 0.04), mats.wallBeam, hMullions.length);
    hMullions.forEach((ml, i) => {
      _p.set(ml.x, PLINTH_H + ml.h * 0.5, ml.z);
      _s.set(1, ml.h / PANEL_H_BASE, 1);
      _m.compose(_p, _q.identity(), _s);
      inst.setMatrixAt(i, _m);
    });
    _s.set(1, 1, 1);
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
  }
  if (vMullions.length) {
    const inst = new THREE.InstancedMesh(pool.box(PANEL_T + 0.04, PANEL_H_BASE, 0.055), mats.wallBeam, vMullions.length);
    vMullions.forEach((ml, i) => {
      _p.set(ml.x, PLINTH_H + ml.h * 0.5, ml.z);
      _s.set(1, ml.h / PANEL_H_BASE, 1);
      _m.compose(_p, _q.identity(), _s);
      inst.setMatrixAt(i, _m);
    });
    _s.set(1, 1, 1);
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
  }

  // 4. Instanced structural dark-steel pilasters (aluminum flanges, orange base collar)
  if (pilasters.length) {
    const colH = WALL_H + 0.02;
    const pBase = new THREE.InstancedMesh(pool.box(PILASTER_W + 0.08, PLINTH_H + 0.02, PILASTER_W + 0.08), mats.wallPlinth, pilasters.length);
    const pCollar = new THREE.InstancedMesh(pool.box(PILASTER_W + 0.06, 0.035, PILASTER_W + 0.06), hm.signal, pilasters.length);
    const pCore = new THREE.InstancedMesh(pool.box(PILASTER_W * 0.66, colH, PILASTER_W * 0.66), mats.wallBeam, pilasters.length);
    const pFlangeA = new THREE.InstancedMesh(pool.box(PILASTER_W + 0.04, colH, 0.045), mats.wallCoping, pilasters.length);
    const pFlangeB = new THREE.InstancedMesh(pool.box(0.045, colH, PILASTER_W + 0.04), mats.wallCoping, pilasters.length);

    for (const im of [pBase, pCore, pFlangeA, pFlangeB]) {
      im.castShadow = true;
      im.receiveShadow = true;
    }

    pilasters.forEach(([x, y], i) => {
      const outer = x === 0 || x === MAP - 1 || y === 0 || y === MAP - 1;
      const hScale = outer ? 0.96 / colH : 1;
      const px = x + 0.5;
      const pz = y + 0.5;
      _q.identity();
      _s.set(1, 1, 1);

      _m.makeTranslation(px, (PLINTH_H + 0.02) * 0.5, pz);
      pBase.setMatrixAt(i, _m);

      _m.makeTranslation(px, PLINTH_H + 0.0175, pz);
      pCollar.setMatrixAt(i, _m);

      _p.set(px, colH * hScale * 0.5, pz);
      _s.set(1, hScale, 1);
      _m.compose(_p, _q, _s);
      pCore.setMatrixAt(i, _m);
      pFlangeA.setMatrixAt(i, _m);
      pFlangeB.setMatrixAt(i, _m);
    });
    _s.set(1, 1, 1);
    for (const im of [pBase, pCollar, pCore, pFlangeA, pFlangeB]) {
      im.instanceMatrix.needsUpdate = true;
      root.add(im);
    }
  }
}

// ===========================================================================
// 6. Bridge crane — brushed aluminum + signal-orange accents
// ===========================================================================

/**
 * Animated overhead bridge crane spanning the slab: twin brushed-aluminum box
 * girders on dark-anodized end trucks, runway beams on slim stanchions, a
 * traversing trolley with cable, orange hook block and small orange beacon.
 */
export function buildBridgeCrane(root: THREE.Group, mats: SharedMaterials, pool: GeoPool): BridgeCraneRig {
  const group = new THREE.Group();
  root.add(group);
  const hm = createHallMats();

  const railY = 3.95;
  const RX = [0.9, 17.1] as const;

  // Runway beams + rails + stanchions
  for (const rx of RX) {
    const runway = new THREE.Mesh(pool.box(0.14, 0.24, 17.6), hm.steelMid);
    runway.position.set(rx, railY - 0.12, 9);
    runway.castShadow = true;
    group.add(runway);

    const railTop = new THREE.Mesh(pool.box(0.07, 0.05, 17.6), hm.alu);
    railTop.position.set(rx, railY + 0.025, 9);
    group.add(railTop);

    for (const ez of [0.32, 17.68]) {
      const stop = new THREE.Mesh(pool.box(0.16, 0.12, 0.08), hm.signal);
      stop.position.set(rx, railY + 0.08, ez);
      group.add(stop);
    }
    for (const cz of [0.8, 6.2, 11.8, 17.2]) {
      const col = new THREE.Mesh(pool.box(0.16, railY - 0.24, 0.16), hm.steelDark);
      col.position.set(rx, (railY - 0.24) / 2, cz);
      col.castShadow = true;
      group.add(col);
      const foot = new THREE.Mesh(pool.box(0.32, 0.1, 0.32), hm.base);
      foot.position.set(rx, 0.05, cz);
      group.add(foot);
      const corbel = new THREE.Mesh(pool.box(0.3, 0.1, 0.3), hm.steelDark);
      corbel.position.set(rx, railY - 0.29, cz);
      group.add(corbel);
    }
  }

  // Bridge (twin brushed-aluminum girders, animated in z by twin.ts)
  const bridge = new THREE.Group();
  bridge.position.set(9, railY + 0.1, 4.2);
  for (const dz of [-0.2, 0.2]) {
    const girder = new THREE.Mesh(pool.box(16.2, 0.16, 0.09), hm.alu);
    girder.position.set(0, 0, dz);
    girder.castShadow = true;
    bridge.add(girder);
  }
  for (const gx of [-6.6, -2.2, 2.2, 6.6]) {
    const tie = new THREE.Mesh(pool.box(0.08, 0.08, 0.5), hm.steelDark);
    tie.position.set(gx, 0.02, 0);
    bridge.add(tie);
  }
  for (const sx of [-8.02, 8.02]) {
    const truck = new THREE.Mesh(pool.box(0.24, 0.16, 0.66), hm.steelDark);
    truck.position.set(sx, -0.06, 0);
    truck.castShadow = true;
    bridge.add(truck);
    const stop = new THREE.Mesh(pool.box(0.1, 0.08, 0.6), hm.signal);
    stop.position.set(sx * 0.93, 0.06, 0);
    bridge.add(stop);
  }
  group.add(bridge);

  // Traversing hoist trolley (animated in x by twin.ts)
  const trolley = new THREE.Group();
  trolley.position.set(0, 0.16, 0);
  const carriage = new THREE.Mesh(pool.rbox(0.78, 0.18, 0.66, 0.02, 1), hm.steelDark);
  carriage.castShadow = true;
  trolley.add(carriage);
  for (const sx of [-0.41, 0.41]) {
    const side = new THREE.Mesh(pool.box(0.04, 0.16, 0.5), hm.signal);
    side.position.set(sx, 0, 0);
    trolley.add(side);
  }
  const drum = new THREE.Mesh(pool.cyl(0.11, 0.11, 0.4, 12), mats.machineSteel);
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0, -0.08, 0);
  trolley.add(drum);
  const cable = new THREE.Mesh(pool.cyl(0.014, 0.014, 0.86, 8), mats.machineSteel);
  cable.position.set(0, -0.52, 0);
  trolley.add(cable);
  const hookBlock = new THREE.Mesh(pool.rbox(0.2, 0.22, 0.16, 0.025, 1), hm.yellow);
  hookBlock.position.set(0, -0.98, 0);
  hookBlock.castShadow = true;
  trolley.add(hookBlock);
  const hook = new THREE.Mesh(pool.torus(0.07, 0.022, 8, 16), hm.steelMid);
  hook.position.set(0, -1.14, 0);
  hook.rotation.y = Math.PI / 2;
  trolley.add(hook);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#FF5A1F',
    emissive: new THREE.Color('#FF5A1F'),
    emissiveIntensity: 0.9,
    roughness: 0.35,
    metalness: 0.2,
  });
  const beacon = new THREE.Mesh(pool.sphere(0.045, 8, 8), beaconMat);
  beacon.position.set(0, 0.13, 0);
  trolley.add(beacon);
  bridge.add(trolley);

  return { group, bridge, trolley };
}

// ===========================================================================
// 7. Industrial bays — substation, guardrails, steel structure & set dressing
// ===========================================================================

/**
 * Purposeful bay infrastructure: compact substation transformer rack, tubular
 * safety guardrails framing the main aisle corners, plus the full steel
 * structure (buildTrusses) and hall-edge set dressing (buildSetDressing).
 */
export function buildIndustrialBays(
  root: THREE.Group,
  gridMap: number[][],
  mats: SharedMaterials,
  pool: GeoPool,
): void {
  const g = new THREE.Group();
  root.add(g);
  const hm = createHallMats();

  // ---- Steel structure + set dressing (attached to the same riseGroup root) ----
  buildTrusses(root, mats, pool);
  buildSetDressing(root, gridMap, mats, pool);

  // ---- Compact substation HV transformer rack in the clearest corner bay ----
  const candidates: Array<{ x: number; y: number }> = [];
  for (const [cx, cy] of [
    [1.75, 1.75],
    [16.25, 1.75],
    [1.75, 16.25],
    [16.25, 16.25],
  ]) {
    if (gridMap[Math.floor(cy)]?.[Math.floor(cx)] === 0 && clearanceAt(gridMap, cx, cy) >= 0.65) {
      candidates.push({ x: cx, y: cy });
    }
  }
  const subPos = candidates[0];
  if (subPos) {
    const sub = new THREE.Group();
    sub.position.set(subPos.x, 0, subPos.y);
    const pad = new THREE.Mesh(pool.rbox(0.92, 0.04, 0.72, 0.01, 1), mats.bayPad);
    pad.position.y = 0.02;
    pad.receiveShadow = true;
    const cab = new THREE.Mesh(pool.rbox(0.76, 0.78, 0.54, 0.02, 1), hm.steelDark);
    cab.position.y = 0.43;
    cab.castShadow = true;
    cab.receiveShadow = true;
    sub.add(pad, cab);
    // Brushed aluminum cooling fins + copper HV insulators
    for (let i = -1; i <= 1; i++) {
      const fin = new THREE.Mesh(pool.box(0.04, 0.56, 0.6), hm.alu);
      fin.position.set(i * 0.16, 0.42, 0);
      sub.add(fin);
      const insulator = new THREE.Mesh(pool.cyl(0.035, 0.042, 0.16, 10), mats.machineCopper);
      insulator.position.set(i * 0.18, 0.9, 0);
      sub.add(insulator);
    }
    // Brushed aluminum top cap + bone warning plate
    const cap = new THREE.Mesh(pool.box(0.8, 0.03, 0.58), hm.alu);
    cap.position.set(0, 0.835, 0);
    sub.add(cap);
    const label = new THREE.Mesh(pool.box(0.24, 0.14, 0.012), hm.bone);
    label.position.set(-0.18, 0.56, 0.276);
    sub.add(label);
    // Calm verification-green status strip (small, calm, no bloom)
    const statusMat = new THREE.MeshStandardMaterial({
      color: '#0E0E10',
      emissive: '#3DDC97',
      emissiveIntensity: 1.1,
      roughness: 0.4,
      metalness: 0.1,
    });
    const led = new THREE.Mesh(pool.box(0.24, 0.024, 0.02), statusMat);
    led.position.set(0.14, 0.72, 0.28);
    sub.add(led);
    // Signal-orange danger plate beside the strip
    const warn = new THREE.Mesh(pool.box(0.08, 0.08, 0.016), hm.signal);
    warn.position.set(0.25, 0.56, 0.278);
    sub.add(warn);
    g.add(sub);
  }

  // ---- Tubular safety guardrails framing the central main aisle corners ----
  {
    const rails: Array<{ x: number; z: number; rot: number }> = [];
    for (const [gx, gz, rot] of [
      [1.4, 8.2, 0],
      [16.6, 9.8, 0],
      [8.2, 1.4, Math.PI / 2],
      [9.8, 16.6, Math.PI / 2],
    ] as const) {
      if (gridMap[Math.floor(gz)]?.[Math.floor(gx)] !== 0) continue;
      if (clearanceAt(gridMap, gx, gz) < 0.8) continue;
      rails.push({ x: gx, z: gz, rot });
    }
    if (rails.length) {
      const postInst = new THREE.InstancedMesh(pool.cyl(0.026, 0.026, 0.5, 8), hm.yellow, rails.length * 2);
      const barInst = new THREE.InstancedMesh(pool.cyl(0.02, 0.02, 0.78, 8), hm.yellow, rails.length * 2);
      const plateInst = new THREE.InstancedMesh(pool.box(0.16, 0.022, 0.16), hm.steelDark, rails.length * 2);
      postInst.castShadow = true;
      _e.set(0, 0, Math.PI / 2);
      const qz = new THREE.Quaternion().setFromEuler(_e);
      const qy = new THREE.Quaternion();
      let pi = 0;
      let bi = 0;
      let li = 0;
      for (const rp of rails) {
        _e.set(0, rp.rot, 0);
        qy.setFromEuler(_e);
        for (const lx of [-0.36, 0.36]) {
          const px = rp.x + lx * Math.cos(rp.rot);
          const pz = rp.z - lx * Math.sin(rp.rot);
          _p.set(px, 0.25, pz);
          _m.compose(_p, qy, _s);
          postInst.setMatrixAt(pi++, _m);
          _p.set(px, 0.012, pz);
          _m.compose(_p, qy, _s);
          plateInst.setMatrixAt(li++, _m);
        }
        const qBar = qy.clone().multiply(qz);
        for (const ry of [0.28, 0.46]) {
          _p.set(rp.x, ry, rp.z);
          _m.compose(_p, qBar, _s);
          barInst.setMatrixAt(bi++, _m);
        }
      }
      postInst.instanceMatrix.needsUpdate = true;
      barInst.instanceMatrix.needsUpdate = true;
      plateInst.instanceMatrix.needsUpdate = true;
      g.add(postInst, barInst, plateInst);
    }
  }

  // ---- Operator silhouette (1.8 m scale reference) on the open floor ----
  buildOperatorSilhouette(g, gridMap, pool);

  // ---- CAD dimension callouts (group `dimensions`, toggled with labels) ----
  buildDimensions(root, mats, pool);
}

/**
 * 1.8 m operator silhouette (WS6 scale reference): dark matte graphite figure
 * (legs + torso cylinders, shoulder/head spheres, hanging arms) planted on a
 * clear open-floor spot that keeps >= 0.9 m rail clearance from every solid
 * tile. Returns null when no candidate spot is open.
 */
function buildOperatorSilhouette(root: THREE.Group, gridMap: number[][], pool: GeoPool): THREE.Group | null {
  const spots: ReadonlyArray<readonly [number, number]> = [
    [2.4, 15.2],
    [2.6, 2.6],
    [15.4, 15.2],
    [15.4, 2.6],
    [2.6, 9.2],
    [15.4, 9.2],
    [9.2, 2.6],
  ];
  const spot = spots.find(
    ([x, z]) => gridMap[Math.floor(z)]?.[Math.floor(x)] === 0 && clearanceAt(gridMap, x, z) >= 0.9,
  );
  if (!spot) return null;

  const fig = new THREE.Group();
  fig.name = 'operator-silhouette';
  fig.position.set(spot[0], 0, spot[1]);
  const mat = new THREE.MeshStandardMaterial({ color: '#2E3640', roughness: 0.78, metalness: 0.08 });
  const vestMat = new THREE.MeshStandardMaterial({ color: '#E8B414', roughness: 0.62, metalness: 0.05 });
  const bandMat = new THREE.MeshStandardMaterial({ color: '#D8DCE0', roughness: 0.35, metalness: 0.55 });
  const add = (
    geo: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    rz = 0,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    m.castShadow = true;
    fig.add(m);
    return m;
  };

  // Feet + legs (0.00 -> 0.86 m)
  for (const sx of [-0.1, 0.1]) {
    add(pool.box(0.11, 0.05, 0.24), sx, 0.025, 0.035);
    add(pool.cyl(0.072, 0.058, 0.82, 10), sx, 0.45, 0);
  }
  // Torso (0.86 -> 1.44 m) + shoulder yoke
  add(pool.cyl(0.185, 0.15, 0.6, 12), 0, 1.15, 0);
  const yoke = add(pool.sphere(0.19, 10, 8), 0, 1.44, 0);
  yoke.scale.set(1, 0.5, 0.72);
  // Hi-vis safety vest + reflective band (reads as a worker, not a statue)
  const vest = new THREE.Mesh(pool.cyl(0.2, 0.17, 0.34, 12), vestMat);
  vest.position.set(0, 1.24, 0);
  fig.add(vest);
  for (const by of [1.12, 1.34]) {
    const band = new THREE.Mesh(pool.cyl(0.202, 0.196, 0.035, 12), bandMat);
    band.position.set(0, by, 0);
    fig.add(band);
  }
  // Arms hanging at the sides
  add(pool.cyl(0.048, 0.04, 0.62, 8), -0.235, 1.08, 0, 0.08);
  add(pool.cyl(0.048, 0.04, 0.62, 8), 0.235, 1.08, 0, -0.08);
  // Neck (1.48 -> 1.56 m) + head (1.55 -> 1.80 m)
  add(pool.cyl(0.05, 0.055, 0.1, 8), 0, 1.52, 0);
  add(pool.sphere(0.125, 12, 10), 0, 1.675, 0);

  root.add(fig);
  return fig;
}

/**
 * CAD-style dimension callouts (WS6): three thin bone (#E8E4DA, ~0.8 alpha,
 * depth-tested, non-emissive, no glow) dimension lines with perpendicular end
 * ticks and small mono text sprites (0.9 x 0.225 m):
 *   - 18.0 m · BAY    along the front slab edge (z = 18.35, y = 0.02, x 0..18)
 *   - 1.24 m · WALL   vertical at the front-left corner column (x = 0.2, z = 18.25)
 *   - 5.2 m · TRUSS   vertical at the far west column (x = -5.66, z = 9)
 * Parented under a group named `dimensions` so twin.ts can toggle it with the
 * HTML labels (`setLabelsVisible`).
 */
export function buildDimensions(root: THREE.Group, _mats: SharedMaterials, pool: GeoPool): THREE.Group {
  const dims = new THREE.Group();
  dims.name = 'dimensions';
  root.add(dims);

  const lineMat = new THREE.MeshBasicMaterial({
    color: '#E8E4DA',
    transparent: true,
    opacity: 0.8,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

  const addBar = (w: number, h: number, d: number, x: number, y: number, z: number): void => {
    const m = new THREE.Mesh(pool.box(w, h, d), lineMat);
    m.position.set(x, y, z);
    m.renderOrder = 1;
    dims.add(m);
  };

  const addLabel = (text: string, x: number, y: number, z: number): void => {
    const W = 512;
    const H = 128;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    ctx.font = '600 58px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(232, 228, 218, 0.82)';
    ctx.fillText(text, W / 2, H / 2 + 3);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0.9,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(x, y, z);
    sp.scale.set(0.9, 0.225, 1);
    sp.renderOrder = 1;
    dims.add(sp);
  };

  // 1. 18.0 m · BAY — front slab edge, spanning x 0 -> 18 at z = 18.35.
  addBar(18, 0.014, 0.014, 9, 0.02, 18.35);
  addBar(0.016, 0.016, 0.34, 0, 0.02, 18.35);
  addBar(0.016, 0.016, 0.34, 18, 0.02, 18.35);
  addLabel('18.0 m · BAY', 9, 0.2, 18.35);

  // 2. 1.24 m · WALL — vertical at the front-left corner column, y 0 -> 1.24.
  addBar(0.014, 1.24, 0.014, 0.2, 0.62, 18.25);
  addBar(0.3, 0.014, 0.014, 0.2, 0.02, 18.25);
  addBar(0.3, 0.014, 0.014, 0.2, 1.24, 18.25);
  addLabel('1.24 m · WALL', 0.82, 0.78, 18.25);

  // 3. 5.2 m · TRUSS — vertical at the far west column, y 0 -> 5.2.
  addBar(0.014, 5.2, 0.014, -5.66, 2.6, 9);
  addBar(0.3, 0.014, 0.014, -5.66, 0.03, 9);
  addBar(0.3, 0.014, 0.014, -5.66, 5.2, 9);
  addLabel('5.2 m · TRUSS', -5.08, 2.78, 9);

  return dims;
}

// ===========================================================================
// 8. Set dressing — pallets, crates, barrels, gas bottles, hose reels
//    (hall edges / apron only, never inside slab rail clearance)
// ===========================================================================

/** Rotate a local XZ offset by ry and return world XZ. */
function rotXZ(x: number, z: number, ry: number, lx: number, lz: number): [number, number] {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return [x + lx * c + lz * s, z - lx * s + lz * c];
}

function addCrate(
  g: THREE.Group,
  pool: GeoPool,
  mats: SharedMaterials,
  labels: THREE.Matrix4[],
  x: number,
  yBase: number,
  z: number,
  w: number,
  h: number,
  d: number,
  ry: number,
): void {
  const body = new THREE.Mesh(pool.rbox(w, h, d, 0.024, 1), mats.crateSlate);
  body.position.set(x, yBase + h / 2, z);
  body.rotation.y = ry;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  // Bone label plate on the +z face (instanced across all crates)
  _e.set(0, ry, 0);
  const q = new THREE.Quaternion().setFromEuler(_e);
  const [lx, lz] = rotXZ(x, z, ry, 0, d / 2 + 0.006);
  _p.set(lx, yBase + h * 0.42, lz);
  labels.push(new THREE.Matrix4().compose(_p, q, _s));
}

function addHoseReel(g: THREE.Group, hm: HallMats, mats: SharedMaterials, pool: GeoPool, x: number, z: number, ry: number): void {
  const grp = new THREE.Group();
  grp.position.set(x, 0, z);
  grp.rotation.y = ry;

  // Stand: two side frames + feet + top crossbar
  for (const sx of [-0.22, 0.22]) {
    const post = new THREE.Mesh(pool.box(0.05, 0.95, 0.05), hm.steelDark);
    post.position.set(sx, 0.475, 0);
    grp.add(post);
    const foot = new THREE.Mesh(pool.box(0.1, 0.04, 0.62), hm.steelDark);
    foot.position.set(sx, 0.02, 0);
    grp.add(foot);
  }
  const cross = new THREE.Mesh(pool.box(0.52, 0.05, 0.05), hm.steelDark);
  cross.position.set(0, 0.95, 0);
  grp.add(cross);

  // Drum (axis along local X), side discs, copper hub, rubber hose coil
  const drum = new THREE.Mesh(pool.cyl(0.22, 0.22, 0.34, 16), hm.steelDark);
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0, 0.58, 0.02);
  drum.castShadow = true;
  grp.add(drum);
  for (const sx of [-0.18, 0.18]) {
    const disc = new THREE.Mesh(pool.cyl(0.31, 0.31, 0.03, 18), hm.signal);
    disc.rotation.z = Math.PI / 2;
    disc.position.set(sx, 0.58, 0.02);
    grp.add(disc);
  }
  const hub = new THREE.Mesh(pool.cyl(0.06, 0.06, 0.44, 10), mats.machineCopper);
  hub.rotation.z = Math.PI / 2;
  hub.position.set(0, 0.58, 0.02);
  grp.add(hub);
  const hose = new THREE.Mesh(pool.torus(0.215, 0.045, 8, 20), mats.beltRubber);
  hose.rotation.y = Math.PI / 2;
  hose.position.set(0, 0.58, 0.02);
  grp.add(hose);
  // Crank handle
  const crank = new THREE.Mesh(pool.box(0.04, 0.26, 0.04), hm.steelMid);
  crank.position.set(0.235, 0.71, 0.02);
  grp.add(crank);
  const knob = new THREE.Mesh(pool.cyl(0.028, 0.028, 0.09, 8), hm.signal);
  knob.rotation.z = Math.PI / 2;
  knob.position.set(0.29, 0.83, 0.02);
  grp.add(knob);

  g.add(grp);
}

/**
 * Hall-edge set dressing: pallet stacks with crates, loose crates, steel
 * barrels, gas bottles on a rack and two hose reels. Everything sits on the
 * apron ring outside the 18x18 slab (x/z outside 0..18), so it never enters
 * the rail clearance; a guard also checks clearanceAt for any in-slab fallback.
 */
export function buildSetDressing(
  root: THREE.Group,
  gridMap: number[][],
  mats: SharedMaterials,
  pool: GeoPool,
): THREE.Group {
  const g = new THREE.Group();
  root.add(g);
  const hm = createHallMats();

  const safe = (x: number, z: number): boolean =>
    x < 0.1 || x > MAP - 0.1 || z < 0.1 || z > MAP - 0.1 ? true : clearanceAt(gridMap, x, z) >= 0.9;

  // ---- 1. Pallet stacks (instanced planks + runners) ----
  interface PalletStack {
    x: number;
    z: number;
    ry: number;
    levels: number;
  }
  const stacks: PalletStack[] = [
    { x: -4.45, z: 2.4, ry: 0.08, levels: 3 },
    { x: 3.1, z: -4.55, ry: -0.06, levels: 2 },
    { x: 19.55, z: 13.6, ry: 0.05, levels: 3 },
    { x: 13.3, z: 19.6, ry: 1.62, levels: 2 },
    { x: 19.6, z: 19.55, ry: 0.75, levels: 2 },
  ];
  const plankM: THREE.Matrix4[] = [];
  const runnerM: THREE.Matrix4[] = [];
  const topSlatZ = [-0.32, -0.16, 0, 0.16, 0.32];
  const botBoardZ = [-0.33, 0, 0.33];
  const runnerX = [-0.44, 0, 0.44];
  for (const st of stacks) {
    if (!safe(st.x, st.z)) continue;
    _e.set(0, st.ry, 0);
    const q = new THREE.Quaternion().setFromEuler(_e);
    for (let lvl = 0; lvl < st.levels; lvl++) {
      const y0 = lvl * 0.14;
      for (const lz of topSlatZ) {
        const [wx, wz] = rotXZ(st.x, st.z, st.ry, 0, lz);
        _p.set(wx, y0 + 0.128, wz);
        plankM.push(new THREE.Matrix4().compose(_p, q, _s));
      }
      for (const lz of botBoardZ) {
        const [wx, wz] = rotXZ(st.x, st.z, st.ry, 0, lz);
        _p.set(wx, y0 + 0.012, wz);
        plankM.push(new THREE.Matrix4().compose(_p, q, _s));
      }
      for (const lx of runnerX) {
        const [wx, wz] = rotXZ(st.x, st.z, st.ry, lx, 0);
        _p.set(wx, y0 + 0.07, wz);
        runnerM.push(new THREE.Matrix4().compose(_p, q, _s));
      }
    }
  }
  if (plankM.length) {
    const inst = new THREE.InstancedMesh(pool.box(1.0, 0.024, 0.115), hm.wood, plankM.length);
    plankM.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = true;
    inst.receiveShadow = true;
    g.add(inst);
    const instR = new THREE.InstancedMesh(pool.box(0.09, 0.092, 0.8), hm.wood, runnerM.length);
    runnerM.forEach((m, i) => instR.setMatrixAt(i, m));
    instR.instanceMatrix.needsUpdate = true;
    instR.castShadow = true;
    g.add(instR);
  }

  // Crates on pallet stacks
  const stackCrates: Array<{ stack: number; lx: number; ly: number; lz: number; w: number; h: number; d: number; ry: number }> = [
    // Stack A (3 levels -> top y = 0.42)
    { stack: 0, lx: -0.16, ly: 0.42, lz: -0.06, w: 0.6, h: 0.46, d: 0.54, ry: 0.04 },
    { stack: 0, lx: 0.24, ly: 0.42, lz: 0.1, w: 0.42, h: 0.38, d: 0.46, ry: -0.08 },
    { stack: 0, lx: -0.12, ly: 0.88, lz: -0.04, w: 0.5, h: 0.34, d: 0.42, ry: 0.12 },
    // Stack B (2 levels -> top y = 0.28)
    { stack: 1, lx: 0.0, ly: 0.28, lz: 0.0, w: 0.78, h: 0.52, d: 0.62, ry: 0.03 },
    { stack: 1, lx: -0.12, ly: 0.8, lz: 0.02, w: 0.54, h: 0.42, d: 0.48, ry: -0.1 },
    // Stack C (3 levels -> top y = 0.42)
    { stack: 2, lx: -0.1, ly: 0.42, lz: 0.0, w: 0.66, h: 0.5, d: 0.56, ry: 0.06 },
    { stack: 2, lx: 0.1, ly: 0.92, lz: 0.04, w: 0.46, h: 0.36, d: 0.42, ry: -0.14 },
    // Stack E (2 levels -> top y = 0.28)
    { stack: 4, lx: 0.0, ly: 0.28, lz: 0.0, w: 0.7, h: 0.5, d: 0.58, ry: 0.04 },
  ];
  const crateLabels: THREE.Matrix4[] = [];
  for (const c of stackCrates) {
    const st = stacks[c.stack];
    if (!safe(st.x, st.z)) continue;
    const [wx, wz] = rotXZ(st.x, st.z, st.ry, c.lx, c.lz);
    addCrate(g, pool, mats, crateLabels, wx, c.ly, wz, c.w, c.h, c.d, st.ry + c.ry);
  }

  // Loose crates
  const looseCrates: Array<[number, number, number, number, number, number, number]> = [
    [20.55, 0, -4.55, 0.78, 0.62, 0.66, 0.12],
    [20.5, 0.62, -4.5, 0.6, 0.46, 0.5, -0.18],
    [21.35, 0, -4.65, 0.64, 0.58, 0.6, 0.42],
    [-4.55, 0, 8.6, 0.72, 0.6, 0.62, 0.2],
    [-4.5, 0.6, 8.62, 0.5, 0.4, 0.44, -0.1],
    [19.5, 0, 4.2, 0.7, 0.55, 0.6, -0.25],
  ];
  for (const [cx, cy, cz, w, h, d, ry] of looseCrates) {
    if (!safe(cx, cz)) continue;
    addCrate(g, pool, mats, crateLabels, cx, cy, cz, w, h, d, ry);
  }
  if (crateLabels.length) {
    const inst = new THREE.InstancedMesh(pool.box(0.2, 0.12, 0.012), hm.bone, crateLabels.length);
    crateLabels.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    g.add(inst);
  }

  // ---- 2. Steel barrels (instanced bodies + rings, one bone/orange hazard barrel) ----
  const barrelPos: Array<[number, number]> = [
    [10.1, -4.55],
    [10.75, -4.7],
    [10.42, -5.22],
    [19.55, 6.4],
    [19.72, 7.05],
    [20.25, 6.72],
  ];
  const barrelMat = new THREE.MeshStandardMaterial({ color: '#3E4954', roughness: 0.52, metalness: 0.42 });
  {
    const valid = barrelPos.filter(([x, z]) => safe(x, z));
    const bodies = new THREE.InstancedMesh(pool.cyl(0.29, 0.29, 0.88, 16), barrelMat, valid.length);
    const rings = new THREE.InstancedMesh(pool.cyl(0.302, 0.302, 0.035, 16), hm.steelMid, valid.length * 2);
    bodies.castShadow = true;
    valid.forEach(([x, z], i) => {
      _m.makeTranslation(x, 0.44, z);
      bodies.setMatrixAt(i, _m);
      _m.makeTranslation(x, 0.19, z);
      rings.setMatrixAt(i * 2, _m);
      _m.makeTranslation(x, 0.69, z);
      rings.setMatrixAt(i * 2 + 1, _m);
    });
    bodies.instanceMatrix.needsUpdate = true;
    rings.instanceMatrix.needsUpdate = true;
    g.add(bodies, rings);
  }
  if (safe(11.42, -4.62)) {
    const hb = new THREE.Mesh(pool.cyl(0.29, 0.29, 0.88, 16), hm.bone);
    hb.position.set(11.42, 0.44, -4.62);
    hb.castShadow = true;
    const band = new THREE.Mesh(pool.cyl(0.303, 0.303, 0.14, 16), hm.signal);
    band.position.set(11.42, 0.56, -4.62);
    g.add(hb, band);
  }

  // ---- 3. Gas bottles on a rack against the north wall ----
  const bottleXs = [16.12, 16.4, 16.68, 16.96, 17.24];
  const bottleMats = [hm.steelDark, hm.bone, hm.signal, hm.alu, hm.steelDark];
  const bottleZ = -4.9;
  for (let i = 0; i < bottleXs.length; i++) {
    const bx = bottleXs[i];
    if (!safe(bx, bottleZ)) continue;
    const body = new THREE.Mesh(pool.cyl(0.11, 0.11, 1.15, 12), bottleMats[i]);
    body.position.set(bx, 0.575, bottleZ);
    body.castShadow = true;
    const shoulder = new THREE.Mesh(pool.cyl(0.055, 0.09, 0.12, 12), bottleMats[i]);
    shoulder.position.set(bx, 1.21, bottleZ);
    const valve = new THREE.Mesh(pool.cyl(0.028, 0.028, 0.1, 8), hm.alu);
    valve.position.set(bx, 1.32, bottleZ);
    g.add(body, shoulder, valve);
  }
  // Bottle rack rails + posts
  for (const ry of [0.55, 1.0]) {
    const bar = new THREE.Mesh(pool.box(1.3, 0.05, 0.05), hm.steelDark);
    bar.position.set(16.68, ry, -5.05);
    g.add(bar);
  }
  for (const px of [16.03, 17.33]) {
    const post = new THREE.Mesh(pool.box(0.05, 1.05, 0.05), hm.steelDark);
    post.position.set(px, 0.525, -5.05);
    g.add(post);
  }

  // ---- 4. Hose reels (west apron + north apron) ----
  if (safe(-4.6, 13.6)) addHoseReel(g, hm, mats, pool, -4.6, 13.6, Math.PI / 2);
  if (safe(7.2, -4.55)) addHoseReel(g, hm, mats, pool, 7.2, -4.55, 0);

  // ---- 5. Parked forklift + painted bay + traffic cones (west apron, in the hero frame) ----
  if (safe(-4.55, 5.6)) {
    addForklift(g, hm, mats, pool, -4.55, 5.6, -1.35);
    const bay = new THREE.Group();
    bay.position.set(-4.55, 0.006, 5.6);
    bay.rotation.y = -1.35;
    for (const [lx, lz, w, d] of [
      [0, -1.6, 3.5, 0.06],
      [0, 1.6, 3.5, 0.06],
      [-1.72, 0, 0.06, 3.26],
      [1.72, 0, 0.06, 3.26],
    ] as const) {
      const l = new THREE.Mesh(pool.box(w, 0.012, d), hm.yellow);
      l.position.set(lx, 0, lz);
      bay.add(l);
    }
    g.add(bay);
  }
  const cones: Array<[number, number]> = [
    [-3.05, 4.1],
    [-3.05, 7.0],
    [-5.6, 7.1],
    [-5.6, 4.2],
  ];
  for (const [cx, cz] of cones) if (safe(cx, cz)) addCone(g, hm, pool, cx, cz);

  return g;
}

/** Parked counterbalance forklift (orange body, dark mast, amber beacon). Front = +X. */
function addForklift(
  g: THREE.Group,
  hm: HallMats,
  mats: SharedMaterials,
  pool: GeoPool,
  x: number,
  z: number,
  ry: number,
): void {
  const f = new THREE.Group();
  f.position.set(x, 0, z);
  f.rotation.y = ry;
  const add = (mesh: THREE.Mesh, px: number, py: number, pz: number, rx = 0): THREE.Mesh => {
    mesh.position.set(px, py, pz);
    if (rx) mesh.rotation.x = rx;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    f.add(mesh);
    return mesh;
  };
  // Chassis, counterweight and rear bumper
  add(new THREE.Mesh(pool.rbox(1.55, 0.44, 0.98, 0.06, 2), hm.signal), 0, 0.44, 0);
  add(new THREE.Mesh(pool.rbox(0.62, 0.66, 0.98, 0.06, 2), hm.steelDark), -0.66, 0.56, 0);
  add(new THREE.Mesh(pool.box(0.06, 0.2, 0.9), hm.steelMid), -0.99, 0.5, 0);
  // Wheels + hubs
  for (const wx of [-0.52, 0.52]) {
    for (const wz of [-0.5, 0.5]) {
      add(new THREE.Mesh(pool.cyl(0.23, 0.23, 0.16, 18), hm.rubber), wx, 0.23, wz, Math.PI / 2);
      add(new THREE.Mesh(pool.cyl(0.1, 0.1, 0.18, 12), hm.alu), wx, 0.23, wz, Math.PI / 2);
    }
  }
  // Overhead guard (ROPS) posts + roof
  for (const px of [-0.46, 0.42]) {
    for (const pz of [-0.42, 0.42]) {
      add(new THREE.Mesh(pool.box(0.06, 1.05, 0.06), hm.steelDark), px, 1.15, pz);
    }
  }
  add(new THREE.Mesh(pool.box(1.0, 0.07, 0.94), hm.steelDark), -0.02, 1.7, 0);
  for (const pz of [-0.3, 0, 0.3]) {
    add(new THREE.Mesh(pool.box(0.9, 0.04, 0.05), hm.steelMid), -0.02, 1.76, pz);
  }
  // Seat, backrest, steering column + wheel
  add(new THREE.Mesh(pool.rbox(0.44, 0.12, 0.44, 0.03, 2), hm.rubber), -0.14, 0.76, 0);
  add(new THREE.Mesh(pool.rbox(0.12, 0.46, 0.44, 0.03, 2), hm.rubber), -0.38, 1.0, 0);
  add(new THREE.Mesh(pool.box(0.07, 0.42, 0.07), hm.steelDark), 0.26, 0.92, 0);
  add(new THREE.Mesh(pool.torus(0.15, 0.028, 8, 18), hm.rubber), 0.3, 1.16, 0, Math.PI / 2);
  // Mast channels, crossbars, carriage and forks
  for (const pz of [-0.32, 0.32]) {
    add(new THREE.Mesh(pool.box(0.09, 2.0, 0.1), hm.steelDark), 0.82, 1.1, pz);
  }
  for (const py of [0.45, 1.15, 1.95]) {
    add(new THREE.Mesh(pool.box(0.07, 0.07, 0.74), hm.steelMid), 0.82, py, 0);
  }
  add(new THREE.Mesh(pool.box(0.06, 0.62, 0.86), hm.steelDark), 0.9, 0.62, 0);
  for (const pz of [-0.24, 0.24]) {
    add(new THREE.Mesh(pool.box(0.06, 0.5, 0.13), hm.steelMid), 0.94, 0.42, pz);
    add(new THREE.Mesh(pool.box(1.0, 0.055, 0.13), hm.steelMid), 1.45, 0.17, pz);
  }
  // Amber beacon on the guard
  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#FF8A1F',
    emissive: '#FF8A1F',
    emissiveIntensity: 1.6,
    roughness: 0.4,
    metalness: 0.1,
  });
  add(new THREE.Mesh(pool.cyl(0.06, 0.07, 0.12, 12), beaconMat), -0.36, 1.8, 0.34);
  // Small copper hydraulic line along the mast
  add(new THREE.Mesh(pool.cyl(0.018, 0.018, 1.5, 8), mats.machineCopper), 0.76, 1.05, -0.38);
  g.add(f);
}

/** Traffic cone: dark rubber base, orange cone, bone reflective band. */
function addCone(g: THREE.Group, hm: HallMats, pool: GeoPool, x: number, z: number): void {
  const base = new THREE.Mesh(pool.box(0.36, 0.035, 0.36), hm.rubber);
  base.position.set(x, 0.018, z);
  base.castShadow = true;
  const body = new THREE.Mesh(pool.cyl(0.035, 0.16, 0.52, 14), hm.signal);
  body.position.set(x, 0.3, z);
  body.castShadow = true;
  const band = new THREE.Mesh(pool.cyl(0.095, 0.115, 0.1, 14), hm.bone);
  band.position.set(x, 0.36, z);
  g.add(base, body, band);
}

// ===========================================================================
// 9. Walk-mode ceiling & closed front walls (hidden in diorama)
// ===========================================================================

/**
 * Full ceiling deck with secondary ribs, four skylight strips, four outer
 * practical lamps, the near-half roof structure moved out of the diorama
 * (trusses at z = 13.5, 18, 22.5 + the purlin run z = 9..24, completing all
 * 7 trusses + 30 m purlins when combined with buildTrusses), and the two
 * closed front walls (south + east) with bay numbers 05–08 and a sectional
 * overhead door. `visible = false` in diorama (dollhouse cutaway); twin.ts
 * shows this group in walk mode so looking up never reveals a void.
 */
export function buildWalkCeiling(root: THREE.Group, mats: SharedMaterials, pool: GeoPool): THREE.Group {
  const g = new THREE.Group();
  g.visible = false;
  const hm = createHallMats();

  // ---- 1. Ceiling deck at y = 6.0 m (spans the full 30.8 x 30.8 m hall) ----
  const deckMat = new THREE.MeshStandardMaterial({ color: '#2A323C', roughness: 0.82, metalness: 0.25 });
  const deck = new THREE.Mesh(pool.box(30.8, 0.08, 30.8), deckMat);
  deck.position.set(9, 6.04, 9);
  g.add(deck);

  // Secondary roof ribs under the deck (every 1.5 m, offset from the 3 m purlins)
  {
    const ribs = new THREE.InstancedMesh(pool.box(30.6, 0.06, 0.06), mats.wallBeam, 20);
    for (let k = 0; k < 20; k++) {
      _m.makeTranslation(9, 5.975, -5.25 + k * 1.5);
      ribs.setMatrixAt(k, _m);
    }
    ribs.instanceMatrix.needsUpdate = true;
    g.add(ribs);
  }

  // Near-half roof structure (diorama cutaway): truss lines z = 13.5, 18, 22.5
  // (indices 4–6) + the near purlin run z = 9..24 butt-jointed at the z = 9 truss.
  addTrussLines(g, hm, pool, COL_GRID.filter((z) => z > TRUSS_CUT_Z));
  addPurlins(g, hm, pool, TRUSS_CUT_Z, ROOF_Z_MAX);

  // Perimeter eave header: closes the 0.8 m band between wall top (5.2) and deck (6.0)
  for (const [w, d, x, z] of [
    [30.6, 0.2, 9, -5.88],
    [30.6, 0.2, 9, 23.88],
    [0.2, 29.56, -5.88, 9],
    [0.2, 29.56, 23.88, 9],
  ] as const) {
    const eave = new THREE.Mesh(pool.box(w, 0.82, d), hm.steelDark);
    eave.position.set(x, 5.59, z);
    g.add(eave);
  }

  // ---- 2. Skylight strips (dim warm emissive, framed + mullioned) ----
  const skyZ = [0, 6, 12, 18];
  for (const z of skyZ) {
    const strip = new THREE.Mesh(pool.box(24, 0.03, 1.3), hm.window);
    strip.position.set(9, 5.985, z);
    g.add(strip);
    for (const dz of [-0.7, 0.7]) {
      const rail = new THREE.Mesh(pool.box(24.4, 0.09, 0.1), hm.steelDark);
      rail.position.set(9, 5.965, z + dz);
      g.add(rail);
    }
  }
  {
    const mullX: number[] = [];
    for (let x = -3; x <= 21.001; x += 3) mullX.push(x);
    const inst = new THREE.InstancedMesh(pool.box(0.08, 0.09, 1.3), hm.steelDark, mullX.length * skyZ.length);
    let i = 0;
    for (const z of skyZ) {
      for (const x of mullX) {
        _m.makeTranslation(x, 5.965, z);
        inst.setMatrixAt(i++, _m);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    g.add(inst);
  }

  // ---- 3. Closed front walls (south z = 24, east x = 24) ----
  const south = new THREE.Group();
  south.position.set(9, 0, FRONT_Z);
  south.rotation.y = Math.PI;
  g.add(south);
  buildWallFace(south, hm, pool, {
    length: HALL_LEN,
    decals: [
      { x: 9 - 11.25, label: '05' },
      { x: 9 - 2.25, label: '06' },
    ],
    door: { x: 0, w: 4.0, h: 3.4 },
  });

  const east = new THREE.Group();
  east.position.set(FRONT_X, 0, 9);
  east.rotation.y = -Math.PI / 2;
  g.add(east);
  buildWallFace(east, hm, pool, {
    length: HALL_LEN,
    decals: [
      { x: 2.25, label: '07' },
      { x: -6.75, label: '08' },
    ],
  });

  // ---- 4. Outer practical pendant lamps (over the slab corners, under trusses) ----
  const outerLamps: Array<[number, number]> = [
    [0, 0],
    [18, 0],
    [0, 18],
    [18, 18],
  ];
  const shadeGeo = new THREE.CylinderGeometry(0.085, 0.34, 0.24, 20, 1, true);
  const lensGeo = new THREE.CircleGeometry(0.3, 20);
  const stemGeo = new THREE.CylinderGeometry(0.016, 0.016, 1.1, 8);
  const canopyGeo = new THREE.BoxGeometry(0.16, 0.07, 0.16);
  const collarGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.05, 12);
  const shadeMat = new THREE.MeshStandardMaterial({
    color: '#C6CACE',
    roughness: 0.40,
    metalness: 0.45,
    side: THREE.DoubleSide,
  });
  const NL = outerLamps.length;
  const stemInst = new THREE.InstancedMesh(stemGeo, hm.steelDark, NL);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, hm.steelDark, NL);
  const lampCollarInst = new THREE.InstancedMesh(collarGeo, hm.steelDark, NL);
  const shadeInst = new THREE.InstancedMesh(shadeGeo, shadeMat, NL);
  const lensInst = new THREE.InstancedMesh(lensGeo, hm.lampLens, NL);
  _e.set(Math.PI / 2, 0, 0);
  const lensQ = new THREE.Quaternion().setFromEuler(_e);
  const idQ = new THREE.Quaternion();
  outerLamps.forEach(([lx, lz], i) => {
    _p.set(lx, 5.45, lz);
    _m.compose(_p, idQ, _s);
    stemInst.setMatrixAt(i, _m);
    _p.set(lx, 5.96, lz);
    _m.compose(_p, idQ, _s);
    canopyInst.setMatrixAt(i, _m);
    _p.set(lx, 4.85, lz);
    _m.compose(_p, idQ, _s);
    lampCollarInst.setMatrixAt(i, _m);
    _p.set(lx, 4.73, lz);
    _m.compose(_p, idQ, _s);
    shadeInst.setMatrixAt(i, _m);
    _p.set(lx, 4.612, lz);
    _m.compose(_p, lensQ, _s);
    lensInst.setMatrixAt(i, _m);
  });
  for (const im of [stemInst, canopyInst, lampCollarInst, shadeInst, lensInst]) {
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }

  root.add(g);
  return g;
}
