import * as THREE from 'three';
import { clamp, type Asset } from '../types';
import type { GeoPool, SharedMaterials } from './materials';

export type LedRec = { mat: THREE.MeshStandardMaterial; phase: number; speed: number; base: number };
export type SpinRec = { obj: THREE.Object3D; axis: 'x' | 'y' | 'z'; speed: number };
export type PistonRec = { obj: THREE.Object3D; axis: 'x' | 'y' | 'z'; base: number; amp: number; speed: number; phase: number };
export type ArmRec = { shoulder: THREE.Object3D; forearm: THREE.Object3D; speed: number; phase: number; amp: number };
export type ConveyorItemRec = {
  items: THREE.Object3D[];
  axis: 'x' | 'z';
  span: number;
  baseOffset: number;
  speed: number;
};

export interface MachineRec {
  id: number;
  archetype: string;
  group: THREE.Group;
  cx: number;
  cz: number;
  w: number;
  d: number;
  h: number;
  active: boolean;
  speedFactor: number;
  heatFactor: number;
  statusMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  panelMat: THREE.MeshStandardMaterial;
  coilMats: THREE.MeshStandardMaterial[];
  leds: LedRec[];
  spins: SpinRec[];
  pistons: PistonRec[];
  arms: ArmRec[];
  conveyors: ConveyorItemRec[];
  explodeParts?: Array<{ obj: THREE.Object3D; dy: number; dx?: number }>;
  label?: HTMLButtonElement;
  rank?: number;
  born?: number;
}

// ---------------------------------------------------------------------------
// Local build context & material palette (shared materials stay the source of
// colour consistency / lens reactivity; a few locked-palette materials are
// created per build and disposed with the machine group on rebuild).
// ---------------------------------------------------------------------------

interface Mats {
  status: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  panel: THREE.MeshStandardMaterial;
  coil: THREE.MeshStandardMaterial;
  dial: THREE.MeshStandardMaterial;
  cold: THREE.MeshStandardMaterial;
  lamp: THREE.MeshStandardMaterial;
  enamel: THREE.MeshStandardMaterial;
  graphite: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  base: THREE.MeshStandardMaterial;
  titanium: THREE.MeshStandardMaterial;
  titaniumMid: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  copper: THREE.MeshStandardMaterial;
  safety: THREE.MeshStandardMaterial;
  guard: THREE.MeshStandardMaterial;
  body: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  belt: THREE.MeshStandardMaterial;
  bottle: THREE.MeshStandardMaterial;
  crate: THREE.MeshStandardMaterial;
  pad: THREE.MeshStandardMaterial;
  hazard: THREE.MeshStandardMaterial;
  cable: THREE.MeshStandardMaterial;
  pipe: THREE.MeshStandardMaterial;
  placard: THREE.MeshStandardMaterial;
  guardMesh: THREE.MeshStandardMaterial;
}

interface Ctx {
  g: THREE.Group;
  rec: MachineRec;
  m: Mats;
  pool: GeoPool;
  w: number;
  d: number;
  h: number;
  bY: number;
  contactTex: THREE.Texture;
}

interface Xf {
  x: number;
  y: number;
  z: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

const SKID_TOP = 0.134;
const BEV = 0.024;

// ---------------------------------------------------------------------------
// Primitive / CAD helpers
// ---------------------------------------------------------------------------

function mesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  cast = true,
  recv = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = recv;
  parent.add(m);
  return m;
}

/** Cylinder oriented along a world/local axis. */
function rod(
  parent: THREE.Object3D,
  pool: GeoPool,
  rt: number,
  rb: number,
  len: number,
  seg: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'y',
  cast = true,
): THREE.Mesh {
  const m = mesh(parent, pool.cyl(rt, rb, len, seg), mat, x, y, z, cast);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  else if (axis === 'z') m.rotation.x = Math.PI / 2;
  return m;
}

/** Torus ring whose hole axis is the given axis. */
function ring(
  parent: THREE.Object3D,
  pool: GeoPool,
  r: number,
  tube: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'z',
  cast = true,
  rSeg = 6,
  tSeg = 20,
): THREE.Mesh {
  const m = mesh(parent, pool.torus(r, tube, rSeg, tSeg), mat, x, y, z, cast);
  if (axis === 'x') m.rotation.y = Math.PI / 2;
  else if (axis === 'y') m.rotation.x = Math.PI / 2;
  return m;
}

function addInst(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  list: Xf[],
  cast = true,
  recv = true,
): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  const d = new THREE.Object3D();
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    d.position.set(t.x, t.y, t.z);
    d.rotation.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
    d.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    d.updateMatrix();
    im.setMatrixAt(i, d.matrix);
  }
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = cast;
  im.receiveShadow = recv;
  parent.add(im);
  return im;
}

function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const rr = Math.max(0.001, Math.min(r, w / 2, h / 2));
  const x = -w / 2;
  const y = -h / 2;
  const s = new THREE.Shape();
  s.moveTo(x + rr, y);
  s.lineTo(x + w - rr, y);
  s.absarc(x + w - rr, y + rr, rr, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - rr);
  s.absarc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2, false);
  s.lineTo(x + rr, y + h);
  s.absarc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + rr);
  s.absarc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5, false);
  return s;
}

/**
 * Machined plate: rounded-rectangle profile extruded with a real chamfer/bevel.
 * Returns geometry centred on the origin: w (X) x h (Y) x thick (Z).
 */
function extrudePlate(w: number, h: number, thick: number, r = 0.05, bevel = BEV): THREE.ExtrudeGeometry {
  const b = Math.min(bevel, thick * 0.4, w * 0.2, h * 0.2);
  const sw = Math.max(0.01, w - b * 2);
  const sh = Math.max(0.01, h - b * 2);
  const shape = roundedRectShape(sw, sh, Math.max(0.005, r - b));
  const depth = Math.max(0.004, thick - b * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 3,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

/** 4040-style T-slot extrusion profile, extruded upward from y = 0 to height. */
function slotProfileShape(s: number): THREE.Shape {
  const h = s / 2;
  const gw = s * 0.2;
  const gd = s * 0.15;
  const sh = new THREE.Shape();
  sh.moveTo(-h, h);
  sh.lineTo(-gw / 2, h);
  sh.lineTo(-gw / 2, h - gd);
  sh.lineTo(gw / 2, h - gd);
  sh.lineTo(gw / 2, h);
  sh.lineTo(h, h);
  sh.lineTo(h, gw / 2);
  sh.lineTo(h - gd, gw / 2);
  sh.lineTo(h - gd, -gw / 2);
  sh.lineTo(h, -gw / 2);
  sh.lineTo(h, -h);
  sh.lineTo(gw / 2, -h);
  sh.lineTo(gw / 2, -h + gd);
  sh.lineTo(-gw / 2, -h + gd);
  sh.lineTo(-gw / 2, -h);
  sh.lineTo(-h, -h);
  sh.lineTo(-h, -gw / 2);
  sh.lineTo(-h + gd, -gw / 2);
  sh.lineTo(-h + gd, gw / 2);
  sh.lineTo(-h, gw / 2);
  sh.closePath();
  return sh;
}

function profileGeo(size: number, height: number): THREE.ExtrudeGeometry {
  const geo = new THREE.ExtrudeGeometry(slotProfileShape(size), {
    depth: height,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** Vertical lathe vessel: flanged, beveled-lip process column (24 segments). */
function vesselGeo(r: number, H: number): THREE.LatheGeometry {
  const p: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(r * 0.7, 0),
    new THREE.Vector2(r * 0.98, 0.014),
    new THREE.Vector2(r * 1.1, 0.03),
    new THREE.Vector2(r * 1.1, 0.075),
    new THREE.Vector2(r * 0.97, 0.09),
    new THREE.Vector2(r * 0.94, H * 0.41),
    new THREE.Vector2(r * 1.06, H * 0.43),
    new THREE.Vector2(r * 1.06, H * 0.475),
    new THREE.Vector2(r * 0.94, H * 0.495),
    new THREE.Vector2(r * 0.94, H * 0.85),
    new THREE.Vector2(r * 1.08, H * 0.87),
    new THREE.Vector2(r * 1.08, H * 0.915),
    new THREE.Vector2(r * 1.0, H * 0.935),
    new THREE.Vector2(r * 0.9, H),
    new THREE.Vector2(r * 0.84, H),
    new THREE.Vector2(r * 0.84, H * 0.955),
    new THREE.Vector2(r * 0.66, H * 0.94),
    new THREE.Vector2(0.001, H * 0.935),
  ];
  return new THREE.LatheGeometry(p, 24);
}

/** Pump volute casing lathe: stepped disc + suction nozzle boss (+Y end). */
function voluteGeo(R: number, halfLen: number): THREE.LatheGeometry {
  const p: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -halfLen),
    new THREE.Vector2(R * 0.6, -halfLen),
    new THREE.Vector2(R * 0.9, -halfLen * 0.82),
    new THREE.Vector2(R, -halfLen * 0.35),
    new THREE.Vector2(R, halfLen * 0.42),
    new THREE.Vector2(R * 0.93, halfLen * 0.74),
    new THREE.Vector2(R * 0.68, halfLen * 0.9),
    new THREE.Vector2(R * 0.42, halfLen * 0.9),
    new THREE.Vector2(R * 0.42, halfLen * 1.45),
    new THREE.Vector2(R * 0.34, halfLen * 1.55),
    new THREE.Vector2(R * 0.34, halfLen * 1.0),
    new THREE.Vector2(0.001, halfLen),
  ];
  return new THREE.LatheGeometry(p, 20);
}

/** Smooth process pipe along control points (rounded elbows via Catmull-Rom). */
function addPipe(
  parent: THREE.Object3D,
  pts: Array<[number, number, number]>,
  radius: number,
  mat: THREE.Material,
  segMul = 5,
  radial = 7,
): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(
    pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
    false,
    'catmullrom',
    0.25,
  );
  const geo = new THREE.TubeGeometry(curve, Math.max(10, pts.length * segMul), radius, radial, false);
  return mesh(parent, geo, mat, 0, 0, 0);
}

function explodePart(rec: MachineRec, obj: THREE.Object3D, dy: number, dx = 0): void {
  obj.userData.exBase = { x: obj.position.x, y: obj.position.y };
  if (!rec.explodeParts) rec.explodeParts = [];
  rec.explodeParts.push({ obj, dy, dx });
}

/**
 * Move exploded sub-assemblies to their cutaway offsets. `amount` 0..1,
 * idempotent, safe when a record has no explode parts.
 */
export function setMachineExplode(rec: MachineRec, amount: number): void {
  const parts = rec.explodeParts;
  if (!parts || parts.length === 0) return;
  const t = clamp(Number.isFinite(amount) ? amount : 0, 0, 1);
  for (const p of parts) {
    const base = p.obj.userData.exBase as { x: number; y: number } | undefined;
    if (!base) continue;
    p.obj.position.y = base.y + p.dy * t;
    p.obj.position.x = base.x + (p.dx ?? 0) * t;
  }
}

// ---------------------------------------------------------------------------
// Shared detail helpers
// ---------------------------------------------------------------------------

function addLed(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  color: string,
  r = 0.018,
  base = 1.15,
): THREE.Mesh {
  const { rec, pool } = ctx;
  const mat = new THREE.MeshStandardMaterial({
    color: '#15181C',
    emissive: new THREE.Color(color),
    emissiveIntensity: base,
    roughness: 0.3,
    metalness: 0.1,
  });
  rec.leds.push({
    mat,
    phase: (rec.id * 0.73 + rec.leds.length * 1.41) % 6.28,
    speed: 2.0 + (rec.leds.length % 3) * 0.85,
    base,
  });
  const m = new THREE.Mesh(pool.sphere(r, 8, 6), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

/** Cylindrical andon lamp segment driven through rec.leds. */
function addLamp(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  color: string,
  r: number,
  h: number,
  base = 1.1,
): THREE.Mesh {
  const { rec, pool } = ctx;
  const mat = new THREE.MeshStandardMaterial({
    color: '#15181C',
    emissive: new THREE.Color(color),
    emissiveIntensity: base,
    roughness: 0.3,
    metalness: 0.1,
  });
  rec.leds.push({
    mat,
    phase: (rec.id * 0.73 + rec.leds.length * 1.41) % 6.28,
    speed: 1.6 + (rec.leds.length % 3) * 0.8,
    base,
  });
  const m = new THREE.Mesh(pool.cyl(r, r * 0.94, h, 12), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function addGauge(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  r = 0.075,
  face: 'z' | 'x' = 'z',
): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (face === 'x') grp.rotation.y = Math.PI / 2;
  // mounting bracket behind the dial
  mesh(grp, pool.box(r * 0.72, r * 0.5, 0.05), m.graphite, 0, -r - 0.008, -0.028, false);
  // case + bezel + dial face
  rod(grp, pool, r, r, 0.04, 18, m.titanium, 0, 0, 0, 'z', false);
  ring(grp, pool, r * 0.96, 0.012, m.steel, 0, 0, 0.022, 'z', false, 6, 20);
  rod(grp, pool, r * 0.82, r * 0.82, 0.008, 18, m.dial, 0, 0, 0.024, 'z', false);
  // needle + hub
  const needle = mesh(grp, pool.box(0.008, r * 0.66, 0.006), m.safety, 0, r * 0.2, 0.03, false);
  needle.rotation.z = -0.55;
  rod(grp, pool, 0.012, 0.012, 0.016, 8, m.graphite, 0, 0, 0.032, 'z', false);
  parent.add(grp);
}

function addEStop(parent: THREE.Object3D, ctx: Ctx, x: number, y: number, z: number, face: 'z' | 'x' = 'z'): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (face === 'x') grp.rotation.y = Math.PI / 2;
  rod(grp, pool, 0.05, 0.05, 0.018, 14, m.graphite, 0, 0, 0.009, 'z', false);
  rod(grp, pool, 0.034, 0.034, 0.028, 14, m.steel, 0, 0, 0.03, 'z', false);
  rod(grp, pool, 0.028, 0.044, 0.03, 14, m.safety, 0, 0, 0.058, 'z');
  parent.add(grp);
}

/** Slim vertical status light bar; emissive strip driven by rec.statusMat. */
function addStatusBar(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  len: number,
  face: 'z' | 'x' | '-x' = 'z',
): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (face === 'x') grp.rotation.y = Math.PI / 2;
  else if (face === '-x') grp.rotation.y = -Math.PI / 2;
  mesh(grp, pool.rbox(0.062, len + 0.05, 0.04, 0.014, 1), m.titanium, 0, 0, 0);
  mesh(grp, pool.box(0.026, len, 0.016), m.status, 0, 0, 0.018, false);
  mesh(grp, pool.box(0.008, len * 0.86, 0.012), m.accent, 0.02, 0, 0.018, false);
  mesh(grp, pool.box(0.072, 0.018, 0.052), m.steel, 0, len / 2 + 0.034, 0);
  mesh(grp, pool.box(0.072, 0.018, 0.052), m.steel, 0, -len / 2 - 0.034, 0);
  parent.add(grp);
}

function addAndon(parent: THREE.Object3D, ctx: Ctx, x: number, z: number, fromY: number, targetH: number): void {
  const { m, pool } = ctx;
  const stack = 0.17;
  const poleH = Math.max(0.14, targetH - fromY - stack - 0.03);
  mesh(parent, pool.cyl(0.05, 0.062, 0.028, 12), m.graphite, x, fromY + 0.014, z);
  mesh(parent, pool.cyl(0.014, 0.018, poleH, 8), m.steel, x, fromY + 0.028 + poleH / 2, z);
  mesh(parent, pool.cyl(0.034, 0.04, 0.024, 12), m.titanium, x, fromY + 0.028 + poleH + 0.012, z);
  const y0 = fromY + 0.028 + poleH + 0.024;
  addLamp(parent, ctx, x, y0 + 0.028, z, '#FFB020', 0.038, 0.05, 1.1);
  addLamp(parent, ctx, x, y0 + 0.082, z, '#3DDC97', 0.038, 0.05, 1.1);
  mesh(parent, pool.cyl(0.042, 0.042, 0.022, 12), m.graphite, x, y0 + 0.118, z);
}

/** Orange hand-wheel valve; wheel plane normal = axis, stem extends to -axis. */
function addValveWheel(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  r: number,
  axis: 'x' | 'y' | 'z' = 'y',
  stemLen = 0.12,
): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (axis === 'x') grp.rotation.y = Math.PI / 2;
  else if (axis === 'y') grp.rotation.x = -Math.PI / 2;
  ring(grp, pool, r, r * 0.17, m.safety, 0, 0, 0, 'z', true, 7, 18);
  const spokeGeo = pool.box(r * 1.86, r * 0.15, r * 0.13);
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(spokeGeo, m.safety);
    sp.rotation.z = (i * Math.PI) / 3;
    sp.castShadow = false;
    grp.add(sp);
  }
  rod(grp, pool, r * 0.3, r * 0.3, r * 0.36, 10, m.steel, 0, 0, 0, 'z', false);
  rod(grp, pool, r * 0.16, r * 0.16, stemLen, 8, m.steel, 0, 0, -stemLen / 2 - r * 0.1, 'z', false);
  rod(grp, pool, r * 0.32, r * 0.32, 0.02, 10, m.titanium, 0, 0, -stemLen - r * 0.1, 'z', false);
  parent.add(grp);
}

