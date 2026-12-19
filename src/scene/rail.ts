import * as THREE from 'three';
import { MAP, type RailPoint } from '../types';
import { astar, clearanceField } from '../rail';
import type { GeoPool, SharedMaterials } from './materials';
import type { MachineRec } from './machines';
import { createVolumetricConeMaterial, type VolumetricConeUniforms } from './shaders';

export interface RailVisuals {
  group: THREE.Group;
  flowPips: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }>;
  carts: Array<{ g: THREE.Group; off: number }>;
}

export interface ProductionLineVisuals {
  group: THREE.Group;
  items: Array<{ mesh: THREE.Object3D; offset: number; speed: number }>;
  curve: THREE.CurvePath<THREE.Vector3> | null;
}

export interface BeaconVisuals {
  group: THREE.Group;
  octaMat: THREE.MeshStandardMaterial;
  ringAMat: THREE.MeshStandardMaterial;
  ringBMat: THREE.MeshStandardMaterial;
  coneUniforms: VolumetricConeUniforms;
  coneMesh: THREE.Mesh;
}

interface InstXform {
  x: number;
  y: number;
  z: number;
  ry?: number;
  rx?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  quat?: THREE.Quaternion;
}

/** Painted signal-orange enamel with only a faint self-lit lift (reads as paint, not neon). */
function makeSignalOrange(emissiveIntensity = 0.35): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: '#FF5A1F',
    emissive: new THREE.Color('#FF5A1F'),
    emissiveIntensity,
    roughness: 0.44,
    metalness: 0.22,
  });
}

/** Bone enamel material for cartons / light cargo. */
function makeBoneEnamel(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: '#D2D5D3',
    roughness: 0.58,
    metalness: 0.08,
  });
}

/** Dark anodized aluminum. */
function makeDarkAnodized(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: '#3C4550',
    roughness: 0.40,
    metalness: 0.78,
  });
}

/** Graphite chassis material. */
function makeGraphite(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: '#252B33',
    roughness: 0.52,
    metalness: 0.62,
  });
}

