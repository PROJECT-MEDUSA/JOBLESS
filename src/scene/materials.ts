import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { MAP } from '../types';

/**
 * Neutral studio IBL environment map via PMREMGenerator + RoomEnvironment.
 * Intensity is applied by the scene (scene.environmentIntensity = 0.50 per §2.3).
 */
export function createStudioEnvironment(renderer: THREE.WebGLRenderer): {
  target: THREE.WebGLRenderTarget;
  texture: THREE.Texture;
} {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  // Factory-interior IBL: dark steel shell, three HDR ceiling strip lights, a cool
  // side window and a warm concrete floor bounce. Metals pick up long strip highlights
  // instead of the generic studio-room blobs, so the hall reads as a real building.
  const room = new THREE.Scene();
  const shell = new THREE.Mesh(
    new THREE.BoxGeometry(22, 13, 22),
    new THREE.MeshBasicMaterial({ color: '#2A323B', side: THREE.BackSide }),
  );
  room.add(shell);
  const stripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(10, 9.2, 8.2) });
  for (const z of [-3.4, 0, 3.4]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(15, 0.22, 0.85), stripMat);
    strip.position.set(0, 6.2, z);
    room.add(strip);
  }
  const windowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 2.1, 3.0) });
  for (const side of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.2), windowMat);
    win.position.set(side * 10.85, 2.4, 0);
    win.rotation.y = -side * Math.PI / 2;
    room.add(win);
  }
  const bounce = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 22),
    new THREE.MeshBasicMaterial({ color: '#5E5142' }),
  );
  bounce.rotation.x = -Math.PI / 2;
  bounce.position.y = -6.4;
  room.add(bounce);
  const target = pmrem.fromScene(room, 0.04);
  shell.geometry.dispose();
  (shell.material as THREE.Material).dispose();
  stripMat.dispose();
  windowMat.dispose();
  bounce.geometry.dispose();
  (bounce.material as THREE.Material).dispose();
  pmrem.dispose();
  return { target, texture: target.texture };
}

/** Cool slate studio-hall gradient for Diorama mode (lit space, never a black void). */
export function makeDioramaSkyTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 512;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, '#0C1218');
  g.addColorStop(0.3, '#121A23');
  g.addColorStop(0.47, '#1D2833');
  g.addColorStop(0.56, '#26333F');
  g.addColorStop(0.72, '#1A232D');
  g.addColorStop(1.0, '#0B1016');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 512);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Lit industrial hall interior for Walk mode: dark graphite ceiling with warm
 * high-bay bounce — never a pitch-black void.
 */