// ---------------------------------------------------------------------------
// Manufactured detail kit — these are the parts that make a machine read as a
// real assembled product rather than a kit of boxes when the camera closes in.
// All repeated hardware is instanced; every finish is a restrained shared mat.
// ---------------------------------------------------------------------------

/** Caution placard on a thin graphite bezel, face +Z (or +X). */
function addPlacard(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  w = 0.13,
  h = 0.066,
  face: 'z' | 'x' = 'z',
): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (face === 'x') grp.rotation.y = Math.PI / 2;
  mesh(grp, pool.box(w + 0.018, h + 0.018, 0.008), m.graphite, 0, 0, 0, false);
  mesh(grp, pool.box(w, h, 0.005), m.placard, 0, 0, 0.007, false);
  parent.add(grp);
}

/** Two or three dials on a shared backing plate — the classic process cluster. */
function addGaugeCluster(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  face: 'z' | 'x' = 'z',
  n = 2,
): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (face === 'x') grp.rotation.y = Math.PI / 2;
  const r = 0.05;
  const pitch = r * 2.35;
  mesh(grp, pool.rbox(n * pitch + 0.018, r * 2.5, 0.022, 0.008, 1), m.graphite, 0, 0, 0, false);
  for (let i = 0; i < n; i++) {
    addGauge(grp, ctx, (i - (n - 1) / 2) * pitch, 0, 0.018, r, 'z');
  }
  parent.add(grp);
}

/** Bolted pipe flange on a run; `axis` is the pipe direction. */
function addFlange(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  r: number,
  axis: 'x' | 'y' | 'z',
): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  if (axis === 'x') grp.rotation.y = Math.PI / 2;
  else if (axis === 'y') grp.rotation.x = Math.PI / 2;
  ring(grp, pool, r, 0.016, m.steel, 0, 0, 0, 'z', false, 6, 18);
  rod(grp, pool, r * 0.9, r * 0.9, 0.028, 18, m.titanium, 0, 0, 0, 'z', false);
  const bolts: Xf[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    bolts.push({ x: Math.cos(a) * r * 0.76, y: Math.sin(a) * r * 0.76, z: 0.017 });
  }
  addInst(grp, pool.cyl(0.01, 0.01, 0.014, 6), m.titaniumMid, bolts, false);
  parent.add(grp);
}

/** Cast cooling fins around a cylindrical motor body. */
function addMotorFins(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  r: number,
  len: number,
  axis: 'x' | 'y' | 'z',
): void {
  const { m, pool } = ctx;
  const count = clamp(Math.round(len / 0.055), 5, 12);
  const fins: Xf[] = [];
  for (let i = 0; i < count; i++) {
    const off = -len / 2 + 0.035 + (i * (len - 0.07)) / Math.max(1, count - 1);
    if (axis === 'x') fins.push({ x: x + off, y, z, rz: Math.PI / 2 });
    else if (axis === 'z') fins.push({ x, y, z: z + off, rx: Math.PI / 2 });
    else fins.push({ x, y: y + off, z });
  }
  addInst(parent, pool.cyl(r * 1.14, r * 1.14, 0.014, 16), m.titaniumMid, fins, false);
}

/** Small pallet of raw-material cartons just off the skid corner. */
function addPalletLoad(parent: THREE.Object3D, ctx: Ctx, x: number, z: number, ry = 0, levels = 2): void {
  const { m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, 0, z);
  grp.rotation.y = ry;
  const top: Xf[] = [];
  const bot: Xf[] = [];
  for (const pz of [-0.16, 0, 0.16]) top.push({ x: 0, y: 0.042, z: pz });
  for (const px of [-0.19, 0, 0.19]) bot.push({ x: px, y: 0.014, z: 0 });
  addInst(grp, pool.box(0.44, 0.032, 0.085), m.crate, top, false);
  addInst(grp, pool.box(0.07, 0.024, 0.4), m.graphite, bot, false);
  for (let i = 0; i < levels; i++) {
    const y = 0.062 + i * 0.13;
    mesh(grp, pool.rbox(0.27, 0.12, 0.2, 0.01, 1), m.crate, 0, y + 0.06, 0, false);
    mesh(grp, pool.box(0.28, 0.006, 0.21), m.titaniumMid, 0, y + 0.12, 0, false);
    mesh(grp, pool.box(0.006, 0.1, 0.16), m.placard, 0, y + 0.06, 0.103, false);
  }
  parent.add(grp);
}

/** U-channel cable tray running along machine-local X with a few visible cores. */
function addCableTrayX(
  parent: THREE.Object3D,
  ctx: Ctx,
  x0: number,
  x1: number,
  z: number,
  y: number,
  w = 0.1,
): void {
  const { m, pool } = ctx;
  const cx = (x0 + x1) / 2;
  const len = Math.abs(x1 - x0);
  if (len < 0.08) return;
  mesh(parent, pool.box(len, 0.012, w), m.cable, cx, y, z, false);
  for (const sz of [-1, 1]) {
    mesh(parent, pool.box(len, 0.045, 0.01), m.titaniumMid, cx, y + 0.022, z + (sz * w) / 2, false);
  }
  const cores: Xf[] = [];
  for (const cz of [-0.02, 0.014]) cores.push({ x: cx, y: y + 0.018, z: z + cz, rz: Math.PI / 2 });
  addInst(parent, pool.cyl(0.008, 0.008, len * 0.94, 6), m.rubber, cores, false);
}

/** A restrained, generic detail pass applied to every archetype. */
function addDetailKit(ctx: Ctx): void {
  const { g, w, d, h, bY } = ctx;
  addPlacard(g, ctx, w * 0.32, bY + h * 0.36, d * 0.5 + 0.014, 0.13, 0.066, 'z');
  addGaugeCluster(g, ctx, -w * 0.32, bY + h * 0.44, d * 0.5 + 0.016, 'z', 2);
  addCableTrayX(g, ctx, -w * 0.4, w * 0.44, d * 0.47, 0.105);
  addPalletLoad(g, ctx, -w * 0.6, d * 0.6, 0.12, 2);
}

/** Axial fan: static shroud ring + 5-blade rotor registered in rec.spins. */
function addFan(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  r: number,
  axis: 'x' | 'y' | 'z',
  speed: number,
  frameMat: THREE.Material,
): void {
  const { m, pool, rec } = ctx;
  ring(parent, pool, r * 1.04, r * 0.1, frameMat, x, y, z, axis, false, 8, 22);
  const spin = new THREE.Group();
  spin.position.set(x, y, z);
  const hub = new THREE.Mesh(pool.cyl(r * 0.24, r * 0.3, r * 0.36, 12), m.steel);
  if (axis === 'x') hub.rotation.z = Math.PI / 2;
  else if (axis === 'z') hub.rotation.x = Math.PI / 2;
  spin.add(hub);
  const nose = new THREE.Mesh(pool.sphere(r * 0.2, 10, 6), m.guard);
  if (axis === 'x') nose.position.x = r * 0.2;
  else if (axis === 'y') nose.position.y = r * 0.2;
  else nose.position.z = r * 0.2;
  spin.add(nose);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    let blade: THREE.Mesh;
    if (axis === 'y') {
      blade = new THREE.Mesh(pool.box(r * 0.24, r * 0.05, r * 0.82), m.titaniumMid);
      blade.position.set(Math.sin(a) * r * 0.52, 0, Math.cos(a) * r * 0.52);
      blade.rotation.y = a;
    } else if (axis === 'x') {
      blade = new THREE.Mesh(pool.box(r * 0.22, r * 0.05, r * 0.82), m.titaniumMid);
      blade.position.set(0, Math.sin(a) * r * 0.52, Math.cos(a) * r * 0.52);
      blade.rotation.x = -a;
    } else {
      blade = new THREE.Mesh(pool.box(r * 0.22, r * 0.82, r * 0.05), m.titaniumMid);
      blade.position.set(Math.sin(a) * r * 0.52, Math.cos(a) * r * 0.52, 0);
      blade.rotation.z = -a;
    }
    blade.castShadow = false;
    spin.add(blade);
  }
  parent.add(spin);
  rec.spins.push({ obj: spin, axis, speed });
}

/**
 * 2-bone articulated arm with servo actuator cylinders + orange end caps.
 * Shoulder rotates about Y/X, forearm about X (see twin.ts). Upper arm +Y,
 * forearm +Z from the elbow.
 */
function addRoboticArm(
  parent: THREE.Object3D,
  ctx: Ctx,
  x: number,
  y: number,
  z: number,
  reach: number,
  speed: number,
  head: 'gripper' | 'camera',
): THREE.Group {
  const { m, pool, rec } = ctx;
  const root = new THREE.Group();
  root.position.set(x, y, z);
  parent.add(root);

  // pedestal + slew bearing
  mesh(root, pool.cyl(0.085, 0.1, 0.05, 14), m.titanium, 0, 0.025, 0);
  ring(root, pool, 0.09, 0.014, m.steel, 0, 0.055, 0, 'y', false);

  const shoulder = new THREE.Group();
  shoulder.position.set(0, 0.075, 0);
  root.add(shoulder);
  mesh(shoulder, pool.cyl(0.07, 0.08, 0.11, 14), m.titaniumMid, 0, 0.055, 0);
  mesh(shoulder, pool.cyl(0.048, 0.048, 0.13, 12), m.graphite, 0, 0.055, 0);

  // upper arm link (bone enamel) + parallel servo actuator
  const L1 = reach * 0.56;
  mesh(shoulder, pool.rbox(0.07, L1, 0.055, 0.018, 1), m.enamel, 0, 0.1 + L1 / 2, 0);
  const actY = 0.1 + L1 * 0.44;
  const actL = L1 * 0.62;
  rod(shoulder, pool, 0.026, 0.026, actL, 10, m.titanium, 0.06, actY, 0, 'y');
  rod(shoulder, pool, 0.03, 0.03, 0.028, 10, m.safety, 0.06, actY - actL / 2 - 0.014, 0, 'y');
  rod(shoulder, pool, 0.03, 0.03, 0.028, 10, m.safety, 0.06, actY + actL / 2 + 0.014, 0, 'y');
  mesh(shoulder, pool.box(0.03, 0.03, 0.06), m.graphite, 0.035, actY - actL * 0.36, 0);
  mesh(shoulder, pool.box(0.03, 0.03, 0.06), m.graphite, 0.035, actY + actL * 0.36, 0);

  // elbow joint with orange cap
  rod(shoulder, pool, 0.045, 0.045, 0.092, 14, m.steel, 0, 0.1 + L1, 0, 'x');
  rod(shoulder, pool, 0.036, 0.036, 0.1, 12, m.safety, 0, 0.1 + L1, 0, 'x');

  // forearm
  const forearm = new THREE.Group();
  forearm.position.set(0, 0.1 + L1, 0);
  shoulder.add(forearm);
  const L2 = reach * 0.6;
  mesh(forearm, pool.rbox(0.055, 0.052, L2, 0.016, 1), m.enamel, 0, 0, L2 / 2);
  const fAct = L2 * 0.42;
  const fActL = L2 * 0.55;
  rod(forearm, pool, 0.022, 0.022, fActL, 10, m.titanium, 0.048, 0, fAct, 'z');
  rod(forearm, pool, 0.026, 0.026, 0.024, 10, m.safety, 0.048, 0, fAct - fActL / 2 - 0.012, 'z');
  rod(forearm, pool, 0.026, 0.026, 0.024, 10, m.safety, 0.048, 0, fAct + fActL / 2 + 0.012, 'z');

  // wrist + end effector
  rod(forearm, pool, 0.035, 0.035, 0.06, 12, m.steel, 0, 0, L2, 'z');
  if (head === 'gripper') {
    mesh(forearm, pool.rbox(0.085, 0.07, 0.06, 0.016, 1), m.titanium, 0, 0, L2 + 0.045);
    mesh(forearm, pool.box(0.02, 0.075, 0.05), m.steel, -0.036, -0.03, L2 + 0.1);
    mesh(forearm, pool.box(0.02, 0.075, 0.05), m.steel, 0.036, -0.03, L2 + 0.1);
    mesh(forearm, pool.box(0.062, 0.018, 0.05), m.safety, 0, 0.022, L2 + 0.085);
  } else {
    mesh(forearm, pool.rbox(0.085, 0.07, 0.1, 0.016, 1), m.graphite, 0, 0, L2 + 0.06);
    rod(forearm, pool, 0.034, 0.04, 0.07, 14, m.titanium, 0, 0, L2 + 0.135, 'z');
    rod(forearm, pool, 0.026, 0.026, 0.012, 14, m.glass, 0, 0, L2 + 0.175, 'z', false);
    ring(forearm, pool, 0.036, 0.008, m.safety, 0, 0, L2 + 0.125, 'z', false);
  }

  rec.arms.push({ shoulder, forearm, speed, phase: rec.id * 1.3, amp: 0.44 });
  return root;
}