/** Batch static parts into a single InstancedMesh (Y-X-Z euler so yaw applies before local tilt). */
function buildInstanced(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  xs: InstXform[],
  castShadow = true,
  receiveShadow = true,
): THREE.InstancedMesh | null {
  if (!xs.length) return null;
  const inst = new THREE.InstancedMesh(geo, mat, xs.length);
  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  for (let i = 0; i < xs.length; i++) {
    const t = xs[i];
    dummy.position.set(t.x, t.y, t.z);
    if (t.quat) {
      dummy.quaternion.copy(t.quat);
    } else {
      dummy.rotation.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
    }
    dummy.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = castShadow;
  inst.receiveShadow = receiveShadow;
  inst.frustumCulled = false;
  parent.add(inst);
  return inst;
}

/**
 * Continuous inter-machine production line:
 * - Brushed-aluminum + graphite conveyor bridges at y=0.22m with dark rubber belts, slats,
 *   side guide rails, signal-orange edge strips, support legs with feet and drive motor housings.
 * - Overhead copper + steel process pipes at ~2.06m with drop risers, valve wheels, and stanchion clamps.
 * - Animated PET bottle packs / slate crates / bone cartons travelling continuously in two lanes.
 */
export function buildProductionLine(
  root: THREE.Group,
  gridMap: number[][],
  orderedRecs: MachineRec[],
  mats: SharedMaterials,
  pool: GeoPool,
  reduceMotion: boolean,
): ProductionLineVisuals {
  const group = new THREE.Group();
  root.add(group);
  const items: Array<{ mesh: THREE.Object3D; offset: number; speed: number }> = [];

  if (orderedRecs.length < 2) {
    return { group, items, curve: null };
  }

  // Sort stations in logical ID flow order (1 -> 2 -> 3 -> ...)
  const stations = [...orderedRecs].sort((a, b) => a.id - b.id);
  const dist = clearanceField(gridMap);

  const orangeMat = makeSignalOrange(0.35);
  const boneMat = makeBoneEnamel();

  const findExitCell = (cx: number, cz: number): number => {
    const gx = Math.max(1, Math.min(MAP - 2, Math.floor(cx)));
    const gz = Math.max(1, Math.min(MAP - 2, Math.floor(cz)));
    let best = -1;
    let bestD = Infinity;
    for (let y = 1; y < MAP - 1; y++) {
      for (let x = 1; x < MAP - 1; x++) {
        if (gridMap[y][x] !== 0) continue;
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cz);
        if (d < bestD) {
          bestD = d;
          best = y * MAP + x;
        }
      }
    }
    return best >= 0 ? best : gz * MAP + gx;
  };

  const CONV_Y = 0.22;
  const fullPathPts: THREE.Vector3[] = [];
  const pipePts: THREE.Vector3[] = [];

  // Static instanced hardware collected across every conveyor segment.
  const slatXs: InstXform[] = [];
  const rollerXs: InstXform[] = [];
  const legXs: InstXform[] = [];
  const footXs: InstXform[] = [];
  const braceXs: InstXform[] = [];

  /** Local bridge coords (lx along travel, ly above bridge origin, lz lateral) -> world. */
  const toWorld = (midX: number, midZ: number, yaw: number, lx: number, ly: number, lz: number): [number, number, number] => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return [midX + lx * c + lz * s, CONV_Y + ly, midZ - lx * s + lz * c];
  };

  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const startCell = findExitCell(a.cx, a.cz);
    const goalCell = findExitCell(b.cx, b.cz);
    const cells = astar(gridMap, dist, startCell, goalCell);

    const segPts: THREE.Vector3[] = [new THREE.Vector3(a.cx, CONV_Y, a.cz)];
    if (cells.length >= 2) {
      // Decimate intermediate points so conveyor bridges stay sleek and architectural
      for (let k = 0; k < cells.length; k++) {
        if (k === 0 || k === cells.length - 1 || k % 2 === 0) {
          const cx = (cells[k] % MAP) + 0.5;
          const cz = Math.floor(cells[k] / MAP) + 0.5;
          segPts.push(new THREE.Vector3(cx, CONV_Y, cz));
        }
      }
    }
    segPts.push(new THREE.Vector3(b.cx, CONV_Y, b.cz));

    for (let s = 0; s < segPts.length - 1; s++) {
      const p0 = segPts[s];
      const p1 = segPts[s + 1];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;

      const midX = (p0.x + p1.x) * 0.5;
      const midZ = (p0.z + p1.z) * 0.5;
      const yaw = -Math.atan2(dz, dx);

      const bridge = new THREE.Group();
      bridge.position.set(midX, CONV_Y, midZ);
      bridge.rotation.y = yaw;

      // Graphite bed frame
      const bed = new THREE.Mesh(pool.box(len, 0.05, 0.44), mats.machineTitaniumMid);
      bed.castShadow = true;
      bed.receiveShadow = true;
      bridge.add(bed);

      // Brushed-aluminum side beams
      for (const sz of [-0.22, 0.22]) {
        const beam = new THREE.Mesh(pool.box(len, 0.075, 0.03), mats.machineSteel);
        beam.position.set(0, 0.012, sz);
        beam.castShadow = true;
        beam.receiveShadow = true;
        bridge.add(beam);
      }

      // Dark rubber belt
      const belt = new THREE.Mesh(pool.box(len, 0.02, 0.38), mats.beltRubber);
      belt.position.y = 0.036;
      belt.receiveShadow = true;
      bridge.add(belt);

      // Side guide rails
      for (const sz of [-0.197, 0.197]) {
        const guide = new THREE.Mesh(pool.box(len, 0.026, 0.012), mats.machineSteel);
        guide.position.set(0, 0.066, sz);
        bridge.add(guide);
      }

      // Signal-orange edge strips on both outer beam faces
      for (const sz of [-0.2365, 0.2365]) {
        const strip = new THREE.Mesh(pool.box(len, 0.016, 0.006), orangeMat);
        strip.position.set(0, 0.03, sz);
        bridge.add(strip);
      }

      // Drive motor housing + barrel + orange status tile (one per segment on long runs)
      if (len >= 0.8) {
        const mx = -len * 0.5 + 0.32;
        const housing = new THREE.Mesh(pool.rbox(0.2, 0.13, 0.1, 0.016, 1), mats.machineTitanium);
        housing.position.set(mx, -0.005, 0.29);
        housing.castShadow = true;
        bridge.add(housing);

        const barrel = new THREE.Mesh(pool.cyl(0.048, 0.048, 0.13, 12), mats.machineSteel);
        barrel.rotation.z = Math.PI / 2;
        barrel.position.set(mx - 0.14, -0.005, 0.29);
        barrel.castShadow = true;
        bridge.add(barrel);

        const tile = new THREE.Mesh(pool.box(0.05, 0.018, 0.006), orangeMat);
        tile.position.set(mx + 0.02, 0.03, 0.342);
        bridge.add(tile);
      }

      // Support legs with feet + cross brace (instanced globally)
      const legCount = Math.max(1, Math.round(len / 1.7));
      for (let l = 0; l < legCount; l++) {
        const lx = -len * 0.5 + (len * (l + 0.5)) / legCount;
        for (const lz of [-0.18, 0.18]) {
          const [wx, wy, wz] = toWorld(midX, midZ, yaw, lx, -0.12, lz);
          legXs.push({ x: wx, y: wy, z: wz, ry: yaw });
          const [fx, fy, fz] = toWorld(midX, midZ, yaw, lx, -0.212, lz);
          footXs.push({ x: fx, y: fy, z: fz, ry: yaw });
        }
        const [bx, by, bz] = toWorld(midX, midZ, yaw, lx, -0.165, 0);
        braceXs.push({ x: bx, y: by, z: bz, ry: yaw });
      }

      // Roller slats across the belt (instanced globally)
      const slatStep = 0.17;
      const slatCount = Math.floor((len - 0.14) / slatStep);
      for (let k = 0; k < slatCount; k++) {
        const lx = -len * 0.5 + 0.1 + k * slatStep;
        const [sx, sy, sz] = toWorld(midX, midZ, yaw, lx, 0.054, 0);
        slatXs.push({ x: sx, y: sy, z: sz, ry: yaw });
      }

      // Transfer rollers at both ends
      for (const lx of [-len * 0.5, len * 0.5]) {
        const [rx, ry, rz] = toWorld(midX, midZ, yaw, lx, 0.036, 0);
        rollerXs.push({ x: rx, y: ry, z: rz, ry: yaw, rx: Math.PI / 2 });
      }

      group.add(bridge);
    }

    if (fullPathPts.length) segPts.shift();
    fullPathPts.push(...segPts);
  }

  // Build smooth CurvePath for animated product travelling between stations
  if (fullPathPts.length < 2) {
    buildInstanced(group, pool.box(0.02, 0.012, 0.37), mats.machineTitaniumMid, slatXs, false, true);
    return { group, items, curve: null };
  }

  // Batch static conveyor hardware
  buildInstanced(group, pool.box(0.02, 0.012, 0.37), mats.machineTitaniumMid, slatXs, false, true);
  buildInstanced(group, pool.cyl(0.03, 0.03, 0.44, 10), mats.machineSteel, rollerXs, false, true);
  buildInstanced(group, pool.box(0.045, 0.2, 0.045), mats.machineTitaniumMid, legXs, true, true);
  buildInstanced(group, pool.box(0.1, 0.016, 0.1), mats.machineBase, footXs, false, true);
  buildInstanced(group, pool.box(0.04, 0.035, 0.36), mats.machineTitaniumMid, braceXs, false, true);

  // ---- Overhead copper + steel process pipes (~2.06m) following the line ----
  for (const p of fullPathPts) {
    const last = pipePts[pipePts.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.12) {
      pipePts.push(new THREE.Vector3(p.x, 2.06, p.z));
    }
  }

  if (pipePts.length >= 2) {
    const steelCurve = new THREE.CatmullRomCurve3(pipePts, false, 'centripetal');
    const pipeLen = steelCurve.getLength();
    const tubeSeg = Math.min(200, Math.max(24, Math.round(pipeLen * 6)));

    const steelPipe = new THREE.Mesh(new THREE.TubeGeometry(steelCurve, tubeSeg, 0.036, 10, false), mats.pipeSteel);
    steelPipe.castShadow = true;
    steelPipe.receiveShadow = true;
    group.add(steelPipe);

    const copperPts = pipePts.map((p) => new THREE.Vector3(p.x, p.y + 0.105, p.z));
    const copperCurve = new THREE.CatmullRomCurve3(copperPts, false, 'centripetal');
    const copperPipe = new THREE.Mesh(new THREE.TubeGeometry(copperCurve, tubeSeg, 0.024, 8, false), mats.machineCopper);
    copperPipe.castShadow = true;
    group.add(copperPipe);

    // End collars: the open tube ends terminate in a flanged fitting instead of a raw cut.
    const addEndCollar = (curve: THREE.CatmullRomCurve3, radius: number, mat: THREE.Material): void => {
      const zAxis = new THREE.Vector3(0, 0, 1);
      for (const u of [0.004, 0.996]) {
        const p = curve.getPointAt(u);
        const tan = curve.getTangentAt(u).normalize();
        const collar = new THREE.Mesh(pool.torus(radius + 0.016, 0.013, 6, 14), mat);
        collar.position.copy(p);
        collar.quaternion.setFromUnitVectors(zAxis, tan);
        collar.castShadow = true;
        group.add(collar);
        const cap = new THREE.Mesh(pool.cyl(radius + 0.012, radius + 0.012, 0.03, 12), mat);
        cap.position.copy(p).addScaledVector(tan, u < 0.5 ? -0.012 : 0.012);
        cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
        cap.castShadow = true;
        group.add(cap);
      }
    };
    addEndCollar(steelCurve, 0.036, mats.machineSteel);
    addEndCollar(copperCurve, 0.024, mats.machineCopper);

    // Pipe stanchions with base plates + clamp rings
    const postXs: InstXform[] = [];
    const baseXs: InstXform[] = [];
    const clampXs: InstXform[] = [];
    const postCount = Math.min(12, Math.max(2, Math.round(pipeLen / 2.4)));
    const zAxis = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < postCount; i++) {
      const u = (i + 0.5) / postCount;
      const p = steelCurve.getPointAt(u);
      const tan = steelCurve.getTangentAt(u).normalize();
      postXs.push({ x: p.x, y: 1.02, z: p.z });
      baseXs.push({ x: p.x, y: 0.01, z: p.z });
      clampXs.push({ x: p.x, y: p.y, z: p.z, quat: new THREE.Quaternion().setFromUnitVectors(zAxis, tan) });
    }
    buildInstanced(group, pool.cyl(0.026, 0.026, 2.0, 8), mats.machineTitaniumMid, postXs, true, true);
    buildInstanced(group, pool.box(0.13, 0.02, 0.13), mats.machineBase, baseXs, false, true);
    buildInstanced(group, pool.torus(0.052, 0.014, 6, 14), mats.machineSteel, clampXs, false, true);
  }

  // Vertical drop risers from the overhead runs down into each machine
  for (const st of stations) {
    const topY = 2.06;
    const bottomY = Math.max(0.35, Math.min(topY - 0.35, st.h * 0.8));
    const riserH = Math.max(0.3, topY - bottomY);

    const riser = new THREE.Mesh(pool.cyl(0.036, 0.036, riserH, 10), mats.pipeSteel);
    riser.position.set(st.cx, bottomY + riserH * 0.5, st.cz);
    riser.castShadow = true;
    group.add(riser);

    const joint = new THREE.Mesh(pool.sphere(0.052, 8, 6), mats.pipeSteel);
    joint.position.set(st.cx, topY, st.cz);
    group.add(joint);

    // Copper companion drop + orange valve wheel
    const copperTop = topY + 0.105;
    const copperBottom = bottomY + 0.1;
    const copperH = Math.max(0.3, copperTop - copperBottom);
    const cRiser = new THREE.Mesh(pool.cyl(0.022, 0.022, copperH, 8), mats.machineCopper);
    cRiser.position.set(st.cx + 0.11, copperBottom + copperH * 0.5, st.cz);
    group.add(cRiser);

    const wheel = new THREE.Mesh(pool.torus(0.05, 0.011, 6, 14), orangeMat);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(st.cx + 0.11, Math.min(copperTop - 0.12, copperBottom + 0.24), st.cz);
    group.add(wheel);

    // Copper elbow: stub from the riser top into the overhead copper run (so the drop is plumbed in).
    const stub = new THREE.Mesh(pool.cyl(0.022, 0.022, 0.11, 8), mats.machineCopper);
    stub.rotation.z = Math.PI / 2;
    stub.position.set(st.cx + 0.055, copperTop, st.cz);
    stub.castShadow = true;
    group.add(stub);
    const elbow = new THREE.Mesh(pool.sphere(0.038, 8, 6), mats.machineCopper);
    elbow.position.set(st.cx, copperTop, st.cz);
    group.add(elbow);
  }

  // ---- Product flow curve + animated items (2 lanes) ----
  const curve = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < fullPathPts.length - 1; i++) {
    if (fullPathPts[i].distanceTo(fullPathPts[i + 1]) > 0.05) {
      curve.add(new THREE.LineCurve3(fullPathPts[i], fullPathPts[i + 1]));
    }
  }

  if (curve.curves.length > 0) {
    const count = Math.min(20, Math.max(10, stations.length * 5));
    const bottleGeo = pool.cyl(0.02, 0.025, 0.1, 8);
    const tmpPt = new THREE.Vector3();
    const tmpTan = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      const item = new THREE.Group();
      const lane = (i % 2 === 0 ? 1 : -1) * 0.09;
      const kind = i % 3;

      if (kind === 0) {
        // PET bottle pack on low slate tray (bone-clear PET, never blue)
        const tray = new THREE.Mesh(pool.rbox(0.15, 0.026, 0.15, 0.006, 1), mats.crateSlate);
        tray.position.set(0, 0.075, lane);
        tray.castShadow = true;
        item.add(tray);
        for (const [bx, bz] of [
          [-0.034, -0.034],
          [0.034, -0.034],
          [-0.034, 0.034],
          [0.034, 0.034],
        ]) {
          const b = new THREE.Mesh(bottleGeo, mats.bottlePET);
          b.position.set(bx, 0.138, lane + bz);
          item.add(b);
        }
      } else if (kind === 1) {
        // Slate industrial tote crate with guard-amber strap
        const crate = new THREE.Mesh(pool.rbox(0.15, 0.11, 0.13, 0.012, 1), mats.crateSlate);
        crate.position.set(0, 0.118, lane);
        crate.castShadow = true;
        item.add(crate);
        const strap = new THREE.Mesh(pool.box(0.154, 0.02, 0.134), mats.machineSafety);
        strap.position.set(0, 0.16, lane);
        item.add(strap);
      } else {
        // Bone-enamel carton with copper tape seam
        const carton = new THREE.Mesh(pool.rbox(0.16, 0.1, 0.12, 0.008, 1), boneMat);
        carton.position.set(0, 0.112, lane);
        carton.castShadow = true;
        item.add(carton);
        const tape = new THREE.Mesh(pool.box(0.164, 0.008, 0.032), mats.machineCopper);
        tape.position.set(0, 0.165, lane);
        item.add(tape);
      }

      // Seed a valid pose so reduced-motion / first frame reads correctly
      const u0 = i / count;
      curve.getPoint(u0, tmpPt);
      curve.getTangent(u0, tmpTan);
      item.position.copy(tmpPt);
      item.rotation.y = -Math.atan2(tmpTan.z, tmpTan.x);
      group.add(item);
      items.push({ mesh: item, offset: u0, speed: reduceMotion ? 0 : 0.032 });
    }
  }

  return { group, items, curve };
}