export function makeWalkSkyTexture(): THREE.CanvasTexture {
  const W = 128;
  const H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0.0, '#161C24');
  g.addColorStop(0.2, '#1E2731');
  g.addColorStop(0.38, '#2B3641');
  g.addColorStop(0.52, '#33404C');
  g.addColorStop(0.72, '#222B34');
  g.addColorStop(0.9, '#161C23');
  g.addColorStop(1.0, '#10151B');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Cool-white high-bay light pools on the ceiling band (practical lamp bounce).
  const pools: Array<[number, number, number]> = [
    [0.22, 0.2, 46],
    [0.72, 0.24, 42],
    [0.46, 0.32, 56],
    [0.94, 0.28, 38],
    [0.08, 0.34, 36],
  ];
  for (const [fx, fy, r] of pools) {
    const x = fx * W;
    const y = fy * H;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(236, 244, 255, 0.34)');
    rg.addColorStop(0.5, 'rgba(214, 228, 246, 0.11)');
    rg.addColorStop(1, 'rgba(214, 228, 246, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Daylight clerestory sliver near the horizon.
  const strip = ctx.createLinearGradient(0, H * 0.38, 0, H * 0.52);
  strip.addColorStop(0, 'rgba(214, 230, 246, 0)');
  strip.addColorStop(0.5, 'rgba(214, 230, 246, 0.16)');
  strip.addColorStop(1, 'rgba(214, 230, 246, 0)');
  ctx.fillStyle = strip;
  ctx.fillRect(0, H * 0.38, W, H * 0.14);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Power-floated cool-grey concrete slab: base ~#3C4249 with aggregate speckle,
 * 1m expansion joints, bay pads, safety-yellow pedestrian lane lines, signal-orange
 * perimeter rule, bone centre dashes, hazard corner blocks and drains.
 */
export function makeFloorTexture(): THREE.CanvasTexture {
  const size = 1024;
  const u = size / MAP;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;

  // Base power-floated concrete with a soft studio falloff.
  const baseGrad = ctx.createRadialGradient(size * 0.5, size * 0.48, size * 0.06, size * 0.5, size * 0.5, size * 0.86);
  baseGrad.addColorStop(0, '#423E39');
  baseGrad.addColorStop(0.55, '#3B3834');
  baseGrad.addColorStop(1, '#322F2C');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Poured-concrete clouding (soft lighter/darker trowel patches).
  for (let i = 0; i < 54; i++) {
    const x = Math.abs((Math.sin(i * 19.31) * 23456.78) % 1) * size;
    const y = Math.abs((Math.cos(i * 47.17) * 65432.12) % 1) * size;
    const r = u * (1.5 + (i % 4) * 0.95);
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, i % 2 === 0 ? 'rgba(96, 90, 82, 0.26)' : 'rgba(36, 33, 30, 0.28)');
    rg.addColorStop(1, 'rgba(60, 56, 52, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Fine aggregate speckle (lighter grains on grey binder).
  for (let i = 0; i < 5600; i++) {
    const x = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1);
    const y = Math.abs((Math.sin(i * 78.233) * 12543.4543) % 1);
    const bright = i % 3 === 0;
    ctx.fillStyle = bright ? `rgba(128,122,112,${0.20 + (i % 3) * 0.10})` : `rgba(30,28,25,${0.20 + (i % 3) * 0.08})`;
    const sz = i % 7 === 0 ? 2 : 1;
    ctx.fillRect(x * size, y * size, sz, sz);
  }

  // Subtle forklift tyre tracks along the cross aisles (soft dark scuffs).
  ctx.save();
  ctx.strokeStyle = 'rgba(24, 27, 31, 0.16)';
  ctx.lineWidth = u * 0.16;
  ctx.setLineDash([u * 1.4, u * 0.5]);
  for (const off of [-0.36, 0.36]) {
    ctx.beginPath();
    ctx.moveTo(9 * u + off * u, u * 1.1);
    ctx.lineTo(9 * u + off * u, size - u * 1.1);
    ctx.moveTo(u * 1.1, 9 * u + off * u);
    ctx.lineTo(size - u * 1.1, 9 * u + off * u);
    ctx.stroke();
  }
  ctx.restore();

  // 1m expansion joints, slightly heavier every 3m.
  for (let i = 1; i < MAP; i++) {
    const major = i % 3 === 0;
    ctx.strokeStyle = major ? 'rgba(22, 25, 29, 0.80)' : 'rgba(26, 30, 35, 0.50)';
    ctx.lineWidth = major ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(i * u, 0);
    ctx.lineTo(i * u, size);
    ctx.moveTo(0, i * u);
    ctx.lineTo(size, i * u);
    ctx.stroke();
    if (major) {
      ctx.strokeStyle = 'rgba(110, 118, 128, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(i * u + 1.6, 0);
      ctx.lineTo(i * u + 1.6, size);
      ctx.moveTo(0, i * u + 1.6);
      ctx.lineTo(size, i * u + 1.6);
      ctx.stroke();
    }
  }

  // Bay pads: four restrained 2.2m corner pads, lifted value + hairline border.
  const pad = 2.2 * u;
  const padInset = 0.55 * u;
  const padOrigins: Array<[number, number]> = [
    [padInset, padInset],
    [size - padInset - pad, padInset],
    [padInset, size - padInset - pad],
    [size - padInset - pad, size - padInset - pad],
  ];
  for (const [px, py] of padOrigins) {
    ctx.fillStyle = 'rgba(74, 81, 90, 0.55)';
    ctx.fillRect(px, py, pad, pad);
    ctx.strokeStyle = 'rgba(196, 202, 210, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, pad - 1, pad - 1);
    // Small signal-orange corner ticks on each bay pad.
    const tk = 0.22 * u;
    ctx.strokeStyle = 'rgba(255, 90, 31, 0.80)';
    ctx.lineWidth = Math.max(1.5, 0.035 * u);
    ctx.beginPath();
    ctx.moveTo(px, py + tk);
    ctx.lineTo(px, py);
    ctx.lineTo(px + tk, py);
    ctx.moveTo(px + pad - tk, py);
    ctx.lineTo(px + pad, py);
    ctx.lineTo(px + pad, py + tk);
    ctx.moveTo(px + pad, py + pad - tk);
    ctx.lineTo(px + pad, py + pad);
    ctx.lineTo(px + pad - tk, py + pad);
    ctx.moveTo(px + tk, py + pad);
    ctx.lineTo(px, py + pad);
    ctx.lineTo(px, py + pad - tk);
    ctx.stroke();
  }

  // Safety-yellow pedestrian lane edges framing the cross aisles.
  const laneEdge = 0.74 * u;
  ctx.strokeStyle = 'rgba(232, 180, 20, 0.74)';
  ctx.lineWidth = Math.max(2, 0.05 * u);
  ctx.beginPath();
  ctx.moveTo(9 * u - laneEdge, u * 1.2);
  ctx.lineTo(9 * u - laneEdge, size - u * 1.2);
  ctx.moveTo(9 * u + laneEdge, u * 1.2);
  ctx.lineTo(9 * u + laneEdge, size - u * 1.2);
  ctx.moveTo(u * 1.2, 9 * u - laneEdge);
  ctx.lineTo(size - u * 1.2, 9 * u - laneEdge);
  ctx.moveTo(u * 1.2, 9 * u + laneEdge);
  ctx.lineTo(size - u * 1.2, 9 * u + laneEdge);
  ctx.stroke();

  // Signal-orange safety perimeter aisle rule (#FF5A1F).
  const inset = 0.95 * u;
  ctx.strokeStyle = 'rgba(255, 90, 31, 0.86)';
  ctx.lineWidth = Math.max(2.5, 0.055 * u);
  ctx.strokeRect(inset, inset, size - inset * 2, size - inset * 2);

  // Bone centerline dashes (#E8E4DA) along the cross aisles.
  ctx.save();
  ctx.strokeStyle = 'rgba(236, 233, 224, 0.78)';
  ctx.lineWidth = Math.max(1.5, 0.04 * u);
  ctx.setLineDash([u * 0.42, u * 0.34]);
  ctx.beginPath();
  ctx.moveTo(9 * u, u * 1.25);
  ctx.lineTo(9 * u, size - u * 1.25);
  ctx.moveTo(u * 1.25, 9 * u);
  ctx.lineTo(size - u * 1.25, 9 * u);
  ctx.stroke();
  ctx.restore();

  // Hazard-striped corner blocks (safety-yellow / charcoal diagonals).
  const hz = 0.34 * u;
  for (const [hx, hy, sx, sy] of [
    [inset, inset, 1, 1],
    [size - inset, inset, -1, 1],
    [inset, size - inset, 1, -1],
    [size - inset, size - inset, -1, -1],
  ] as const) {
    const bx = sx > 0 ? hx : hx - hz;
    const by = sy > 0 ? hy : hy - hz;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, hz, hz);
    ctx.clip();
    ctx.fillStyle = '#1C1F23';
    ctx.fillRect(bx, by, hz, hz);
    ctx.strokeStyle = 'rgba(232, 180, 20, 0.92)';
    ctx.lineWidth = hz * 0.26;
    for (let s = -hz * 2; s < hz * 2; s += hz * 0.56) {
      ctx.beginPath();
      ctx.moveTo(bx + s, by + hz);
      ctx.lineTo(bx + s + hz, by);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Drainage grates near the aisles: dark recessed slot with graphite slats.
  const grates: Array<[number, number]> = [
    [4.4, 8.55],
    [13.6, 8.55],
    [8.55, 4.4],
    [8.55, 13.6],
  ];
  const gw = 0.62 * u;
  const gh = 0.26 * u;
  for (const [gx, gy] of grates) {
    const x = gx * u - gw / 2;
    const y = gy * u - gh / 2;
    ctx.fillStyle = '#15181C';
    ctx.fillRect(x, y, gw, gh);
    ctx.fillStyle = 'rgba(104, 112, 122, 0.9)';
    const slats = 7;
    for (let s = 0; s < slats; s++) {
      const sx = x + (gw * (s + 0.5)) / slats - 0.5;
      ctx.fillRect(sx, y + 1, Math.max(1, (gw / slats) * 0.42), gh - 2);
    }
    ctx.strokeStyle = 'rgba(196, 202, 210, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, gw - 1, gh - 1);
  }

  // Small corner bay stamps (restrained, low-contrast mono).
  const stamps: Array<[number, number, string]> = [
    [0.72, 0.72, 'BAY 01'],
    [17.28, 0.72, 'BAY 02'],
    [0.72, 17.28, 'BAY 03'],
    [17.28, 17.28, 'BAY 04'],
  ];
  ctx.save();
  ctx.font = `600 ${Math.round(u * 0.15)}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'middle';
  for (const [sx, sy, label] of stamps) {
    const rightSide = sx > 9;
    const bottomSide = sy > 9;
    ctx.textAlign = rightSide ? 'right' : 'left';
    ctx.fillStyle = 'rgba(214, 218, 224, 0.52)';
    const tx = sx * u + (rightSide ? -0.06 * u : 0.06 * u);
    const ty = sy * u + (bottomSide ? -0.1 * u : 0.1 * u);
    ctx.fillText(label, tx, ty);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Honed concrete roughness variation (grayscale 0.42–0.55): satin slab sheen with
 * slightly rougher expansion joints. Multiply-friendly for roughnessMap.
 */
export function makeFloorRoughnessTexture(): THREE.CanvasTexture {
  const size = 512;
  const u = size / MAP;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  // 0.77 * 255 = 196 (#C4C4C4) mid base, bounded by 0.74 (#BDBDBD) .. 0.86 (#DBDBDB).
  ctx.fillStyle = '#C4C4C4';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2600; i++) {
    const x = Math.abs((Math.sin(i * 41.23) * 19432.12) % 1);
    const y = Math.abs((Math.sin(i * 93.71) * 41234.56) % 1);
    // 188..220 -> 0.74..0.86
    const v = 188 + (i % 33);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x * size, y * size, 4, 4);
  }
  // Larger satin patches for subtle sheen variation.
  for (let i = 0; i < 18; i++) {
    const x = Math.abs((Math.sin(i * 23.7) * 31234.5) % 1) * size;
    const y = Math.abs((Math.cos(i * 61.3) * 19321.4) % 1) * size;
    const r = u * (1.4 + (i % 3) * 0.8);
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    const v = i % 2 === 0 ? 228 : 184;
    rg.addColorStop(0, `rgba(${v},${v},${v},0.35)`);
    rg.addColorStop(1, `rgba(${v},${v},${v},0)`);
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Expansion joints slightly rougher (0.89).
  ctx.strokeStyle = '#E2E2E2';
  ctx.lineWidth = 2;
  for (let i = 1; i < MAP; i++) {
    ctx.beginPath();
    ctx.moveTo(i * u, 0);
    ctx.lineTo(i * u, size);
    ctx.moveTo(0, i * u);
    ctx.lineTo(size, i * u);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  return tex;
}

/**
 * Tileable fine-grain bump map (concrete / painted-steel micro texture). One
 * 512 px canvas shared by every material; `withBump` clones it per repeat rate.
 */
let _bumpBase: THREE.CanvasTexture | null = null;
export function concreteBumpTexture(): THREE.CanvasTexture {
  if (_bumpBase) return _bumpBase;
  const size = 512;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const hash = (x: number, y: number, k: number): number => {
    const v = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Fine grain + two coarser octaves so the surface is never a flat plane.
      const fine = hash(x, y, 0) - 0.5;
      const mid = hash(Math.floor(x / 4), Math.floor(y / 4), 1) - 0.5;
      const coarse = hash(Math.floor(x / 16), Math.floor(y / 16), 2) - 0.5;
      // Wrap-safe tile: force edges to blend with the opposite side.
      const v = 128 + fine * 44 + mid * 34 + coarse * 22;
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.max(0, Math.min(255, v));
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  _bumpBase = tex;
  return tex;
}

/** Attach a tiled micro-grain bump map to a standard material. */
export function withBump<T extends THREE.MeshStandardMaterial>(mat: T, repeat: number, scale: number): T {
  const t = concreteBumpTexture().clone();
  t.needsUpdate = true;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  mat.bumpMap = t;
  mat.bumpScale = scale;
  return mat;
}

/** Soft dark ambient-occlusion contact blob. */
export function makeContactShadowTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 5, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(4, 4, 5, 0.78)');
  g.addColorStop(0.42, 'rgba(4, 4, 5, 0.46)');
  g.addColorStop(0.74, 'rgba(4, 4, 5, 0.16)');
  g.addColorStop(1.0, 'rgba(4, 4, 5, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Safety-yellow / charcoal diagonal hazard striping for machine pads and curbs. */
export function makeHazardTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#22262B';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#E8B414';
  ctx.lineWidth = 12;
  for (let s = -128; s < 256; s += 48) {
    ctx.beginPath();
    ctx.moveTo(s, 128);
    ctx.lineTo(s + 128, 0);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Yellow/black caution placard used on machine housings. Small but reads as real equipment up close. */
export function makePlacardTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 64;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#E8B414';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#15181C';
  ctx.fillRect(0, 0, 128, 7);
  ctx.fillRect(0, 57, 128, 7);
  ctx.fillRect(0, 0, 7, 64);
  ctx.fillRect(121, 0, 7, 64);
  // hazard triangle
  ctx.beginPath();
  ctx.moveTo(30, 12);
  ctx.lineTo(50, 50);
  ctx.lineTo(10, 50);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#E8B414';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('!', 30, 45);
  // fake specification lines ("CAUTION / ...") — legible as label texture at any distance
  ctx.fillStyle = '#15181C';
  ctx.fillRect(60, 16, 56, 6);
  ctx.fillRect(60, 28, 44, 5);
  ctx.fillRect(60, 38, 52, 5);
  ctx.fillRect(60, 48, 34, 4);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Deterministic brushed-steel grain (1024x64, horizontal streaks). Used as both
 * roughnessMap and bumpMap; grayscale stays ~0.78–1.0 so material roughness is
 * only lightly modulated. No Math.random — same pixels every run.
 */
export function makeBrushedSteelTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 64;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const data = img.data;
  const hash = (x: number, y: number, k: number): number => {
    const v = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let y = 0; y < H; y++) {
    // Per-row streak tone (long horizontal brushing lines) + fine per-pixel grain.
    const rowTone = hash(0, y, 1) - 0.5;
    const rowFine = hash(0, y, 2) - 0.5;
    for (let x = 0; x < W; x++) {
      const streak = hash(Math.floor(x / 64), y, 3) - 0.5;
      const grain = hash(x, y, 4) - 0.5;
      const v = 232 + rowTone * 26 + rowFine * 12 + streak * 14 + grain * 12;
      const i = (y * W + x) * 4;
      const c = Math.max(0, Math.min(255, v));
      data[i] = data[i + 1] = data[i + 2] = c;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** Dark oil-stain decal (transparent background, radial blotches + slight sheen). Deterministic. */
export function makeOilStainTexture(): THREE.CanvasTexture {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  // Main irregular blotch cluster: overlapping dark radial pools.
  const blots: Array<[number, number, number, number]> = [
    [0.5, 0.52, 0.42, 0.78],
    [0.36, 0.44, 0.27, 0.66],
    [0.64, 0.58, 0.25, 0.62],
    [0.48, 0.68, 0.2, 0.55],
    [0.58, 0.38, 0.17, 0.5],
    [0.3, 0.62, 0.13, 0.42],
    [0.72, 0.45, 0.1, 0.34],
  ];
  for (let i = 0; i < blots.length; i++) {
    const [fx, fy, fr, fa] = blots[i];
    const x = fx * size;
    const y = fy * size;
    const r = fr * size;
    const g = ctx.createRadialGradient(x, y, r * 0.08, x, y, r);
    g.addColorStop(0.0, `rgba(8, 9, 11, ${fa})`);
    g.addColorStop(0.55, `rgba(12, 13, 15, ${fa * 0.72})`);
    g.addColorStop(0.82, `rgba(16, 17, 19, ${fa * 0.3})`);
    g.addColorStop(1.0, 'rgba(18, 19, 21, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(x, y, r * (0.92 + 0.12 * Math.sin(i * 2.3)), r * (0.72 + 0.1 * Math.cos(i * 1.7)), i * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // Thin satellite drips / spatter specks.
  for (let i = 0; i < 26; i++) {
    const a = i * 2.39996;
    const rad = size * (0.2 + 0.26 * ((i % 5) / 4));
    const x = size * 0.5 + Math.cos(a) * rad;
    const y = size * 0.52 + Math.sin(a) * rad * 0.74;
    const r = 2 + (i % 4) * 1.6;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
    g.addColorStop(0, 'rgba(10, 11, 13, 0.55)');
    g.addColorStop(1, 'rgba(10, 11, 13, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r * 2.2, y - r * 2.2, r * 4.4, r * 4.4);
  }
  // Slight oily sheen: cool highlight streak across the pooled center.
  const sheen = ctx.createRadialGradient(size * 0.46, size * 0.44, 2, size * 0.46, size * 0.44, size * 0.22);
  sheen.addColorStop(0, 'rgba(150, 168, 190, 0.16)');
  sheen.addColorStop(0.5, 'rgba(110, 128, 150, 0.07)');
  sheen.addColorStop(1, 'rgba(90, 100, 115, 0)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.ellipse(size * 0.46, size * 0.44, size * 0.2, size * 0.1, -0.5, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Fine diamond guard mesh alpha pattern (white wire on black) for machine cages. */
export function makeGuardMeshTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.2;
  for (let s = -64; s <= 128; s += 12) {
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(s + 64, 64);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s, 64);
    ctx.lineTo(s + 64, 0);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

/** Shared industrial hardware & architectural PBR materials (Omniverse × Field Instrument §2.3). */
export interface SharedMaterials {
  wallPlinth: THREE.MeshStandardMaterial;
  wallBeam: THREE.MeshStandardMaterial;
  wallCoping: THREE.MeshStandardMaterial;
  wallGlass: THREE.MeshPhysicalMaterial;
  pipeSteel: THREE.MeshStandardMaterial;
  bayPad: THREE.MeshStandardMaterial;
  hazardPad: THREE.MeshStandardMaterial;
  machineBase: THREE.MeshStandardMaterial;
  machineTitanium: THREE.MeshStandardMaterial;
  machineTitaniumMid: THREE.MeshStandardMaterial;
  machineSteel: THREE.MeshStandardMaterial;
  machineCopper: THREE.MeshStandardMaterial;
  machineSafety: THREE.MeshStandardMaterial;
  machineGlass: THREE.MeshPhysicalMaterial;
  beltRubber: THREE.MeshStandardMaterial;
  bottlePET: THREE.MeshStandardMaterial;
  crateSlate: THREE.MeshStandardMaterial;
  cableTray: THREE.MeshStandardMaterial;
  /** Bone enamel body (#D9D5CA, rough 0.42, metal 0.12) — light housings. */
  enamelBone: THREE.MeshStandardMaterial;
  /** Signal safety orange (#FF4D00) — strips, cages, e-stops. */
  safetyOrange: THREE.MeshStandardMaterial;
  /** Guard amber (#FF8A1F) — valves, guards, handles. */
  guardAmber: THREE.MeshStandardMaterial;
  /** Ghosted tinted glass (opacity 0.18) for exploded / X-ray cutaway. */
  glassGhost: THREE.MeshPhysicalMaterial;
  /** Safety-yellow enamel (#E8B414) — guard rails, handrails, hooks, guards. */
  safetyYellow: THREE.MeshStandardMaterial;
  /** Light painted-steel panel (#C4C9CE) — cladding, cabinets, conveyor beds. */
  panelLight: THREE.MeshStandardMaterial;
  /** Deep blue-grey painted machinery steel (#46525F) — machine bodies/frames. */
  machineBody: THREE.MeshStandardMaterial;
  /** Caution placard (yellow/black) for housings and guards. */
  placard: THREE.MeshStandardMaterial;
  /** Fine diamond guard mesh — alpha-mapped wire on transparent panel. */
  guardMesh: THREE.MeshStandardMaterial;
  dispose(): void;
}

export function createSharedMaterials(): SharedMaterials {
  const list: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const reg = <T extends THREE.Material>(m: T): T => {
    list.push(m);
    return m;
  };
  const hazardTex = makeHazardTexture();
  const placardTex = makePlacardTexture();
  const guardMeshTex = makeGuardMeshTexture();
  const brushedTex = makeBrushedSteelTexture();
  textures.push(hazardTex, placardTex, guardMeshTex, brushedTex);
  const withBrushed = <T extends THREE.MeshStandardMaterial>(mat: T, bump = 0.01): T => {
    mat.roughnessMap = brushedTex;
    mat.bumpMap = brushedTex;
    mat.bumpScale = bump;
    return mat;
  };

  const boneParams = { color: '#CFD2D0', roughness: 0.48, metalness: 0.28 } as const;

  return {
    // Hall walls: concrete plinth, steel beams, aluminum coping, tinted glass.
    wallPlinth: reg(withBump(new THREE.MeshStandardMaterial({ color: '#524F4B', roughness: 0.78, metalness: 0.08 }), 4, 0.02)),
    wallBeam: reg(new THREE.MeshStandardMaterial({ color: '#45474B', roughness: 0.46, metalness: 0.72 })),
    wallCoping: reg(withBrushed(new THREE.MeshStandardMaterial({ color: '#B0B4B8', roughness: 0.36, metalness: 0.88 }), 0.008)),
    wallGlass: reg(
      new THREE.MeshPhysicalMaterial({
        color: '#9DB3C6',
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.38,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
        depthWrite: false,
      }),
    ),
    pipeSteel: reg(withBrushed(new THREE.MeshStandardMaterial({ color: '#C2C7CC', roughness: 0.30, metalness: 0.88 }), 0.008)),
    bayPad: reg(new THREE.MeshStandardMaterial({ color: '#31373E', roughness: 0.70, metalness: 0.16 })),
    hazardPad: reg(new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.58, metalness: 0.18 })),
    // Machine chassis / cladding.
    machineBase: reg(withBump(new THREE.MeshStandardMaterial({ color: '#2C333C', roughness: 0.55, metalness: 0.52 }), 3, 0.012)),
    machineTitanium: reg(withBump(new THREE.MeshStandardMaterial({ color: '#4B5866', roughness: 0.42, metalness: 0.62 }), 3, 0.01)),
    machineTitaniumMid: reg(new THREE.MeshStandardMaterial({ ...boneParams })),
    machineSteel: reg(withBrushed(new THREE.MeshStandardMaterial({ color: '#A9AEB3', roughness: 0.34, metalness: 0.9 }), 0.01)),
    machineCopper: reg(new THREE.MeshStandardMaterial({ color: '#C9844C', roughness: 0.30, metalness: 0.86 })),
    machineSafety: reg(new THREE.MeshStandardMaterial({ color: '#FF5A1F', roughness: 0.44, metalness: 0.22 })),
    machineGlass: reg(
      new THREE.MeshPhysicalMaterial({
        color: '#8FA6B8',
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.38,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
      }),
    ),
    beltRubber: reg(new THREE.MeshStandardMaterial({ color: '#16181B', roughness: 0.88, metalness: 0.08 })),
    bottlePET: reg(new THREE.MeshStandardMaterial({ color: '#DCE8EA', roughness: 0.14, metalness: 0.18, transparent: true, opacity: 0.82 })),
    crateSlate: reg(withBump(new THREE.MeshStandardMaterial({ color: '#4A5561', roughness: 0.52, metalness: 0.30 }), 3, 0.012)),
    cableTray: reg(new THREE.MeshStandardMaterial({ color: '#3C444E', roughness: 0.50, metalness: 0.66 })),
    // Additive palette fields.
    enamelBone: reg(new THREE.MeshStandardMaterial({ ...boneParams })),
    safetyOrange: reg(new THREE.MeshStandardMaterial({ color: '#FF5A1F', roughness: 0.44, metalness: 0.22 })),
    guardAmber: reg(new THREE.MeshStandardMaterial({ color: '#F0A32A', roughness: 0.44, metalness: 0.24 })),
    safetyYellow: reg(new THREE.MeshStandardMaterial({ color: '#E8B414', roughness: 0.50, metalness: 0.22 })),
    panelLight: reg(withBrushed(new THREE.MeshStandardMaterial({ color: '#C4C9CE', roughness: 0.46, metalness: 0.34 }), 0.008)),
    machineBody: reg(withBump(new THREE.MeshStandardMaterial({ color: '#46525F', roughness: 0.44, metalness: 0.60 }), 3, 0.012)),
    placard: reg(new THREE.MeshStandardMaterial({ map: placardTex, roughness: 0.62, metalness: 0.06 })),
    guardMesh: reg(
      new THREE.MeshStandardMaterial({
        color: '#7C8791',
        alphaMap: guardMeshTex,
        transparent: true,
        opacity: 0.62,
        roughness: 0.48,
        metalness: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    ),
    glassGhost: reg(
      new THREE.MeshPhysicalMaterial({
        color: '#8FA6B8',
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.18,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
        depthWrite: false,
      }),
    ),
    dispose() {
      for (const m of list) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}

/**
 * Per-build geometry cache so identical primitives share a single BufferGeometry.
 */
export class GeoPool {
  private map = new Map<string, THREE.BufferGeometry>();
  private owned = new Set<THREE.BufferGeometry>();

  has(g: THREE.BufferGeometry): boolean {
    return this.owned.has(g);
  }

  private reg<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
    let g = this.map.get(key) as T | undefined;
    if (!g) {
      g = make();
      this.map.set(key, g);
      this.owned.add(g);
    }
    return g;
  }

  box(w: number, h: number, d: number): THREE.BoxGeometry {
    return this.reg(`box:${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}`, () => new THREE.BoxGeometry(w, h, d));
  }

  rbox(w: number, h: number, d: number, r = 0.03, seg = 2): RoundedBoxGeometry {
    const rad = Math.max(0.004, Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002));
    return this.reg(`rbox:${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}:${rad.toFixed(3)}:${seg}`, () => new RoundedBoxGeometry(w, h, d, seg, rad));
  }

  cyl(rt: number, rb: number, h: number, seg = 16): THREE.CylinderGeometry {
    return this.reg(`cyl:${rt.toFixed(3)}:${rb.toFixed(3)}:${h.toFixed(3)}:${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
  }

  torus(r: number, tube: number, rSeg = 8, tSeg = 22): THREE.TorusGeometry {
    return this.reg(`tor:${r.toFixed(3)}:${tube.toFixed(3)}:${rSeg}:${tSeg}`, () => new THREE.TorusGeometry(r, tube, rSeg, tSeg));
  }

  sphere(r: number, ws = 10, hs = 8): THREE.SphereGeometry {
    return this.reg(`sph:${r.toFixed(3)}:${ws}:${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
  }

  plane(w: number, h: number): THREE.PlaneGeometry {
    return this.reg(`pln:${w.toFixed(3)}:${h.toFixed(3)}`, () => new THREE.PlaneGeometry(w, h));
  }

  dispose(): void {
    for (const g of this.map.values()) g.dispose();
    this.map.clear();
    this.owned.clear();
  }
}