function buildConvItem(item: THREE.Group, ctx: Ctx, kind: 'preform' | 'bottle' | 'carton' | 'crate'): void {
  const { m, pool } = ctx;
  if (kind === 'preform') {
    const body = new THREE.Mesh(pool.cyl(0.024, 0.032, 0.075, 10), m.bottle);
    body.position.y = 0.0375;
    const neck = new THREE.Mesh(pool.cyl(0.03, 0.03, 0.016, 10), m.steel);
    neck.position.y = 0.083;
    const tip = new THREE.Mesh(pool.cyl(0.014, 0.02, 0.022, 8), m.bottle);
    tip.position.y = 0.102;
    item.add(body, neck, tip);
  } else if (kind === 'bottle') {
    const body = new THREE.Mesh(pool.cyl(0.03, 0.034, 0.115, 10), m.bottle);
    body.position.y = 0.0575;
    const shoulder = new THREE.Mesh(pool.cyl(0.016, 0.03, 0.035, 10), m.bottle);
    shoulder.position.y = 0.132;
    const cap = new THREE.Mesh(pool.cyl(0.018, 0.018, 0.022, 10), m.safety);
    cap.position.y = 0.16;
    item.add(body, shoulder, cap);
  } else if (kind === 'carton') {
    const c = new THREE.Mesh(pool.rbox(0.13, 0.085, 0.11, 0.012, 1), m.enamel);
    c.position.y = 0.0425;
    const tape = new THREE.Mesh(pool.box(0.134, 0.012, 0.03), m.safety);
    tape.position.y = 0.088;
    const label = new THREE.Mesh(pool.box(0.05, 0.004, 0.04), m.graphite);
    label.position.set(0.02, 0.0885, 0.03);
    item.add(c, tape, label);
  } else {
    const c = new THREE.Mesh(pool.rbox(0.14, 0.08, 0.12, 0.014, 1), m.crate);
    c.position.y = 0.04;
    const lid = new THREE.Mesh(pool.box(0.146, 0.014, 0.126), m.steel);
    lid.position.y = 0.086;
    const strap = new THREE.Mesh(pool.box(0.03, 0.018, 0.13), m.safety);
    strap.position.y = 0.086;
    item.add(c, lid, strap);
  }
  for (const ch of item.children) {
    ch.castShadow = false;
    ch.receiveShadow = true;
  }
}

interface ConvOpts {
  cx: number;
  cz: number;
  y: number;
  length: number;
  width: number;
  kind: 'preform' | 'bottle' | 'carton' | 'crate';
  lanes?: number;
  perLane?: number;
  speed: number;
  legBottom?: number;
}

/** Multi-lane belt conveyor with rollers, aluminum rails, orange edge strip. */
function addConveyor(ctx: Ctx, o: ConvOpts): THREE.Group {
  const { g, m, pool, rec } = ctx;
  const grp = new THREE.Group();
  grp.position.set(o.cx, o.y, o.cz);
  g.add(grp);
  const L = o.length;
  const W = o.width;

  for (const sz of [-1, 1]) {
    mesh(grp, pool.rbox(L, 0.06, 0.045, 0.016, 1), m.steel, 0, 0, sz * (W / 2));
    mesh(grp, pool.box(L * 0.94, 0.01, 0.012), m.safety, 0, 0.032, sz * (W / 2 + 0.02), false);
  }
  mesh(grp, pool.box(L - 0.08, 0.02, W - 0.05), m.belt, 0, 0.012, 0, false);
  rod(grp, pool, 0.04, 0.04, W - 0.05, 12, m.titanium, -L / 2 + 0.045, 0.01, 0, 'z');
  rod(grp, pool, 0.04, 0.04, W - 0.05, 12, m.titanium, L / 2 - 0.045, 0.01, 0, 'z');

  const nR = Math.max(3, Math.round(L / 0.15));
  const rollers: Xf[] = [];
  for (let i = 0; i < nR; i++) {
    rollers.push({ x: -L / 2 + 0.12 + (i * (L - 0.24)) / (nR - 1), y: 0.004, z: 0, rx: Math.PI / 2 });
  }
  addInst(grp, pool.cyl(0.022, 0.022, W - 0.07, 8), m.titanium, rollers, false);

  if (o.legBottom !== undefined) {
    const legH = Math.max(0.04, o.y - o.legBottom - 0.03);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        mesh(grp, pool.rbox(0.05, legH, 0.05, 0.014, 1), m.titanium, sx * L * 0.4, -0.03 - legH / 2, sz * W * 0.38);
        mesh(grp, pool.cyl(0.05, 0.058, 0.02, 10), m.steel, sx * L * 0.4, -0.03 - legH + 0.01, sz * W * 0.38, false);
      }
      mesh(grp, pool.rbox(0.03, 0.03, W * 0.8, 0.01, 1), m.titanium, sx * L * 0.4, -0.03 - legH * 0.55, 0, false);
    }
  }

  const lanes = o.lanes ?? 1;
  const perLane = o.perLane ?? 4;
  const items: THREE.Object3D[] = [];
  const laneZ = W * 0.24;
  for (let lane = 0; lane < lanes; lane++) {
    const z = lanes === 1 ? 0 : lane === 0 ? -laneZ : laneZ;
    for (let i = 0; i < perLane; i++) {
      const item = new THREE.Group();
      buildConvItem(item, ctx, o.kind);
      const frac = (i + lane * 0.37) / perLane;
      item.position.set((frac - 0.5) * L * 0.84, 0.024, z);
      grp.add(item);
      items.push(item);
    }
  }
  rec.conveyors.push({ items, axis: 'x', span: L * 0.86, baseOffset: 0, speed: o.speed });
  return grp;
}

/** Bone-enamel HMI / control cabinet on a pedestal, front facing +Z. */
function addHmiCabinet(
  ctx: Ctx,
  x: number,
  z: number,
  cw: number,
  ch: number,
  cd: number,
  bottomY: number,
  pedestal: boolean,
): THREE.Group {
  const { g, m, pool } = ctx;
  const grp = new THREE.Group();
  grp.position.set(x, 0, z);
  g.add(grp);
  const midY = bottomY + ch / 2;

  if (pedestal) {
    const pedH = bottomY - ctx.bY;
    if (pedH > 0.04) {
      mesh(grp, pool.rbox(cw * 0.34, pedH, cd * 0.42, 0.016, 1), m.titanium, 0, ctx.bY + pedH / 2, 0);
      mesh(grp, pool.rbox(cw * 0.56, 0.03, cd * 0.66, 0.012, 1), m.graphite, 0, ctx.bY + 0.015, 0);
    }
  }
  // body + seam + door + top cap
  mesh(grp, pool.rbox(cw, ch, cd, 0.024, 2), m.enamel, 0, midY, 0);
  mesh(grp, pool.box(cw * 0.88, ch * 0.86, 0.014), m.graphite, 0, midY, cd / 2 + 0.001, false);
  mesh(grp, pool.rbox(cw * 0.82, ch * 0.8, 0.022, 0.014, 1), m.enamel, 0, midY, cd / 2 + 0.012);
  mesh(grp, pool.rbox(cw * 1.04, 0.026, cd * 1.04, 0.012, 1), m.titanium, 0, bottomY + ch + 0.013, 0);
  // HMI bezel + screen
  const sw = cw * 0.62;
  const sh = ch * 0.42;
  const sy = midY + ch * 0.14;
  mesh(grp, pool.rbox(sw + 0.05, sh + 0.05, 0.03, 0.014, 1), m.graphite, 0, sy, cd / 2 + 0.03);
  mesh(grp, pool.rbox(sw, sh, 0.012, 0.008, 1), m.panel, 0, sy, cd / 2 + 0.044, false);
  // membrane keys row
  const keys: Xf[] = [];
  for (let i = 0; i < 5; i++) keys.push({ x: (i - 2) * (sw * 0.18), y: midY - ch * 0.16, z: cd / 2 + 0.036 });
  addInst(grp, pool.box(sw * 0.12, 0.028, 0.014), m.titanium, keys, false);
  // LEDs on bezel top
  addLed(grp, ctx, -sw * 0.42, sy + sh * 0.5 + 0.02, cd / 2 + 0.05, '#FFB020', 0.015);
  addLed(grp, ctx, -sw * 0.28, sy + sh * 0.5 + 0.02, cd / 2 + 0.05, '#3DDC97', 0.015);
  // handle
  mesh(grp, pool.rbox(0.024, ch * 0.3, 0.03, 0.01, 1), m.steel, cw * 0.36, midY - ch * 0.05, cd / 2 + 0.03);
  // e-stop
  addEStop(grp, ctx, cw * 0.24, midY - ch * 0.28, cd / 2 + 0.02);
  // kick vent slats
  const slats: Xf[] = [];
  for (let i = 0; i < 4; i++) slats.push({ x: 0, y: bottomY + 0.05 + i * 0.026, z: cd / 2 + 0.026, rx: -0.5 });
  addInst(grp, pool.box(cw * 0.5, 0.014, 0.024), m.graphite, slats, false);
  return grp;
}

// ---------------------------------------------------------------------------
// Foot skid: contact-shadow decal, concrete pad, hazard curbs, graphite skid,
// leveling feet + anchor bolts, orange signal strip.
// ---------------------------------------------------------------------------

function buildSkid(ctx: Ctx): void {
  const { g, m, pool, w, d, contactTex } = ctx;
  const aoMat = new THREE.MeshBasicMaterial({
    map: contactTex,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });
  const ao = new THREE.Mesh(pool.plane(w * 1.5 + 0.36, d * 1.5 + 0.36), aoMat);
  ao.rotation.x = -Math.PI / 2;
  ao.position.set(0, 0.004, 0);
  ao.userData.noPick = true;
  g.add(ao);

  // honed concrete equipment pad
  mesh(g, pool.rbox(w * 1.08, 0.036, d * 1.08, 0.014, 1), m.pad, 0, 0.018, 0, false);
  // hazard curb strips front & back
  mesh(g, pool.box(w * 0.98, 0.008, 0.03), m.hazard, 0, 0.039, d * 0.5, false);
  mesh(g, pool.box(w * 0.98, 0.008, 0.03), m.hazard, 0, 0.039, -d * 0.5, false);
  // graphite skid frame: two runners + cross members + deck
  for (const sz of [-1, 1]) {
    mesh(g, pool.rbox(w * 0.94, 0.07, 0.12, 0.02, 1), m.base, 0, 0.036 + 0.035, sz * d * 0.4);
  }
  for (const sx of [-1, 1]) {
    mesh(g, pool.rbox(0.12, 0.07, d * 0.86, 0.02, 1), m.base, sx * w * 0.38, 0.036 + 0.035, 0);
  }
  mesh(g, pool.rbox(w * 0.9, 0.028, d * 0.86, 0.012, 1), m.titanium, 0, 0.12, 0);
  // leveling feet + anchor bolts (instanced)
  const pads: Xf[] = [];
  const bolts: Xf[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pads.push({ x: sx * w * 0.435, y: 0.047, z: sz * d * 0.435 });
      bolts.push({ x: sx * w * 0.455, y: 0.052, z: sz * d * 0.455 });
    }
  }
  addInst(g, pool.cyl(0.06, 0.068, 0.022, 12), m.steel, pads, false);
  addInst(g, pool.cyl(0.015, 0.015, 0.028, 6), m.titaniumMid, bolts, false);
  // thin orange signal strip along the front deck lip
  mesh(g, pool.box(w * 0.8, 0.016, 0.02), m.safety, 0, 0.128, d * 0.432, false);
}

// ---------------------------------------------------------------------------
// MOULDER — blow moulder: lathe vessel, extruded aluminum housing, process
// runs, safety cage, 2-bone arm, 2-lane preform conveyor, HMI cabinet, andon.
// ---------------------------------------------------------------------------