/**
 * Animated AGV inspection rail track:
 * - Dark anodized guide channel with brushed steel side rails, sleepers and clamp brackets
 * - Signal-orange (#FF4D00) flow pips travelling along the spline
 * - Autonomous tugger shuttle pods with warm headlights, cargo and a small orange beacon
 */
export function buildRailVisuals(
  root: THREE.Group,
  rail: RailPoint[],
  pool: GeoPool,
  mats: SharedMaterials,
  reduceMotion: boolean,
  visible: boolean,
): RailVisuals {
  const group = new THREE.Group();
  root.add(group);
  const flowPips: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial }> = [];
  const carts: Array<{ g: THREE.Group; off: number }> = [];

  if (rail.length >= 2) {
    const pts = rail.map((r) => new THREE.Vector3(r.x, 0, r.y));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const len = curve.getLength();

    const railMat = makeDarkAnodized();
    const bodyMat = makeGraphite();
    const orangeMat = makeSignalOrange(0.4);

    // Dark anodized central guide channel (flattened tube: top ≈ 0.026 so pips sit proud at y=0.032)
    const tubeSeg = Math.min(240, Math.max(80, Math.round(len * 6)));
    const channel = new THREE.Mesh(new THREE.TubeGeometry(curve, tubeSeg, 0.038, 8, false), railMat);
    channel.position.y = 0.012;
    channel.scale.y = 0.38;
    channel.castShadow = true;
    channel.receiveShadow = true;
    group.add(channel);

    // Brushed steel side rails offset laterally from the channel
    const offsetRailPts = (offset: number, y: number): THREE.Vector3[] => {
      const out: THREE.Vector3[] = [];
      const n = 96;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const p = curve.getPointAt(u);
        const t = curve.getTangentAt(u);
        out.push(new THREE.Vector3(p.x - t.z * offset, y, p.z + t.x * offset));
      }
      return out;
    };
    const sideSeg = Math.min(180, Math.max(60, Math.round(len * 5)));
    for (const side of [-0.056, 0.056]) {
      const sideCurve = new THREE.CatmullRomCurve3(offsetRailPts(side, 0.02), false, 'centripetal');
      const sideRail = new THREE.Mesh(new THREE.TubeGeometry(sideCurve, sideSeg, 0.0065, 6, false), mats.machineSteel);
      sideRail.receiveShadow = true;
      group.add(sideRail);
    }

    // Rail sleepers + steel clamp brackets (instanced)
    const sleeperXs: InstXform[] = [];
    const clampXs: InstXform[] = [];
    const nSleep = Math.max(2, Math.min(140, Math.floor(len / 0.52)));
    for (let i = 0; i < nSleep; i++) {
      const u = (i + 0.5) / nSleep;
      const p = curve.getPointAt(u);
      const t = curve.getTangentAt(u);
      const yaw = -Math.atan2(t.z, t.x);
      sleeperXs.push({ x: p.x, y: 0.006, z: p.z, ry: yaw });
      clampXs.push({ x: p.x - t.z * 0.056, y: 0.021, z: p.z + t.x * 0.056, ry: yaw });
      clampXs.push({ x: p.x + t.z * 0.056, y: 0.021, z: p.z - t.x * 0.056, ry: yaw });
    }
    buildInstanced(group, pool.box(0.05, 0.014, 0.2), bodyMat, sleeperXs, false, true);
    buildInstanced(group, pool.box(0.06, 0.014, 0.02), mats.machineSteel, clampXs, false, true);

    // Charging dock post beside the rail head (orange LED cap)
    const t0 = curve.getTangentAt(0).normalize();
    const dock = new THREE.Group();
    dock.position.set(pts[0].x - t0.z * 0.3, 0, pts[0].z + t0.x * 0.3);
    dock.rotation.y = -Math.atan2(t0.z, t0.x);
    const dockCol = new THREE.Mesh(pool.rbox(0.1, 0.3, 0.12, 0.012, 1), mats.machineTitaniumMid);
    dockCol.position.y = 0.15;
    dockCol.castShadow = true;
    dock.add(dockCol);
    const dockCap = new THREE.Mesh(pool.box(0.106, 0.022, 0.126), orangeMat);
    dockCap.position.y = 0.275;
    dock.add(dockCap);
    const dockBase = new THREE.Mesh(pool.box(0.16, 0.02, 0.18), mats.machineBase);
    dockBase.position.y = 0.01;
    dock.add(dockBase);
    group.add(dock);
  }

  if (!reduceMotion && rail.length) {
    // Flowing orange pips (twin.ts drives position/rotation/emissiveIntensity per frame)
    const pipGeo = pool.rbox(0.13, 0.02, 0.045, 0.008, 1);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: '#FF5A1F',
        emissive: new THREE.Color('#FF5A1F'),
        emissiveIntensity: 0.85,
        roughness: 0.4,
        metalness: 0.2,
      });
      const mesh = new THREE.Mesh(pipGeo, mat);
      mesh.position.y = 0.032;
      group.add(mesh);
      flowPips.push({ mesh, mat });
    }

    // Autonomous tugger shuttle pods (twin.ts drives group position/rotation)
    const boneMat = makeBoneEnamel();
    const warmGlow = new THREE.MeshStandardMaterial({
      color: '#FFF3DC',
      emissive: new THREE.Color('#FFF3DC'),
      emissiveIntensity: 1.3,
      roughness: 0.4,
      metalness: 0.1,
    });
    const orangeGlow = new THREE.MeshStandardMaterial({
      color: '#FF5A1F',
      emissive: new THREE.Color('#FF5A1F'),
      emissiveIntensity: 1.0,
      roughness: 0.4,
      metalness: 0.15,
    });
    const wheelGeo = pool.cyl(0.044, 0.044, 0.03, 12);
    const toteY = 0.095;

    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();

      const chassis = new THREE.Mesh(pool.rbox(0.38, 0.05, 0.24, 0.014, 1), mats.machineBase);
      chassis.position.y = 0.07;
      chassis.castShadow = true;
      g.add(chassis);

      const skirt = new THREE.Mesh(pool.rbox(0.4, 0.022, 0.26, 0.008, 1), mats.machineSteel);
      skirt.position.y = 0.042;
      g.add(skirt);

      for (const [wx, wz] of [
        [-0.12, -0.125],
        [0.12, -0.125],
        [-0.12, 0.125],
        [0.12, 0.125],
      ]) {
        const w = new THREE.Mesh(wheelGeo, mats.beltRubber);
        w.rotation.x = Math.PI / 2;
        w.position.set(wx, 0.044, wz);
        g.add(w);
      }

      if (i === 2) {
        // PET bottle rack
        const tray = new THREE.Mesh(pool.rbox(0.24, 0.03, 0.18, 0.008, 1), mats.crateSlate);
        tray.position.set(-0.02, toteY + 0.015, 0);
        tray.castShadow = true;
        g.add(tray);
        for (const [bx, bz] of [
          [-0.075, -0.04],
          [0.035, -0.04],
          [-0.075, 0.04],
          [0.035, 0.04],
        ]) {
          const b = new THREE.Mesh(pool.cyl(0.026, 0.028, 0.105, 8), mats.bottlePET);
          b.position.set(-0.02 + bx, toteY + 0.0825, bz);
          g.add(b);
        }
      } else {
        const cargoMat = i === 0 ? mats.crateSlate : boneMat;
        const tote = new THREE.Mesh(pool.rbox(0.26, 0.15, 0.19, 0.018, 1), cargoMat);
        tote.position.set(-0.02, toteY + 0.075, 0);
        tote.castShadow = true;
        g.add(tote);
        const strap = new THREE.Mesh(pool.box(0.264, 0.022, 0.194), mats.machineSafety);
        strap.position.set(-0.02, toteY + 0.1, 0);
        g.add(strap);
      }

      // Warm headlight bar (+X = travel direction) + subtle rear orange marker
      const lamp = new THREE.Mesh(pool.box(0.014, 0.022, 0.15), warmGlow);
      lamp.position.set(0.202, 0.058, 0);
      g.add(lamp);
      const tail = new THREE.Mesh(pool.box(0.012, 0.016, 0.12), orangeGlow);
      tail.position.set(-0.202, 0.058, 0);
      g.add(tail);

      // Small orange beacon on a mast
      const mast = new THREE.Mesh(pool.cyl(0.008, 0.008, 0.18, 6), mats.machineSteel);
      mast.position.set(-0.15, 0.185, 0.085);
      g.add(mast);
      const beacon = new THREE.Mesh(pool.sphere(0.03, 8, 6), orangeGlow);
      beacon.position.set(-0.15, 0.285, 0.085);
      g.add(beacon);

      group.add(g);
      carts.push({ g, off: i * 33.3 });
    }
  }

  group.visible = visible;
  return { group, flowPips, carts };
}

/**
 * Overhead reticle + warm volumetric GLSL spotlight beam cone above the worst-offender / focused machine.
 */
export function buildBeacon(root: THREE.Group): BeaconVisuals {
  const group = new THREE.Group();
  const octaMat = new THREE.MeshStandardMaterial({
    color: '#FF5A1F',
    emissive: new THREE.Color('#FF5A1F'),
    emissiveIntensity: 1.05,
    roughness: 0.34,
    metalness: 0.35,
  });
  const ringAMat = new THREE.MeshStandardMaterial({
    color: '#FF5A1F',
    emissive: new THREE.Color('#FF5A1F'),
    emissiveIntensity: 0.7,
    roughness: 0.4,
    metalness: 0.3,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const ringBMat = new THREE.MeshStandardMaterial({
    color: '#FFB03A',
    emissive: new THREE.Color('#FFB03A'),
    emissiveIntensity: 0.5,
    roughness: 0.4,
    metalness: 0.3,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });

  // Children order expected by twin.ts: [0]=octa, [1]=ringA (pulsed), [2]=ringB, [3]=coneMesh
  const octa = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), octaMat);
  octa.position.y = 0.2;
  const ringA = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.012, 8, 36), ringAMat);
  ringA.rotation.x = Math.PI / 2;
  const ringB = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.008, 8, 36), ringBMat);
  ringB.rotation.x = Math.PI / 2;

  const cone = createVolumetricConeMaterial('#FFE9CC', 0.06);
  const coneGeo = new THREE.CylinderGeometry(0.2, 1.45, 5.2, 28, 1, true);
  const coneMesh = new THREE.Mesh(coneGeo, cone.material);
  coneMesh.position.y = 0.5;
  coneMesh.userData.noPick = true;

  group.add(octa, ringA, ringB, coneMesh);
  root.add(group);
  return { group, octaMat, ringAMat, ringBMat, coneUniforms: cone.uniforms, coneMesh };
}