function buildMoulder(ctx: Ctx): void {
  const { g, m, pool, rec, w, d, h, bY } = ctx;
  const bodyH = (h - bY) * 0.74;

  // ---- Vertical lathe vessel (clamp stack) ----
  const vr = clamp(w * 0.2, 0.15, 0.26);
  const vx = -w * 0.19;
  const vz = -d * 0.1;
  const pedH = 0.09;
  const vH = bodyH * 0.84;
  const vBot = bY + pedH;
  const vTop = vBot + vH;

  rod(g, pool, vr * 0.72, vr * 0.9, pedH, 20, m.titanium, vx, bY + pedH / 2, vz, 'y');
  ring(g, pool, vr * 0.84, 0.022, m.steel, vx, bY + pedH - 0.012, vz, 'y', false, 6, 22);
  mesh(g, vesselGeo(vr, vH), m.enamel, vx, vBot, vz);
  ring(g, pool, vr * 1.11, 0.02, m.steel, vx, vBot + 0.054, vz, 'y', false, 6, 24);
  ring(g, pool, vr * 1.07, 0.018, m.steel, vx, vBot + vH * 0.452, vz, 'y', false, 6, 24);
  ring(g, pool, vr * 1.09, 0.022, m.steel, vx, vBot + vH * 0.892, vz, 'y', false, 6, 24);
  const vBolts: Xf[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    vBolts.push({ x: vx + Math.cos(a) * vr * 1.03, y: vBot + 0.088, z: vz + Math.sin(a) * vr * 1.03 });
  }
  addInst(g, pool.cyl(0.014, 0.014, 0.026, 6), m.titanium, vBolts, false);
  // glowing heater bands
  for (const f of [0.22, 0.31, 0.63, 0.72]) {
    ring(g, pool, vr * 0.95, 0.022, m.coil, vx, vBot + vH * f, vz, 'y', false, 6, 24);
  }
  // sight glass on vessel front
  mesh(g, pool.rbox(vr * 0.3, vH * 0.2, 0.024, 0.012, 1), m.graphite, vx, vBot + vH * 0.57, vz + vr * 0.92);
  mesh(g, pool.box(vr * 0.16, vH * 0.15, 0.014), m.glass, vx, vBot + vH * 0.57, vz + vr * 0.94, false);
  // extruder head on vessel top — reciprocating ram (animated as a vertical piston)
  const ramHead = new THREE.Group();
  g.add(ramHead);
  rod(ramHead, pool, vr * 0.34, vr * 0.44, 0.16, 18, m.steel, vx, vTop + 0.06, vz, 'y');
  ring(ramHead, pool, vr * 0.4, 0.02, m.coil, vx, vTop + 0.095, vz, 'y', false, 6, 20);
  rod(ramHead, pool, vr * 0.2, vr * 0.24, 0.1, 14, m.titanium, vx, vTop + 0.19, vz, 'y');
  ring(ramHead, pool, vr * 0.23, 0.016, m.safety, vx, vTop + 0.15, vz, 'y', false, 6, 18);
  rec.pistons.push({ obj: ramHead, axis: 'y', base: 0, amp: 0.055, speed: 4.0, phase: rec.id * 0.9 });

  // ---- Extruded aluminum housing (rear-right) + mounted sub-assemblies ----
  const hw = w * 0.4;
  const hh = bodyH * 0.9;
  const hd = d * 0.42;
  const hx = w * 0.21;
  const hz = -d * 0.2;
  const hBot = bY + 0.03;
  const hTop = hBot + hh;
  const hFront = hz + hd / 2;

  const housing = new THREE.Group();
  g.add(housing);

  mesh(housing, extrudePlate(hw, hh, hd, 0.06, 0.028), m.steel, hx, hBot + hh / 2, hz);
  mesh(housing, pool.box(hw * 0.74, hh * 0.74, 0.016), m.titanium, hx, hBot + hh * 0.5, hFront + 0.004);
  mesh(housing, extrudePlate(hw * 0.66, hh * 0.66, 0.03, 0.04, 0.018), m.enamel, hx, hBot + hh * 0.5, hFront + 0.02);
  mesh(housing, pool.rbox(hw * 1.04, 0.045, hd * 1.04, 0.016, 1), m.titanium, hx, hTop + 0.02, hz);
  mesh(housing, pool.rbox(hw * 1.02, 0.05, hd * 1.02, 0.016, 1), m.graphite, hx, hBot - 0.012, hz);
  mesh(housing, pool.rbox(0.03, 0.16, 0.03, 0.01, 1), m.steel, hx + hw * 0.27, hBot + hh * 0.5, hFront + 0.042);
  // rear cooling ribs + right-side louver vents
  const ribs: Xf[] = [];
  for (let i = 0; i < 5; i++) ribs.push({ x: hx - hw * 0.32 + i * hw * 0.16, y: hBot + hh * 0.5, z: hz - hd / 2 - 0.014 });
  addInst(housing, pool.box(hw * 0.055, hh * 0.8, 0.03), m.titanium, ribs, false);
  const lv: Xf[] = [];
  for (let i = 0; i < 6; i++) lv.push({ x: hx + hw / 2 + 0.006, y: hBot + hh * 0.28 + i * 0.042, z: hz });
  addInst(housing, pool.box(0.012, 0.022, hd * 0.42), m.graphite, lv, false);
  // auxiliary finned drive motor on the rear of the housing
  const auxX = hx - hw * 0.12;
  const auxY = hBot + hh * 0.24;
  const auxZ = hz - hd / 2 - 0.09;
  rod(housing, pool, 0.075, 0.075, 0.18, 14, m.titaniumMid, auxX, auxY, auxZ, 'z');
  addMotorFins(housing, ctx, auxX, auxY, auxZ, 0.075, 0.18, 'z');
  rod(housing, pool, 0.038, 0.038, 0.06, 10, m.graphite, auxX, auxY, auxZ - 0.11, 'z', false);

  // feed hopper on housing top
  rod(housing, pool, hw * 0.3, hw * 0.09, 0.24, 16, m.steel, hx - hw * 0.26, hTop + 0.17, hz, 'y');
  ring(housing, pool, hw * 0.3, 0.02, m.titanium, hx - hw * 0.26, hTop + 0.29, hz, 'y', false, 6, 18);
  rod(housing, pool, 0.055, 0.065, 0.08, 12, m.titanium, hx - hw * 0.26, hTop + 0.05, hz, 'y');

  // articulated arm on housing top (lifts with housing)
  const armReach = clamp(h * 0.22, 0.34, 0.5);
  addRoboticArm(housing, ctx, hx + hw * 0.26, hTop + 0.045, hz + hd * 0.26, armReach, 2.0, 'gripper');

  // process pipes (copper + steel) with clamp collars
  addPipe(
    g,
    [
      [vx, vTop + 0.24, vz],
      [vx, vTop + 0.4, vz - 0.06],
      [vx + 0.16, vTop + 0.46, vz - 0.16],
      [hx + hw * 0.26, hTop + 0.26, hz - hd * 0.24],
      [hx + hw * 0.26, hTop + 0.04, hz - hd * 0.24],
    ],
    0.03,
    m.copper,
    6,
    8,
  );
  addPipe(
    g,
    [
      [hx + hw / 2 + 0.02, hTop - 0.12, hz + 0.1],
      [hx + hw / 2 + 0.085, hTop - 0.2, hz + 0.12],
      [hx + hw / 2 + 0.085, bY + 0.32, hz + 0.12],
      [hx + hw / 2 + 0.075, bY + 0.14, hz + 0.12],
      [hx + hw / 2 - 0.04, bY - 0.005, hz + 0.1],
    ],
    0.026,
    m.pipe,
    5,
    7,
  );
  addPipe(
    g,
    [
      [hx + hw * 0.3, hBot + hh * 0.34, hFront + 0.035],
      [hx + hw * 0.3, hBot + hh * 0.28, hFront + 0.12],
      [hx + hw * 0.34, bY + 0.42, hFront + 0.18],
      [hx + hw * 0.34, bY + 0.2, hFront + 0.2],
      [hx + hw * 0.34, bY - 0.005, hFront + 0.2],
    ],
    0.022,
    m.copper,
    5,
    7,
  );
  // bolted flanges at the clamp/service joints — the giveaway of a real plumbed line
  addFlange(g, ctx, hx + hw / 2 + 0.085, bY + 0.72, hz + 0.12, 0.047, 'y');
  addFlange(g, ctx, hx + hw * 0.34, bY + 0.34, hFront + 0.2, 0.042, 'y');
  addFlange(g, ctx, vx + 0.12, vTop + 0.43, vz - 0.14, 0.05, 'x');
  ring(g, pool, 0.037, 0.016, m.steel, hx + hw / 2 + 0.085, bY + 0.82, hz + 0.12, 'y', false, 6, 16);
  ring(g, pool, 0.037, 0.016, m.steel, hx + hw / 2 + 0.085, bY + 0.56, hz + 0.12, 'y', false, 6, 16);
  ring(g, pool, 0.042, 0.016, m.steel, vx + 0.08, vTop + 0.43, vz - 0.11, 'x', false, 6, 16);

  // ---- Safety cage / guard fence in front of the vessel (frame + tinted panels) ----
  const guard = new THREE.Group();
  g.add(guard);
  const x1 = -w * 0.44;
  const x2 = vx + vr + 0.07;
  const z1 = vz + vr * 1.11 + 0.02;
  const z2 = d * 0.235;
  const y0 = bY;
  const cageH = bodyH * 0.6;
  const cxM = (x1 + x2) / 2;
  const czM = (z1 + z2) / 2;
  for (const px of [x1, x2]) {
    for (const pz of [z1, z2]) {
      mesh(guard, pool.rbox(0.04, cageH, 0.04, 0.014, 1), m.guard, px, y0 + cageH / 2, pz);
    }
  }
  for (const pz of [z1, z2]) {
    mesh(guard, pool.box(x2 - x1 + 0.04, 0.04, 0.04), m.guard, cxM, y0 + cageH, pz);
  }
  for (const px of [x1, x2]) {
    mesh(guard, pool.box(0.04, 0.04, z2 - z1 + 0.04), m.guard, px, y0 + cageH, czM);
  }
  mesh(guard, pool.box(x2 - x1, 0.03, 0.03), m.guard, cxM, y0 + cageH * 0.5, z2);
  // tinted panels (front / left / right) + fine diamond guard mesh behind the glass
  mesh(guard, pool.box(x2 - x1 - 0.08, cageH - 0.12, 0.012), m.glass, cxM, y0 + cageH * 0.5, z2, false);
  mesh(guard, pool.box(0.012, cageH - 0.12, z2 - z1 - 0.08), m.glass, x1, y0 + cageH * 0.5, czM, false);
  mesh(guard, pool.box(0.012, cageH - 0.12, z2 - z1 - 0.08), m.glass, x2, y0 + cageH * 0.5, czM, false);
  mesh(guard, pool.box(x2 - x1 - 0.1, cageH - 0.14, 0.006), m.guardMesh, cxM, y0 + cageH * 0.5, z2 - 0.012, false);
  mesh(guard, pool.box(0.006, cageH - 0.14, z2 - z1 - 0.1), m.guardMesh, x1 + 0.012, y0 + cageH * 0.5, czM, false);
  // orange handle + warning strip
  mesh(guard, pool.box(0.024, 0.2, 0.028), m.safety, x2 - 0.08, y0 + cageH * 0.52, z2 + 0.012);
  mesh(guard, pool.box((x2 - x1) * 0.4, 0.022, 0.046), m.safety, cxM, y0 + cageH, z2);
  explodePart(rec, guard, 0.55);

  // ---- HMI control cabinet (front-right, explodes +X) ----
  const cab = addHmiCabinet(ctx, w * 0.36, d * 0.1, 0.34, bodyH * 0.4, 0.24, bY + bodyH * 0.52, true);
  explodePart(rec, cab, 0, 0.18);

  // status bar, gauge, andon
  addStatusBar(g, ctx, hx - hw * 0.42, hBot + hh * 0.52, hFront + 0.022, hh * 0.5);
  addGauge(g, ctx, hx + hw * 0.2, hBot + hh * 0.74, hFront + 0.045, 0.07);
  addAndon(g, ctx, hx + hw * 0.36, hz - hd * 0.4, hTop + 0.045, h);

  // ---- Multi-lane preform conveyor ----
  addConveyor(ctx, {
    cx: 0,
    cz: d * 0.36,
    y: bY + 0.17,
    length: w * 0.94,
    width: d * 0.22,
    kind: 'preform',
    lanes: 2,
    perLane: 3,
    speed: 0.42,
    legBottom: 0.04,
  });

  explodePart(rec, housing, 0.35);
}

// ---------------------------------------------------------------------------
// CHILLER — twin scroll compressors, finned condenser coil, insulated runs,
// louvered housing, drip tray, gauges, cold LED, twin fans, receiver.
// ---------------------------------------------------------------------------

function buildChiller(ctx: Ctx): void {
  const { g, m, pool, rec, w, d, h, bY } = ctx;
  const bodyH = (h - bY) * 0.76;
  const deckY = bY + bodyH * 0.8;
  const deckTop = deckY + 0.09;
  const cz = -d * 0.08;

  // ---- Drip tray ----
  mesh(g, pool.rbox(w * 0.86, 0.045, d * 0.76, 0.016, 1), m.steel, 0, bY + 0.03, -d * 0.04);
  for (const sz of [-1, 1]) mesh(g, pool.box(w * 0.86, 0.05, 0.024), m.titanium, 0, bY + 0.055, -d * 0.04 + sz * d * 0.38);
  for (const sx of [-1, 1]) mesh(g, pool.box(0.024, 0.05, d * 0.76), m.titanium, sx * w * 0.43, bY + 0.055, -d * 0.04);

  // ---- Twin scroll compressor barrels ----
  const cr = clamp(w * 0.105, 0.11, 0.17);
  const cH = bodyH * 0.56;
  const cZ = -d * 0.16;
  const compX = [-w * 0.29, -w * 0.07];
  const cTopY = bY + 0.1 + cH * 0.9;
  for (let i = 0; i < 2; i++) {
    const cx0 = compX[i];
    rod(g, pool, cr * 1.06, cr * 1.12, 0.05, 20, m.graphite, cx0, bY + 0.075, cZ, 'y');
    rod(g, pool, cr, cr, cH * 0.76, 20, m.enamel, cx0, bY + 0.1 + cH * 0.38, cZ, 'y');
    rod(g, pool, cr * 0.58, cr * 0.98, cH * 0.14, 20, m.enamel, cx0, bY + 0.1 + cH * 0.83, cZ, 'y');
    rod(g, pool, cr * 0.36, cr * 0.4, 0.035, 16, m.steel, cx0, cTopY + 0.0175, cZ, 'y');
    ring(g, pool, cr * 1.005, 0.016, m.steel, cx0, bY + 0.1 + cH * 0.5, cZ, 'y', false, 6, 22);
    ring(g, pool, cr * 0.98, 0.02, m.coil, cx0, bY + 0.1 + cH * 0.24, cZ, 'y', false, 6, 22);
    // orange terminal box on the front face
    mesh(g, pool.rbox(cr * 0.62, cr * 0.8, 0.07, 0.016, 1), m.safety, cx0 + cr * 0.2, bY + 0.1 + cH * 0.52, cZ + cr + 0.018);
    // copper suction stub
    rod(g, pool, 0.034, 0.038, 0.14, 10, m.copper, cx0, cTopY + 0.09, cZ, 'y');
  }

  // ---- Finned condenser coil bank (instanced fins + copper hairpins) ----
  const bankX0 = w * 0.05;
  const bankX1 = w * 0.45;
  const bankZ = -d * 0.18;
  const bankW = d * 0.46;
  const bankH = bodyH * 0.68;
  const bankY = bY + 0.07;
  const finCount = 22;
  const fins: Xf[] = [];
  for (let i = 0; i < finCount; i++) {
    fins.push({ x: bankX0 + ((bankX1 - bankX0) * i) / (finCount - 1), y: bankY + bankH / 2, z: bankZ });
  }
  addInst(g, pool.box(0.012, bankH, bankW), m.steel, fins, true);
  const bankCX = (bankX0 + bankX1) / 2;
  for (const sz of [-1, 1]) {
    mesh(g, pool.rbox(bankX1 - bankX0 + 0.12, 0.04, 0.04, 0.012, 1), m.titanium, bankCX, bankY + bankH + 0.02, bankZ + sz * (bankW / 2 + 0.03));
    mesh(g, pool.rbox(bankX1 - bankX0 + 0.12, 0.04, 0.04, 0.012, 1), m.titanium, bankCX, bankY - 0.02, bankZ + sz * (bankW / 2 + 0.03));
  }
  for (const sx of [-1, 1]) {
    const px = sx > 0 ? bankX1 + 0.04 : bankX0 - 0.04;
    mesh(g, pool.rbox(0.04, bankH + 0.08, 0.04, 0.012, 1), m.titanium, px, bankY + bankH / 2, bankZ - bankW / 2 - 0.03);
    mesh(g, pool.rbox(0.04, bankH + 0.08, 0.04, 0.012, 1), m.titanium, px, bankY + bankH / 2, bankZ + bankW / 2 + 0.03);
  }
  const tubeLen = bankX1 - bankX0 + 0.1;
  const coilTubes: Xf[] = [];
  for (const fy of [0.12, 0.3, 0.48, 0.66, 0.84]) {
    for (const fz of [-0.27, 0.27]) {
      coilTubes.push({ x: bankCX, y: bankY + bankH * fy, z: bankZ + bankW * fz, rz: Math.PI / 2 });
    }
  }
  addInst(g, pool.cyl(0.016, 0.016, tubeLen, 8), m.copper, coilTubes, false);

  // ---- Corner posts carrying the top deck ----
  const postH = deckY - bY - 0.05;
  for (const sx of [-1, 1]) {
    for (const pz of [-d * 0.42, d * 0.2]) {
      mesh(g, pool.rbox(0.055, postH, 0.055, 0.016, 1), m.titanium, sx * w * 0.43, bY + 0.05 + postH / 2, pz);
    }
  }

  // ---- Insulated pipe runs (rubber) with clamp bands ----
  const c0 = compX[0];
  const c1 = compX[1];
  const pTop = cTopY + 0.16;
  addPipe(
    g,
    [
      [c0, pTop, cZ],
      [c0, pTop + 0.12, cZ],
      [c0 + 0.1, pTop + 0.2, cZ - 0.08],
      [w * 0.04, deckY - 0.16, bankZ + bankW * 0.3],
      [bankX0 + 0.04, deckY - 0.12, bankZ + bankW * 0.3],
    ],
    0.042,
    m.rubber,
    6,
    8,
  );
  addPipe(
    g,
    [
      [c1, pTop, cZ],
      [c1, pTop + 0.08, cZ],
      [c1 + 0.08, pTop + 0.14, cZ - 0.06],
      [bankX0 - 0.02, bankY + bankH * 0.9, bankZ - bankW * 0.2],
    ],
    0.036,
    m.rubber,
    6,
    8,
  );
  ring(g, pool, 0.05, 0.014, m.steel, c0, pTop + 0.07, cZ, 'y', false, 6, 16);
  ring(g, pool, 0.044, 0.014, m.steel, c1, pTop + 0.05, cZ, 'y', false, 6, 16);

  // ---- Housing group: top deck, twin fans, receiver tank, louvered panel, andon ----
  const housing = new THREE.Group();
  g.add(housing);
  mesh(housing, pool.rbox(w * 0.92, 0.07, d * 0.78, 0.022, 2), m.enamel, 0, deckY + 0.035, cz);
  mesh(housing, pool.rbox(w * 0.94, 0.02, d * 0.8, 0.01, 1), m.steel, 0, deckY + 0.08, cz);

  const fr = clamp(w * 0.14, 0.12, 0.21);
  for (let i = 0; i < 2; i++) {
    const fx = (i === 0 ? -1 : 1) * w * 0.22;
    const fz = -d * 0.1;
    mesh(housing, pool.cyl(fr * 1.06, fr * 1.06, 0.02, 24), m.graphite, fx, deckTop + 0.01, fz, false);
    addFan(housing, ctx, fx, deckTop + 0.035, fz, fr, 'y', 5.6 + i * 0.9, m.steel);
  }
  // horizontal receiver tank on deck rear
  rod(housing, pool, 0.11, 0.11, w * 0.5, 20, m.enamel, 0, deckTop + 0.14, -d * 0.36, 'x');
  rod(housing, pool, 0.115, 0.115, 0.04, 20, m.steel, -w * 0.27, deckTop + 0.14, -d * 0.36, 'x');
  rod(housing, pool, 0.115, 0.115, 0.04, 20, m.steel, w * 0.27, deckTop + 0.14, -d * 0.36, 'x');
  ring(housing, pool, 0.116, 0.016, m.titanium, -w * 0.13, deckTop + 0.14, -d * 0.36, 'x', false, 6, 22);
  ring(housing, pool, 0.116, 0.016, m.titanium, w * 0.13, deckTop + 0.14, -d * 0.36, 'x', false, 6, 22);
  rod(housing, pool, 0.028, 0.028, 0.1, 8, m.copper, w * 0.18, deckTop + 0.06, -d * 0.36, 'y');

  // louvered housing panel in front of the condenser bank
  const lw = w * 0.4;
  const lh = bodyH * 0.44;
  const lcx = w * 0.25;
  const lz = d * 0.23;
  const ly0 = bY + 0.07;
  mesh(housing, pool.box(lw - 0.04, lh - 0.04, 0.012), m.rubber, lcx, ly0 + lh / 2, lz - 0.022, false);
  for (const sy of [0, 1]) {
    mesh(housing, pool.rbox(lw, 0.035, 0.045, 0.012, 1), m.titanium, lcx, ly0 + sy * lh, lz);
  }
  for (const sx of [-1, 1]) {
    mesh(housing, pool.rbox(0.035, lh, 0.045, 0.012, 1), m.titanium, lcx + sx * (lw / 2 - 0.0175), ly0 + lh / 2, lz);
  }
  const slats: Xf[] = [];
  for (let i = 0; i < 7; i++) {
    slats.push({ x: lcx, y: ly0 + 0.07 + (i * (lh - 0.14)) / 6, z: lz, rx: -0.5 });
  }
  addInst(housing, pool.box(lw - 0.07, 0.016, 0.05), m.titaniumMid, slats, false);

  addAndon(housing, ctx, w * 0.4, -d * 0.4, deckTop, h);
  explodePart(rec, housing, 0.35);

  // ---- Copper header + gauges + orange valve wheels (front-left, explodes -X) ----
  const hdr = new THREE.Group();
  g.add(hdr);
  const hy = bY + bodyH * 0.3;
  const hz = d * 0.34;
  rod(hdr, pool, 0.042, 0.042, w * 0.42, 14, m.copper, -w * 0.27, hy, hz, 'x');
  ring(hdr, pool, 0.046, 0.018, m.steel, -w * 0.47, hy, hz, 'x', false, 6, 16);
  ring(hdr, pool, 0.046, 0.018, m.steel, -w * 0.07, hy, hz, 'x', false, 6, 16);
  rod(hdr, pool, 0.034, 0.034, hy - bY - 0.05, 12, m.copper, -w * 0.42, bY + 0.04 + (hy - bY - 0.04) / 2, hz, 'y');
  addValveWheel(hdr, ctx, -w * 0.42, hy + 0.02, hz + 0.05, 0.085, 'z', 0.06);
  addValveWheel(hdr, ctx, -w * 0.2, hy + 0.16, hz, 0.09, 'y', 0.12);
  addGauge(hdr, ctx, -w * 0.34, hy + 0.02, hz + 0.055, 0.07);
  addGauge(hdr, ctx, -w * 0.13, hy + 0.02, hz + 0.055, 0.07);
  addPipe(
    hdr,
    [
      [-w * 0.06, hy, hz],
      [-w * 0.04, hy, hz - 0.1],
      [w * 0.05, bY + 0.26, d * 0.16],
      [bankX0, bankY + 0.08, bankZ + bankW * 0.5],
    ],
    0.026,
    m.copper,
    5,
    7,
  );
  explodePart(rec, hdr, 0, -0.18);

  // ---- Control box with #6E93B8 cold LED (explodes +X) ----
  const ctrl = new THREE.Group();
  g.add(ctrl);
  const bx = -w * 0.3;
  const by = deckTop + 0.11;
  const bz = d * 0.26;
  mesh(ctrl, pool.rbox(0.32, 0.22, 0.14, 0.022, 2), m.enamel, bx, by, bz);
  mesh(ctrl, pool.rbox(0.36, 0.02, 0.18, 0.01, 1), m.titanium, bx, by + 0.12, bz);
  mesh(ctrl, pool.rbox(0.16, 0.09, 0.012, 0.008, 1), m.panel, bx + 0.045, by + 0.03, bz + 0.072, false);
  // cold-state LED: the only #6E93B8 element (not in rec.leds, never retinted)
  mesh(ctrl, pool.sphere(0.022, 10, 8), m.cold, bx - 0.1, by + 0.045, bz + 0.07, false);
  ring(ctrl, pool, 0.028, 0.007, m.steel, bx - 0.1, by + 0.045, bz + 0.066, 'z', false, 6, 14);
  addLed(ctrl, ctx, bx - 0.1, by - 0.03, bz + 0.072, '#FFB020', 0.016);
  addEStop(ctrl, ctx, bx + 0.11, by - 0.03, bz + 0.07);
  explodePart(rec, ctrl, 0, 0.18);

  addStatusBar(g, ctx, -w * 0.43, bY + bodyH * 0.42, d * 0.2 + 0.05, bodyH * 0.36);
}

// ---------------------------------------------------------------------------
// PRESS — 4-column H-frame, extruded crossheads, hydraulic cylinder, servo
// actuator, light-curtain posts, hopper, outfeed conveyor, guard cage.
// ---------------------------------------------------------------------------

function buildPress(ctx: Ctx): void {
  const { g, m, pool, rec, w, d, h, bY } = ctx;
  const bodyH = (h - bY) * 0.86;
  const bedH = 0.18;
  const bedTop = bY + bedH;
  const zC = -d * 0.04;
  const colH = bodyH * 0.68;
  const crownH = 0.24;
  const crownY = bedTop + colH + crownH / 2;
  const crownTop = crownY + crownH / 2;
  const colX = w * 0.34;
  const colZ = d * 0.26;

  // bed + bolster + orange edge strip
  mesh(g, pool.rbox(w * 0.86, bedH, d * 0.74, 0.028, 2), m.titanium, 0, bY + bedH / 2, zC);
  mesh(g, pool.rbox(w * 0.62, 0.045, d * 0.5, 0.018, 1), m.steel, 0, bedTop + 0.022, zC);
  mesh(g, pool.box(w * 0.56, 0.014, 0.02), m.safety, 0, bY + bedH * 0.5, zC + d * 0.37 + 0.008, false);

  // 4 columns + base collars
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * colX;
      const z = zC + sz * colZ;
      rod(g, pool, 0.052, 0.052, colH, 14, m.steel, x, bedTop + colH / 2, z, 'y');
      rod(g, pool, 0.088, 0.1, 0.05, 14, m.graphite, x, bedTop + 0.025, z, 'y');
    }
  }

  // ---- Crown group (extruded crosshead, hydraulic cylinder, servo, hopper) ----
  const housing = new THREE.Group();
  g.add(housing);
  const crown = mesh(housing, extrudePlate(w * 0.9, d * 0.72, crownH, 0.06, 0.03), m.enamel, 0, crownY, zC);
  crown.rotation.x = Math.PI / 2;
  mesh(housing, pool.rbox(w * 0.86, 0.03, d * 0.68, 0.014, 1), m.steel, 0, crownTop + 0.012, zC);
  mesh(housing, pool.box(w * 0.56, 0.016, 0.02), m.safety, 0, crownY, zC + d * 0.36 + 0.012, false);
  // hex nuts + studs on columns
  const nuts: Xf[] = [];
  const studs: Xf[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * colX;
      const z = zC + sz * colZ;
      nuts.push({ x, y: crownTop + 0.058, z });
      studs.push({ x, y: crownTop + 0.108, z });
    }
  }
  addInst(housing, pool.cyl(0.085, 0.085, 0.06, 6), m.titaniumMid, nuts, true);
  addInst(housing, pool.cyl(0.03, 0.03, 0.09, 10), m.steel, studs, false);

  // hydraulic cylinder
  const hydR = clamp(w * 0.12, 0.11, 0.18);
  rod(housing, pool, hydR, hydR, 0.36, 20, m.steel, 0, crownTop + 0.2, zC, 'y');
  ring(housing, pool, hydR * 1.12, 0.022, m.titanium, 0, crownTop + 0.045, zC, 'y', false, 6, 22);
  rod(housing, pool, hydR * 0.82, hydR * 0.94, 0.06, 20, m.titanium, 0, crownTop + 0.4, zC, 'y');
  ring(housing, pool, hydR * 1.02, 0.02, m.safety, 0, crownTop + 0.24, zC, 'y', false, 6, 22);
  rod(housing, pool, hydR * 0.34, hydR * 0.34, 0.05, 14, m.steel, 0, crownTop + 0.45, zC, 'y');

  // servo actuator on crown right + brackets + rod
  rod(housing, pool, 0.07, 0.07, 0.4, 16, m.titanium, w * 0.26, crownTop + 0.1, zC - d * 0.24, 'x');
  rod(housing, pool, 0.08, 0.08, 0.05, 16, m.safety, w * 0.26 - 0.225, crownTop + 0.1, zC - d * 0.24, 'x');
  rod(housing, pool, 0.034, 0.034, 0.16, 10, m.steel, w * 0.26 + 0.28, crownTop + 0.1, zC - d * 0.24, 'x');
  mesh(housing, pool.rbox(0.05, 0.1, 0.14, 0.014, 1), m.graphite, w * 0.26 - 0.12, crownTop + 0.05, zC - d * 0.24);
  mesh(housing, pool.rbox(0.05, 0.1, 0.14, 0.014, 1), m.graphite, w * 0.26 + 0.12, crownTop + 0.05, zC - d * 0.24);

  // hopper on crown left-rear
  const hopX = -w * 0.3;
  const hopZ = zC - d * 0.16;
  rod(housing, pool, 0.18, 0.055, 0.24, 16, m.steel, hopX, crownTop + 0.17, hopZ, 'y');
  ring(housing, pool, 0.18, 0.02, m.titanium, hopX, crownTop + 0.29, hopZ, 'y', false, 6, 18);
  rod(housing, pool, 0.055, 0.07, 0.08, 12, m.titanium, hopX, crownTop + 0.04, hopZ, 'y');
  ring(housing, pool, 0.075, 0.014, m.safety, hopX, crownTop + 0.045, hopZ, 'y', false, 6, 16);

  // crown gauge + status bar + andon
  addGauge(housing, ctx, -w * 0.26, crownY, zC + d * 0.36 + 0.025, 0.07);
  addStatusBar(housing, ctx, w * 0.38, crownY, zC + d * 0.36 + 0.03, 0.16);
  addAndon(housing, ctx, -w * 0.42, zC + d * 0.26, crownTop + 0.027, h);
  explodePart(rec, housing, 0.35);

  // ---- Moving platen (animated piston) ----
  const platenY = bedTop + 0.44;
  const platen = new THREE.Group();
  platen.position.set(0, platenY, zC);
  g.add(platen);
  const plMesh = mesh(platen, extrudePlate(w * 0.66, d * 0.54, 0.16, 0.05, 0.026), m.enamel, 0, 0, 0);
  plMesh.rotation.x = Math.PI / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      rod(platen, pool, 0.086, 0.086, 0.15, 14, m.titanium, sx * colX, 0, sz * colZ, 'y');
    }
  }
  mesh(platen, pool.rbox(w * 0.42, 0.07, d * 0.34, 0.016, 1), m.steel, 0, -0.115, 0);
  mesh(platen, pool.box(w * 0.32, 0.02, d * 0.26), m.coil, 0, -0.088, 0, false);
  rec.pistons.push({ obj: platen, axis: 'y', base: platenY, amp: 0.09, speed: 3.6, phase: rec.id * 1.1 });

  // piston rod from cylinder down into platen
  const rodTop = crownTop + 0.14;
  const rodBot = platenY + 0.06;
  rod(g, pool, 0.058, 0.058, rodTop - rodBot, 14, m.steel, 0, (rodTop + rodBot) / 2, zC, 'y');

  // ---- Light-curtain posts ----
  const lcX = w * 0.3;
  const lcZ = d * 0.28;
  const lcH = bodyH * 0.56;
  for (const sx of [-1, 1]) {
    const x = sx * lcX;
    mesh(g, pool.rbox(0.055, lcH, 0.06, 0.016, 1), m.graphite, x, bY + 0.02 + lcH / 2, lcZ);
    mesh(g, pool.box(0.016, lcH * 0.84, 0.018), m.accent, x, bY + 0.02 + lcH / 2, lcZ + 0.034, false);
    mesh(g, pool.rbox(0.1, 0.028, 0.11, 0.01, 1), m.steel, x, bY + 0.05, lcZ);
    mesh(g, pool.rbox(0.07, 0.04, 0.075, 0.012, 1), m.titanium, x, bY + 0.02 + lcH + 0.02, lcZ);
    addLed(g, ctx, x, bY + 0.02 + lcH + 0.06, lcZ, '#FFB020', 0.02);
  }

  // ---- Guard cage (frame + tinted panels) ----
  const guard = new THREE.Group();
  g.add(guard);
  const gx = w * 0.36;
  const gzF = d * 0.16;
  const gzR = zC - d * 0.3;
  const gy0 = bedTop + 0.02;
  const cageH = bodyH * 0.5;
  const gcz = (gzF + gzR) / 2;
  for (const px of [-gx, gx]) {
    for (const pz of [gzR, gzF]) {
      mesh(guard, pool.rbox(0.045, cageH, 0.045, 0.014, 1), m.guard, px, gy0 + cageH / 2, pz);
    }
  }
  for (const pz of [gzR, gzF]) {
    mesh(guard, pool.box(gx * 2 + 0.045, 0.04, 0.045), m.guard, 0, gy0 + cageH, pz);
  }
  for (const px of [-gx, gx]) {
    mesh(guard, pool.box(0.045, 0.04, gzF - gzR + 0.045), m.guard, px, gy0 + cageH, gcz);
  }
  mesh(guard, pool.box(gx * 2 - 0.07, cageH - 0.1, 0.012), m.glass, 0, gy0 + cageH * 0.5, gzF, false);
  mesh(guard, pool.box(0.012, cageH - 0.1, gzF - gzR - 0.07), m.glass, -gx, gy0 + cageH * 0.5, gcz, false);
  mesh(guard, pool.box(0.012, cageH - 0.1, gzF - gzR - 0.07), m.glass, gx, gy0 + cageH * 0.5, gcz, false);
  mesh(guard, pool.box(0.024, 0.2, 0.028), m.safety, gx - 0.12, gy0 + cageH * 0.52, gzF + 0.012);
  mesh(guard, pool.box(gx * 0.7, 0.022, 0.05), m.safety, 0, gy0 + cageH, gzF);
  explodePart(rec, guard, 0.55);

  // ---- HMI cabinet (front-left, explodes -X) ----
  const cab = addHmiCabinet(ctx, -w * 0.36, d * 0.38, 0.28, bodyH * 0.36, 0.22, bY + bodyH * 0.5, true);
  explodePart(rec, cab, 0, -0.18);

  // ---- Outfeed conveyor (front-right) ----
  addConveyor(ctx, {
    cx: w * 0.14,
    cz: d * 0.4,
    y: bY + 0.16,
    length: w * 0.62,
    width: d * 0.18,
    kind: 'bottle',
    lanes: 1,
    perLane: 4,
    speed: 0.38,
    legBottom: 0.04,
  });
}

// ---------------------------------------------------------------------------
// MOTOR — lathe pump volute, finned motor barrel, coupling guard, manifold
// pipes with orange valve wheel, base skid, HMI pedestal, andon.
// ---------------------------------------------------------------------------

function buildMotor(ctx: Ctx): void {
  const { g, m, pool, rec, w, d, h, bY } = ctx;
  const bodyH = (h - bY) * 0.82;
  const axisY = bY + 0.11 + bodyH * 0.38;
  const px = -w * 0.26;
  const R = clamp(w * 0.17, 0.15, 0.24);
  const mR = clamp(w * 0.14, 0.13, 0.2);
  const mLen = w * 0.3;
  const mx = w * 0.16;

  // baseplate + machined rails + anchor bolts
  mesh(g, pool.rbox(w * 0.94, 0.08, d * 0.62, 0.022, 2), m.graphite, 0, bY + 0.04, 0);
  for (const sz of [-1, 1]) mesh(g, pool.rbox(w * 0.9, 0.028, 0.1, 0.012, 1), m.steel, 0, bY + 0.092, sz * d * 0.21);
  const anchors: Xf[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) anchors.push({ x: sx * w * 0.42, y: bY + 0.092, z: sz * d * 0.26 });
  }
  addInst(g, pool.cyl(0.022, 0.022, 0.03, 6), m.titanium, anchors, false);

  // pump volute (lathe casing) + suction flange + casing bolts
  const vol = mesh(g, voluteGeo(R, 0.085), m.enamel, px, axisY, 0);
  vol.rotation.z = Math.PI / 2;
  ring(g, pool, R * 0.9, 0.022, m.steel, px - 0.08, axisY, 0, 'x', false, 6, 22);
  ring(g, pool, R * 0.38, 0.02, m.steel, px - 0.14, axisY, 0, 'x', false, 6, 20);
  ring(g, pool, R + 0.004, 0.018, m.coil, px + 0.005, axisY, 0, 'x', false, 6, 24);
  const vBolts: Xf[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    vBolts.push({ x: px - 0.05, y: axisY + Math.cos(a) * R * 0.82, z: Math.sin(a) * R * 0.82, rz: Math.PI / 2 });
  }
  addInst(g, pool.cyl(0.016, 0.016, 0.034, 6), m.titanium, vBolts, false);

  // discharge nozzle + copper riser + rear manifold + valve wheel + gauge
  const dNozY = axisY + R;
  rod(g, pool, 0.072, 0.085, 0.26, 16, m.enamel, px, dNozY + 0.11, 0, 'y');
  ring(g, pool, 0.088, 0.02, m.steel, px, dNozY + 0.245, 0, 'y', false, 6, 18);
  ring(g, pool, 0.078, 0.014, m.safety, px, dNozY + 0.17, 0, 'y', false, 6, 16);
  const topPipeY = dNozY + 0.26;
  const manY = topPipeY + 0.3;
  const manZ = -d * 0.3;
  addPipe(
    g,
    [
      [px, topPipeY, 0],
      [px, topPipeY + 0.16, 0],
      [px + 0.02, topPipeY + 0.28, -d * 0.08],
      [px + 0.12, topPipeY + 0.32, -d * 0.24],
      [px + 0.26, manY, manZ],
    ],
    0.04,
    m.copper,
    6,
    8,
  );
  rod(g, pool, 0.045, 0.045, w * 0.48, 14, m.copper, w * 0.06, manY, manZ, 'x');
  ring(g, pool, 0.05, 0.018, m.steel, w * 0.06 - w * 0.24, manY, manZ, 'x', false, 6, 16);
  ring(g, pool, 0.05, 0.018, m.steel, w * 0.06 + w * 0.24, manY, manZ, 'x', false, 6, 16);
  addValveWheel(g, ctx, w * 0.02, manY + 0.15, manZ, 0.09, 'y', 0.11);
  addGauge(g, ctx, px, dNozY + 0.3, 0.08, 0.07);

  // ---- Coupling guard (orange, explodes +0.55) ----
  const guard = new THREE.Group();
  g.add(guard);
  const cgX = (px + 0.085 + (mx - mLen / 2)) / 2;
  rod(guard, pool, 0.115, 0.115, 0.24, 16, m.safety, cgX, axisY, 0, 'x');
  ring(guard, pool, 0.12, 0.016, m.steel, cgX - 0.12, axisY, 0, 'x', false, 6, 20);
  ring(guard, pool, 0.12, 0.016, m.steel, cgX + 0.12, axisY, 0, 'x', false, 6, 20);
  ring(guard, pool, 0.12, 0.014, m.titanium, cgX, axisY, 0, 'x', false, 6, 20);
  mesh(guard, pool.rbox(0.16, 0.03, 0.05, 0.01, 1), m.graphite, cgX, axisY + 0.12, 0);
  rod(g, pool, 0.035, 0.035, 0.36, 10, m.steel, cgX, axisY, 0, 'x');
  explodePart(rec, guard, 0.55);

  // ---- Finned motor barrel ----
  rod(g, pool, mR * 0.94, mR * 0.94, mLen, 20, m.titaniumMid, mx, axisY, 0, 'x');
  const rf = mR * 0.94 + 0.024;
  const fins: Xf[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    fins.push({ x: mx, y: axisY + Math.cos(a) * rf, z: Math.sin(a) * rf, rx: a });
  }
  addInst(g, pool.box(mLen * 0.88, 0.06, 0.02), m.steel, fins, false);
  rod(g, pool, mR * 1.0, mR * 1.0, 0.05, 20, m.steel, mx - mLen / 2 - 0.015, axisY, 0, 'x');
  rod(g, pool, mR * 0.98, mR * 0.98, 0.04, 20, m.titanium, mx + mLen / 2 + 0.01, axisY, 0, 'x');
  // fan cowl + spinning fan
  rod(g, pool, mR * 0.9, mR * 0.94, 0.11, 20, m.steel, mx + mLen / 2 + 0.08, axisY, 0, 'x');
  mesh(g, pool.cyl(mR * 0.86, mR * 0.86, 0.02, 20), m.graphite, mx + mLen / 2 + 0.1, axisY, 0, false).rotation.z = Math.PI / 2;
  addFan(g, ctx, mx + mLen / 2 + 0.135, axisY, 0, mR * 0.74, 'x', 6.2, m.steel);

  // terminal box on motor top
  mesh(g, pool.rbox(0.18, 0.1, 0.22, 0.02, 1), m.graphite, mx, axisY + mR + 0.06, 0);
  mesh(g, pool.rbox(0.2, 0.03, 0.24, 0.012, 1), m.enamel, mx, axisY + mR + 0.125, 0);
  mesh(g, pool.box(0.12, 0.012, 0.014), m.safety, mx, axisY + mR + 0.125, 0.124, false);
  rod(g, pool, 0.028, 0.028, 0.06, 8, m.copper, mx + 0.1, axisY + mR + 0.06, 0, 'x');

  // feet / saddles
  const baseTop = bY + 0.106;
  const footH = Math.max(0.05, axisY - mR * 0.88 - baseTop);
  for (const sx of [-1, 1]) {
    mesh(g, pool.rbox(0.09, footH, d * 0.34, 0.016, 1), m.graphite, mx + sx * mLen * 0.3, baseTop + footH / 2, 0);
  }
  const footH2 = Math.max(0.05, axisY - R * 0.86 - baseTop);
  mesh(g, pool.rbox(0.16, footH2, d * 0.32, 0.016, 1), m.graphite, px, baseTop + footH2 / 2, 0);

  // ---- HMI pedestal (front-right, explodes +X) ----
  const cab = addHmiCabinet(ctx, w * 0.36, d * 0.26, 0.3, bodyH * 0.36, 0.2, bY + bodyH * 0.5, true);
  explodePart(rec, cab, 0, 0.18);
  addStatusBar(g, ctx, w * 0.36, bY + bodyH * 0.26, d * 0.26 + 0.025 + 0.02, bodyH * 0.3);

  // andon mast at rear-right
  addAndon(g, ctx, w * 0.4, -d * 0.26, bY + 0.11, h);
}

// ---------------------------------------------------------------------------
// BENCH — extruded aluminum profile legs, stone top, overhead inspection
// gantry, articulated camera arm, monitor, part bins, carton conveyor.
// ---------------------------------------------------------------------------

function buildBench(ctx: Ctx): void {
  const { g, m, pool, rec, w, d, h, bY } = ctx;
  const legH = 0.82;
  const topY = bY + legH + 0.035;
  const topSurf = topY + 0.035;
  const gantryH = Math.max(0.4, (h - topSurf) * 0.56);
  const gantryY = topSurf + gantryH;
  const lx = w * 0.43;
  const lz = d * 0.36;

  // extruded aluminum profile legs + foot plates + gussets
  const legGeo = profileGeo(0.075, legH);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      mesh(g, legGeo, m.steel, sx * lx, bY, sz * lz);
      mesh(g, pool.rbox(0.11, 0.022, 0.11, 0.008, 1), m.titanium, sx * lx, bY + 0.011, sz * lz);
      mesh(g, pool.rbox(0.05, 0.05, 0.05, 0.012, 1), m.graphite, sx * lx, topY - 0.06, sz * lz);
    }
  }
  // stretchers + lower shelf + crates
  for (const sz of [-1, 1]) mesh(g, pool.rbox(w * 0.86, 0.04, 0.04, 0.012, 1), m.steel, 0, bY + 0.14, sz * lz);
  for (const sx of [-1, 1]) mesh(g, pool.rbox(0.04, 0.04, d * 0.72, 0.012, 1), m.steel, sx * lx, bY + 0.14, 0);
  mesh(g, pool.rbox(w * 0.84, 0.028, d * 0.7, 0.012, 1), m.enamel, 0, bY + 0.175, 0);
  for (let i = 0; i < 2; i++) {
    const bx = -w * 0.16 + i * w * 0.3;
    mesh(g, pool.rbox(0.28, 0.16, 0.22, 0.018, 1), m.crate, bx, bY + 0.27, -d * 0.08);
    mesh(g, pool.box(0.24, 0.01, 0.18), m.rubber, bx, bY + 0.35, -d * 0.08, false);
  }

  // stone top + brushed edge trim + orange strip
  mesh(g, pool.rbox(w * 0.98, 0.07, d * 0.86, 0.022, 2), m.stone, 0, topY, 0);
  mesh(g, pool.box(w * 0.98, 0.024, 0.016), m.steel, 0, topY, d * 0.43 + 0.006);
  mesh(g, pool.box(w * 0.56, 0.012, 0.012), m.safety, 0, topY - 0.026, d * 0.43 + 0.012, false);

  // bench-top carton conveyor
  addConveyor(ctx, {
    cx: 0,
    cz: d * 0.12,
    y: topSurf + 0.12,
    length: w * 0.74,
    width: d * 0.24,
    kind: 'carton',
    lanes: 1,
    perLane: 4,
    speed: 0.45,
    legBottom: topSurf,
  });

  // ---- Overhead inspection gantry (explodes +0.35) ----
  const gantry = new THREE.Group();
  g.add(gantry);
  const gz = -d * 0.3;
  const postGeo = profileGeo(0.07, gantryH);
  for (const sx of [-1, 1]) {
    mesh(gantry, postGeo, m.steel, sx * w * 0.45, topSurf, gz);
    mesh(gantry, pool.rbox(0.12, 0.022, 0.12, 0.008, 1), m.titanium, sx * w * 0.45, topSurf + 0.011, gz);
    mesh(gantry, pool.rbox(0.06, 0.06, 0.06, 0.014, 1), m.graphite, sx * w * 0.45, gantryY - 0.05, gz);
  }
  mesh(gantry, pool.rbox(w * 0.96, 0.085, 0.085, 0.022, 1), m.steel, 0, gantryY + 0.02, gz);
  mesh(gantry, pool.rbox(w * 0.68, 0.05, 0.11, 0.016, 1), m.graphite, 0, gantryY - 0.045, gz);
  mesh(gantry, pool.box(w * 0.6, 0.016, 0.07), m.lamp, 0, gantryY - 0.078, gz, false);
  // gantry scanner head
  mesh(gantry, pool.rbox(0.1, 0.085, 0.1, 0.016, 1), m.titanium, w * 0.1, gantryY - 0.045, gz);
  rod(gantry, pool, 0.032, 0.036, 0.05, 12, m.steel, w * 0.1, gantryY - 0.105, gz, 'y');
  rod(gantry, pool, 0.024, 0.024, 0.012, 12, m.glass, w * 0.1, gantryY - 0.132, gz, 'y', false);
  addStatusBar(gantry, ctx, w * 0.45, topSurf + gantryH * 0.55, gz + 0.06, gantryH * 0.5);
  addAndon(gantry, ctx, w * 0.4, gz, gantryY + 0.063, h);
  explodePart(rec, gantry, 0.35);

  // ---- Articulated camera arm (explodes +X) ----
  const armReach = clamp(h * 0.2, 0.3, 0.4);
  const armRoot = addRoboticArm(g, ctx, w * 0.26, topSurf, -d * 0.22, armReach, 1.5, 'camera');
  explodePart(rec, armRoot, 0, 0.18);

  // ---- Monitor on stand (explodes -X) ----
  const mon = new THREE.Group();
  g.add(mon);
  const mxp = -w * 0.28;
  const mz = -d * 0.26;
  mesh(mon, pool.cyl(0.075, 0.085, 0.022, 16), m.graphite, mxp, topSurf + 0.011, mz);
  rod(mon, pool, 0.022, 0.026, 0.24, 10, m.steel, mxp, topSurf + 0.13, mz, 'y');
  mesh(mon, pool.rbox(0.09, 0.07, 0.05, 0.016, 1), m.titanium, mxp, topSurf + 0.27, mz);
  const monY = topSurf + 0.4;
  const bezel = mesh(mon, pool.rbox(0.46, 0.31, 0.04, 0.018, 1), m.graphite, mxp, monY, mz + 0.03);
  bezel.rotation.x = -0.1;
  const scr = mesh(mon, pool.rbox(0.41, 0.26, 0.014, 0.01, 1), m.panel, mxp, monY + 0.004, mz + 0.052, false);
  scr.rotation.x = -0.1;
  mesh(mon, pool.box(0.1, 0.012, 0.012), m.safety, mxp, monY - 0.142, mz + 0.07, false);
  explodePart(rec, mon, 0, -0.18);

  // ---- Part bins on bench top front-left ----
  const binW = 0.19;
  const binH = 0.105;
  const binD = 0.15;
  const binMats = [m.enamel, m.titaniumMid, m.steel];
  for (let i = 0; i < 3; i++) {
    const bx = -w * 0.36 + i * 0.22;
    const bz = d * 0.33;
    mesh(g, pool.rbox(binW, binH, binD, 0.016, 1), binMats[i], bx, topSurf + binH / 2, bz);
    mesh(g, pool.box(binW - 0.04, 0.008, binD - 0.04), m.rubber, bx, topSurf + binH - 0.002, bz, false);
    mesh(g, pool.box(binW * 0.5, 0.022, 0.008), m.safety, bx, topSurf + binH * 0.5, bz + binD / 2 + 0.002, false);
  }

  // e-stop pod on the bench front edge
  mesh(g, pool.rbox(0.18, 0.1, 0.07, 0.016, 1), m.graphite, w * 0.26, topY - 0.01, d * 0.43 + 0.045);
  addEStop(g, ctx, w * 0.26, topY - 0.01, d * 0.43 + 0.08);
}

// ---------------------------------------------------------------------------
// RACK — perforated-door cabinet with blade window, cable bundles, UPS,
// floor vent, top cable tray + exhaust fan, andon.
// ---------------------------------------------------------------------------

function buildRack(ctx: Ctx): void {
  const { g, m, pool, rec, w, d, h, bY } = ctx;
  const bodyH = (h - bY) * 0.84;
  const rTop = bY + bodyH;
  const rW = w * 0.62;
  const rD = d * 0.72;
  const rX = -w * 0.16;
  const fZ = rD / 2;
  const doorY = bY + bodyH * 0.5;

  // plinth + recessed body + top cap
  mesh(g, pool.rbox(rW * 1.02, 0.07, rD * 1.02, 0.016, 1), m.graphite, rX, bY + 0.035, 0);
  mesh(g, pool.rbox(rW, bodyH, rD - 0.07, 0.026, 2), m.titanium, rX, doorY, -0.035);
  mesh(g, pool.rbox(rW * 1.04, 0.045, rD * 1.04, 0.016, 1), m.steel, rX, rTop + 0.022, 0);

  // ---- Perforated door group (explodes +0.35) ----
  const door = new THREE.Group();
  g.add(door);
  const doorW = rW * 0.9;
  const dz = fZ + 0.022;
  const winY = bY + bodyH * 0.76;
  const winH = bodyH * 0.24;
  const winW = doorW * 0.8;
  const y0 = bY + 0.07;
  const y1 = winY - winH / 2 - 0.028;
  const y2 = winY + winH / 2 + 0.028;
  const y3 = bY + bodyH * 0.95;
  // lower perforated slab + top slab + window stiles
  mesh(door, pool.rbox(doorW, y1 - y0, 0.028, 0.018, 1), m.steel, rX, (y0 + y1) / 2, dz);
  mesh(door, pool.rbox(doorW, y3 - y2, 0.028, 0.018, 1), m.steel, rX, (y2 + y3) / 2, dz);
  for (const sx of [-1, 1]) {
    mesh(door, pool.rbox(0.05, winH + 0.056, 0.028, 0.014, 1), m.steel, rX + sx * (doorW / 2 - 0.025), winY, dz);
  }
  // perforation grid on the lower slab
  const holes: Xf[] = [];
  const cols = 7;
  const rows = 11;
  const gridW = doorW * 0.78;
  const gy0 = y0 + 0.07;
  const gy1 = y1 - 0.07;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      holes.push({
        x: rX - gridW / 2 + (gridW * c) / (cols - 1),
        y: gy0 + ((gy1 - gy0) * r) / (rows - 1),
        z: dz + 0.0145,
      });
    }
  }
  addInst(door, pool.box(0.05, 0.02, 0.006), m.rubber, holes, false);
  // window bezel + tinted glass
  mesh(door, pool.box(winW + 0.03, 0.026, 0.022), m.graphite, rX, winY + winH / 2 + 0.013, dz + 0.004);
  mesh(door, pool.box(winW + 0.03, 0.026, 0.022), m.graphite, rX, winY - winH / 2 - 0.013, dz + 0.004);
  mesh(door, pool.rbox(winW, winH, 0.012, 0.008, 1), m.glass, rX, winY, dz + 0.004, false);
  // blade rows + status LEDs behind the glass
  for (let i = 0; i < 4; i++) {
    const by = winY - winH * 0.36 + i * winH * 0.24;
    mesh(door, pool.rbox(winW * 0.94, winH * 0.15, 0.04, 0.01, 1), m.titaniumMid, rX, by, 0.52, false);
    addLed(door, ctx, rX - winW * 0.34, by, 0.545, i % 2 === 0 ? '#3DDC97' : '#FFB020', 0.012);
    addLed(door, ctx, rX - winW * 0.29, by, 0.545, '#FFB020', 0.011);
  }
  // door handle, orange strip, hinges
  mesh(door, pool.rbox(0.03, 0.26, 0.035, 0.012, 1), m.steel, rX + doorW * 0.44, doorY, dz + 0.035);
  mesh(door, pool.box(doorW * 0.36, 0.016, 0.014), m.safety, rX, bY + bodyH * 0.085, dz + 0.02, false);
  const hinges: Xf[] = [];
  for (const f of [-0.3, 0, 0.3]) {
    hinges.push({ x: rX - doorW / 2 - 0.006, y: doorY + f * bodyH * 0.9, z: dz + 0.008 });
  }
  addInst(door, pool.cyl(0.018, 0.018, 0.09, 10), m.steel, hinges, false);
  // side cheeks framing the recessed door
  for (const sx of [-1, 1]) {
    mesh(g, pool.rbox(0.04, bodyH * 0.92, 0.1, 0.014, 1), m.titanium, rX + sx * rW * 0.485, doorY, fZ + 0.015);
  }
  explodePart(rec, door, 0.35);

  // ---- Cable bundles down the left side ----
  const bxL = rX - rW * 0.5 - 0.028;
  const bundleZ = [-0.2, 0.02, 0.24];
  const bundleR = [0.03, 0.024, 0.02];
  const bundleM = [m.rubber, m.copper, m.rubber];
  for (let i = 0; i < 3; i++) {
    const z = bundleZ[i];
    addPipe(
      g,
      [
        [rX - rW * 0.36, rTop + 0.05, z],
        [rX - rW * 0.44, rTop + 0.02, z],
        [bxL, rTop - 0.25, z],
        [bxL, bY + 0.24, z],
        [bxL + 0.02, bY + 0.1, z],
        [rX - rW * 0.42, bY - 0.005, z],
      ],
      bundleR[i],
      bundleM[i],
      6,
      7,
    );
  }
  mesh(g, pool.rbox(0.05, 0.035, 0.52, 0.012, 1), m.steel, bxL - 0.01, rTop - 0.3, 0.02);
  mesh(g, pool.rbox(0.05, 0.035, 0.52, 0.012, 1), m.steel, bxL - 0.01, bY + 0.42, 0.02);

  // ---- UPS beside the rack (explodes +X) ----
  const ups = new THREE.Group();
  ups.position.set(w * 0.35, bY + 0.22, d * 0.05);
  g.add(ups);
  mesh(ups, pool.rbox(0.3, 0.44, 0.5, 0.022, 2), m.enamel, 0, 0, 0);
  mesh(ups, pool.rbox(0.16, 0.025, 0.04, 0.01, 1), m.steel, 0, 0.232, 0.1);
  const uv: Xf[] = [];
  for (let i = 0; i < 5; i++) uv.push({ x: 0, y: -0.14 + i * 0.03, z: 0.252 });
  addInst(ups, pool.box(0.2, 0.016, 0.014), m.graphite, uv, false);
  mesh(ups, pool.rbox(0.16, 0.06, 0.012, 0.008, 1), m.panel, -0.02, 0.12, 0.252, false);
  addLed(ups, ctx, -0.1, 0.17, 0.252, '#3DDC97', 0.014);
  addLed(ups, ctx, -0.06, 0.17, 0.252, '#FFB020', 0.013);
  mesh(ups, pool.box(0.2, 0.014, 0.012), m.safety, 0, 0.2, 0.252, false);
  explodePart(rec, ups, 0, 0.18);

  // ---- Floor vent on the pad in front ----
  const vx = -w * 0.2;
  const vz = d * 0.435;
  mesh(g, pool.box(0.46, 0.006, 0.17), m.rubber, vx, 0.04, vz, false);
  mesh(g, pool.rbox(0.52, 0.018, 0.2, 0.01, 1), m.steel, vx, 0.046, vz);
  const vs: Xf[] = [];
  for (let i = 0; i < 6; i++) vs.push({ x: vx, y: 0.055, z: vz - 0.075 + i * 0.03, rx: -0.5 });
  addInst(g, pool.box(0.46, 0.014, 0.02), m.graphite, vs, false);

  // ---- Top group: cable tray, exhaust fan, andon (explodes +0.35) ----
  const top = new THREE.Group();
  g.add(top);
  const trayBase = rTop + 0.045;
  const trayZ = d * 0.12;
  for (const sx of [-1, 1]) {
    mesh(top, pool.rbox(0.04, 0.05, 0.04, 0.012, 1), m.titanium, rX + sx * 0.17, trayBase + 0.025, trayZ - 0.16);
    mesh(top, pool.rbox(0.04, 0.05, 0.04, 0.012, 1), m.titanium, rX + sx * 0.17, trayBase + 0.025, trayZ + 0.16);
    mesh(top, pool.rbox(0.03, 0.045, d * 0.44, 0.012, 1), m.steel, rX + sx * 0.17, trayBase + 0.0725, trayZ);
  }
  const rungs: Xf[] = [];
  for (let i = 0; i < 6; i++) rungs.push({ x: rX, y: trayBase + 0.058, z: trayZ - 0.15 + (i * 0.3) / 5 });
  addInst(top, pool.box(0.37, 0.016, 0.03), m.titanium, rungs, false);
  rod(top, pool, 0.02, 0.02, d * 0.46, 8, m.rubber, rX - 0.08, trayBase + 0.075, trayZ, 'z');
  rod(top, pool, 0.02, 0.02, d * 0.46, 8, m.copper, rX, trayBase + 0.075, trayZ, 'z');
  rod(top, pool, 0.02, 0.02, d * 0.46, 8, m.rubber, rX + 0.08, trayBase + 0.075, trayZ, 'z');
  // exhaust fan
  const fz = -d * 0.18;
  mesh(top, pool.cyl(0.178, 0.178, 0.018, 24), m.graphite, rX, trayBase + 0.009, fz, false);
  addFan(top, ctx, rX, trayBase + 0.03, fz, 0.16, 'y', 5.2, m.steel);
  addAndon(top, ctx, rX + rW * 0.38, -d * 0.34, trayBase, h);
  explodePart(rec, top, 0.35);

  addStatusBar(g, ctx, rX - rW * 0.485, doorY, fZ + 0.015 + 0.05 + 0.022, bodyH * 0.4);
}

// ---------------------------------------------------------------------------
// CABINET — industrial control cabinet: door seams, HMI screen, gauge,
// e-stop, side conduits + junction box, top cable tray, beacon, andon.
// ---------------------------------------------------------------------------

function buildCabinet(ctx: Ctx): void {
  const { g, m, pool, rec, w, d, h, bY } = ctx;
  const bodyH = (h - bY) * 0.82;
  const cW = w * 0.76;
  const cD = d * 0.6;
  const cZ = -d * 0.04;
  const bodyBot = bY + 0.1;
  const cTop = bodyBot + bodyH;
  const midY = bodyBot + bodyH / 2;
  const fZ = cZ + cD / 2;

  // plinth + bone enamel body + top cap
  mesh(g, pool.rbox(cW * 1.02, 0.1, cD * 1.02, 0.018, 1), m.graphite, 0, bY + 0.05, cZ);
  mesh(g, pool.rbox(cW, bodyH, cD, 0.028, 2), m.enamel, 0, midY, cZ);
  mesh(g, pool.rbox(cW * 1.04, 0.05, cD * 1.04, 0.018, 1), m.titanium, 0, cTop + 0.025, cZ);

  // ---- Doors group (explodes +0.35) ----
  const doors = new THREE.Group();
  g.add(doors);
  const doorH = bodyH * 0.84;
  const dzF = fZ + 0.022;
  mesh(doors, pool.box(cW * 0.9, doorH + 0.04, 0.014), m.graphite, 0, midY, fZ + 0.004);
  const doorGeo = extrudePlate(cW * 0.41, doorH, 0.028, 0.035, 0.016);
  mesh(doors, doorGeo, m.enamel, -cW * 0.22, midY, dzF);
  mesh(doors, doorGeo, m.enamel, cW * 0.22, midY, dzF);
  // handles + orange latch
  for (const sx of [-1, 1]) {
    mesh(doors, pool.rbox(0.03, 0.24, 0.035, 0.01, 1), m.steel, sx * cW * 0.045, midY - 0.06, dzF + 0.05);
  }
  mesh(doors, pool.box(0.022, 0.1, 0.016), m.safety, cW * 0.045, midY - 0.06, dzF + 0.07, false);
  // hinges
  const hinges: Xf[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      hinges.push({ x: sx * cW * 0.43, y: midY + sy * doorH * 0.32, z: dzF + 0.024 });
    }
  }
  addInst(doors, pool.cyl(0.018, 0.018, 0.09, 10), m.steel, hinges, false);

  // HMI on left door
  const hmiX = -cW * 0.22;
  const hmiY = midY + bodyH * 0.15;
  mesh(doors, pool.rbox(0.46, 0.34, 0.05, 0.018, 1), m.graphite, hmiX, hmiY, dzF + 0.04);
  mesh(doors, pool.rbox(0.4, 0.27, 0.014, 0.01, 1), m.panel, hmiX, hmiY + 0.012, dzF + 0.068, false);
  const btns: Xf[] = [];
  for (let i = 0; i < 6; i++) btns.push({ x: hmiX - 0.15 + i * 0.06, y: hmiY - 0.135, z: dzF + 0.067 });
  addInst(doors, pool.box(0.036, 0.026, 0.014), m.titanium, btns, false);
  addLed(doors, ctx, hmiX - 0.18, hmiY + 0.18, dzF + 0.07, '#3DDC97', 0.015);
  addLed(doors, ctx, hmiX - 0.14, hmiY + 0.18, dzF + 0.07, '#FFB020', 0.015);
  // data plate + warning strip on left door lower
  mesh(doors, pool.rbox(0.16, 0.09, 0.012, 0.008, 1), m.steel, hmiX, midY - bodyH * 0.22, dzF + 0.018);
  mesh(doors, pool.box(cW * 0.28, 0.02, 0.016), m.safety, hmiX, midY - bodyH * 0.34, dzF + 0.016, false);
  // right door: gauge, e-stop, vent slats
  addGauge(doors, ctx, cW * 0.22, midY + bodyH * 0.2, dzF + 0.018, 0.075);
  addEStop(doors, ctx, cW * 0.3, midY - 0.02, dzF + 0.018);
  const vs: Xf[] = [];
  for (let i = 0; i < 6; i++) {
    vs.push({ x: cW * 0.22, y: midY - bodyH * 0.24 - i * 0.045, z: dzF + 0.02, rx: -0.5 });
  }
  addInst(doors, pool.box(cW * 0.28, 0.02, 0.03), m.titanium, vs, false);
  explodePart(rec, doors, 0.35);

  // ---- Side conduits + junction box (explodes +X) ----
  const cond = new THREE.Group();
  g.add(cond);
  const cpx = cW / 2 + 0.06;
  for (const [zOff, rad, mat] of [
    [-0.14, 0.032, m.pipe],
    [0.12, 0.026, m.copper],
  ] as Array<[number, number, THREE.Material]>) {
    const z = cZ + zOff;
    addPipe(
      cond,
      [
        [cW * 0.3, cTop + 0.055, z],
        [cpx - 0.06, cTop + 0.115, z],
        [cpx, cTop + 0.02, z],
        [cpx, bY + 0.16, z],
        [cpx, bY + 0.05, z],
      ],
      rad,
      mat,
      6,
      8,
    );
  }
  mesh(cond, pool.rbox(0.1, 0.035, 0.36, 0.012, 1), m.steel, cpx - 0.035, cTop - 0.45, cZ - 0.01);
  mesh(cond, pool.rbox(0.1, 0.035, 0.36, 0.012, 1), m.steel, cpx - 0.035, bY + 0.5, cZ - 0.01);
  mesh(cond, pool.rbox(0.12, 0.22, 0.26, 0.02, 1), m.enamel, cW / 2 + 0.06, midY - bodyH * 0.1, cZ + 0.06);
  explodePart(rec, cond, 0, 0.18);

  // ---- Top group: cable tray, beacon, andon (explodes +0.35) ----
  const top = new THREE.Group();
  g.add(top);
  const trayBase = cTop + 0.05;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      mesh(top, pool.rbox(0.04, 0.05, 0.04, 0.012, 1), m.titanium, sx * 0.16, trayBase + 0.025, cZ + sz * 0.24);
    }
    mesh(top, pool.rbox(0.03, 0.05, cD * 0.72, 0.012, 1), m.steel, sx * 0.16, trayBase + 0.075, cZ);
  }
  const rungs: Xf[] = [];
  for (let i = 0; i < 6; i++) rungs.push({ x: 0, y: trayBase + 0.058, z: cZ - cD * 0.3 + (i * cD * 0.6) / 5 });
  addInst(top, pool.box(0.35, 0.016, 0.03), m.titanium, rungs, false);
  rod(top, pool, 0.02, 0.02, cD * 0.76, 8, m.rubber, -0.08, trayBase + 0.085, cZ, 'z');
  rod(top, pool, 0.02, 0.02, cD * 0.76, 8, m.copper, 0, trayBase + 0.085, cZ, 'z');
  rod(top, pool, 0.02, 0.02, cD * 0.76, 8, m.rubber, 0.08, trayBase + 0.085, cZ, 'z');
  // beacon on short mast
  const bx = cW * 0.3;
  const bz = cZ + cD * 0.26;
  rod(top, pool, 0.02, 0.026, 0.1, 10, m.steel, bx, trayBase + 0.05, bz, 'y');
  rod(top, pool, 0.058, 0.064, 0.03, 14, m.graphite, bx, trayBase + 0.105, bz, 'y');
  const beacon = addLed(top, ctx, bx, trayBase + 0.16, bz, '#FF4D00', 0.05);
  beacon.scale.set(1, 1.25, 1);
  rod(top, pool, 0.036, 0.036, 0.016, 12, m.graphite, bx, trayBase + 0.228, bz, 'y');
  addAndon(top, ctx, -cW * 0.32, cZ - cD * 0.3, trayBase, h);
  explodePart(rec, top, 0.35);

  addStatusBar(g, ctx, cW / 2 + 0.032, midY, cZ + cD * 0.26, bodyH * 0.5, 'x');
}

// ---------------------------------------------------------------------------
// Archetype routing & public API
// ---------------------------------------------------------------------------

type Builder = (ctx: Ctx) => void;

export function archetypeFor(a: Asset): string {
  const n = a.name.toLowerCase();
  if (/rack|server|lab|data|switch/.test(n)) return 'rack';
  if (/freez|chill|ice|cold|cool|ac\b/.test(n)) return 'chiller';
  if (/mould|mold|blow|extrud|form|oven|furnace/.test(n)) return 'moulder';
  if (/press|punch|stamp|pack|label|line/.test(n)) return 'press';
  if (/dock|bay|sort|bench|qc|inspect|kitchen|library|maker/.test(n)) return 'bench';
  if (/pump|motor|compressor|fan|plant|boiler/.test(n)) return 'motor';
  return a.kind === 'red' ? 'moulder' : a.kind === 'cool' ? (a.id % 2 === 0 ? 'motor' : 'bench') : 'cabinet';
}

const BUILDERS: Record<string, Builder> = {
  moulder: buildMoulder,
  chiller: buildChiller,
  press: buildPress,
  motor: buildMotor,
  bench: buildBench,
  rack: buildRack,
  cabinet: buildCabinet,
};

export function machineHeight(a: Asset | undefined): number {
  if (!a) return 0.9;
  if (!a.active) return 0.76;
  return clamp(1.0 + a.load / 92 + (a.temp - 25) / 135, 0.88, 2.15);
}

export function buildMachine(
  root: THREE.Group,
  a: Asset,
  cells: Array<{ x: number; y: number }>,
  shared: SharedMaterials,
  pool: GeoPool,
  contactTex: THREE.Texture,
): MachineRec {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sx = 0;
  let sz = 0;
  for (const c of cells) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minZ = Math.min(minZ, c.y);
    maxZ = Math.max(maxZ, c.y);
    sx += c.x + 0.5;
    sz += c.y + 0.5;
  }
  const cx = sx / cells.length;
  const cz = sz / cells.length;
  const wFoot = maxX - minX + 1;
  const dFoot = maxZ - minZ + 1;
  const w = clamp(wFoot * 0.76, 0.84, 2.48);
  const d = clamp(dFoot * 0.76, 0.84, 2.48);
  const h = machineHeight(a);
  const archetype = archetypeFor(a);

  const g = new THREE.Group();
  g.position.set(cx, 0, cz);

  const statusMat = new THREE.MeshStandardMaterial({
    color: '#17191C',
    emissive: new THREE.Color('#FF5A1F'),
    emissiveIntensity: a.active ? 0.9 : 0.06,
    roughness: 0.3,
    metalness: 0.2,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: '#C2C6CA',
    roughness: 0.34,
    metalness: 0.6,
  });
  const panel = new THREE.MeshStandardMaterial({
    color: '#1B2026',
    roughness: 0.22,
    metalness: 0.35,
    emissive: new THREE.Color(a.kind === 'red' ? '#FF5A1F' : a.kind === 'cool' ? '#FFB020' : '#FF8A1F'),
    emissiveIntensity: a.active ? 0.42 : 0.04,
  });
  const coil = new THREE.MeshStandardMaterial({
    color: '#232A32',
    roughness: 0.34,
    metalness: 0.58,
    emissive: new THREE.Color(a.temp >= 68 ? '#FF5A1F' : a.kind === 'red' ? '#FF5A1F' : '#FFB020'),
    emissiveIntensity: a.active ? (a.temp >= 68 ? 0.68 : 0.45) : 0.04,
  });
  const dial = new THREE.MeshStandardMaterial({
    color: '#E9E5DA',
    roughness: 0.42,
    metalness: 0.05,
    emissive: new THREE.Color('#FFB020'),
    emissiveIntensity: a.active ? 0.1 : 0,
  });
  // Cold-state LED material (#6E93B8 only; chiller uses it, never retinted by twin).
  const cold = new THREE.MeshStandardMaterial({
    color: '#12171C',
    roughness: 0.3,
    metalness: 0.1,
    emissive: new THREE.Color('#6E93B8'),
    emissiveIntensity: 0.95,
  });
  // Warm inspection lamp strip (gantry).
  const lamp = new THREE.MeshStandardMaterial({
    color: '#FFF1D6',
    roughness: 0.4,
    metalness: 0,
    emissive: new THREE.Color('#FFE7C4'),
    emissiveIntensity: a.active ? 1.0 : 0.15,
  });
  // Locked-palette hardware finishes.
  const enamel = new THREE.MeshStandardMaterial({ color: '#CDD0CE', roughness: 0.46, metalness: 0.22 });
  const graphite = new THREE.MeshStandardMaterial({ color: '#343C46', roughness: 0.54, metalness: 0.52 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#16181B', roughness: 0.86, metalness: 0.08 });
  const stone = new THREE.MeshStandardMaterial({ color: '#4A525C', roughness: 0.40, metalness: 0.2 });

  const mats: Mats = {
    status: statusMat,
    accent: accentMat,
    panel,
    coil,
    dial,
    cold,
    lamp,
    enamel,
    graphite,
    rubber,
    stone,
    base: shared.machineBase,
    titanium: shared.machineTitanium,
    titaniumMid: shared.machineTitaniumMid,
    steel: shared.machineSteel,
    copper: shared.machineCopper,
    safety: shared.machineSafety,
    guard: shared.safetyYellow,
    body: shared.machineBody,
    glass: shared.machineGlass,
    belt: shared.beltRubber,
    bottle: shared.bottlePET,
    crate: shared.crateSlate,
    pad: shared.bayPad,
    hazard: shared.hazardPad,
    cable: shared.cableTray,
    pipe: shared.pipeSteel,
    placard: shared.placard,
    guardMesh: shared.guardMesh,
  };

  const active = a.active === 1;
  const speedFactor = active ? clamp(0.35 + (a.load / 100) * 1.45, 0.25, 2.0) : 0;
  const heatFactor = active ? clamp((a.temp - 25) / 75, 0, 1.35) : 0;

  const rec: MachineRec = {
    id: a.id,
    archetype,
    group: g,
    cx,
    cz,
    w,
    d,
    h,
    active,
    speedFactor,
    heatFactor,
    statusMat,
    accentMat,
    panelMat: panel,
    coilMats: [coil],
    leds: [],
    spins: [],
    pistons: [],
    arms: [],
    conveyors: [],
    explodeParts: [],
    rank: a.rank,
  };

  const ctx: Ctx = { g, rec, m: mats, pool, w, d, h, bY: SKID_TOP, contactTex };
  buildSkid(ctx);
  (BUILDERS[archetype] ?? buildCabinet)(ctx);
  addDetailKit(ctx);

  rec.group.userData.assetId = a.id;
  root.add(g);
  return rec;
}
