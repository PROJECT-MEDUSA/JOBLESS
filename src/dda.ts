import { colorForAsset, hexToRgb, mixRgb, type AssetColorInput, type LensMode, type RGB } from './colors';
import { MAP, WALL } from './types';

export interface RayHit {
  hit: boolean;
  dist: number;
  tileId: number;
  side: 0 | 1;
  mapX: number;
  mapY: number;
}

/**
 * 2D DDA. Returns perpendicular distance to the first blocking tile.
 * `blocked(tile)` defaults to any non-zero tile.
 */
export function castRay(
  map: number[][],
  ox: number,
  oy: number,
  dirX: number,
  dirY: number,
  maxDist = 64,
  blocked: (tile: number) => boolean = (t) => t !== 0,
): RayHit {
  const len = Math.hypot(dirX, dirY) || 1;
  const dx = dirX / len;
  const dy = dirY / len;
  let mapX = Math.floor(ox);
  let mapY = Math.floor(oy);
  if (mapY < 0 || mapY >= map.length || mapX < 0 || mapX >= (map[0]?.length ?? 0)) {
    return { hit: false, dist: maxDist, tileId: WALL, side: 0, mapX, mapY };
  }
  if (blocked(map[mapY][mapX])) {
    return { hit: true, dist: 0, tileId: map[mapY][mapX], side: 0, mapX, mapY };
  }
  const deltaX = dx === 0 ? 1e30 : Math.abs(1 / dx);
  const deltaY = dy === 0 ? 1e30 : Math.abs(1 / dy);
  const stepX = dx < 0 ? -1 : 1;
  const stepY = dy < 0 ? -1 : 1;
  let sideDistX = dx < 0 ? (ox - mapX) * deltaX : (mapX + 1 - ox) * deltaX;
  let sideDistY = dy < 0 ? (oy - mapY) * deltaY : (mapY + 1 - oy) * deltaY;
  let side: 0 | 1 = 0;
  let dist = 0;
  for (let i = 0; i < 128; i++) {
    if (sideDistX < sideDistY) {
      dist = sideDistX;
      sideDistX += deltaX;
      mapX += stepX;
      side = 0;
    } else {
      dist = sideDistY;
      sideDistY += deltaY;
      mapY += stepY;
      side = 1;
    }
    if (dist > maxDist) break;
    if (mapY < 0 || mapY >= map.length || mapX < 0 || mapX >= (map[0]?.length ?? 0)) {
      return { hit: true, dist, tileId: WALL, side, mapX, mapY };
    }
    const tile = map[mapY][mapX];
    if (blocked(tile)) {
      return { hit: true, dist, tileId: tile, side, mapX, mapY };
    }
  }
  return { hit: false, dist: maxDist, tileId: 0, side, mapX, mapY };
}

/** Line of sight between two points. Only solid walls block unless `blocked` overrides. */
export function losClear(
  map: number[][],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  blocked: (tile: number) => boolean = (t) => t === WALL,
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const targetDist = Math.hypot(dx, dy);
  if (targetDist < 1e-6) return true;
  const hit = castRay(map, x0, y0, dx, dy, targetDist + 0.001, blocked);
  return !hit.hit || hit.dist >= targetDist - 1e-4;
}

export interface DdaScene {
  map: number[][];
  assets: Map<number, AssetColorInput>;
  maxBurn: number;
}

export interface DdaCamera {
  x: number;
  y: number;
  yaw: number;
}

export interface DdaFrame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  hitTile: number;
  hitDist: number;
  hitAssetId: number;
}

const WALL_LIGHT: RGB = hexToRgb('#64748B');
const WALL_DARK: RGB = hexToRgb('#334155');
const CEIL_TOP: RGB = hexToRgb('#080A0E');
const CEIL_HORIZON: RGB = hexToRgb('#141A23');
const FLOOR_HORIZON: RGB = hexToRgb('#131922');
const FLOOR_BOTTOM: RGB = hexToRgb('#1E2733');

/**
 * Render a crisp 56x32 first-person frame with a Canvas2D-compatible DDA.
 * This is the in-browser mirror of what the Excel ray sheet would show.
 */
export function renderDDA(
  scene: DdaScene,
  cam: DdaCamera,
  width = 56,
  height = 32,
  lens: LensMode = 'risk',
  fov = (66 * Math.PI) / 180,
): DdaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  const dirX = Math.cos(cam.yaw);
  const dirY = Math.sin(cam.yaw);
  const planeScale = Math.tan(fov / 2);
  const planeX = -dirY * planeScale;
  const planeY = dirX * planeScale;
  const horizon = height / 2;

  const put = (x: number, y: number, c: RGB) => {
    const i = (y * width + x) * 4;
    data[i] = c[0];
    data[i + 1] = c[1];
    data[i + 2] = c[2];
    data[i + 3] = 255;
  };

  // Pre-fill ceiling and floor gradients.
  for (let y = 0; y < height; y++) {
    if (y < horizon) {
      const c = mixRgb(CEIL_HORIZON, CEIL_TOP, y / Math.max(1, horizon));
      for (let x = 0; x < width; x++) put(x, y, c);
    } else {
      const c = mixRgb(FLOOR_HORIZON, FLOOR_BOTTOM, (y - horizon) / Math.max(1, height - horizon));
      for (let x = 0; x < width; x++) put(x, y, c);
    }
  }

  for (let x = 0; x < width; x++) {
    const cameraX = (2 * x) / (width - 1) - 1;
    const rayX = dirX + planeX * cameraX;
    const rayY = dirY + planeY * cameraX;
    const hit = castRay(scene.map, cam.x, cam.y, rayX, rayY, 64);
    if (!hit.hit || hit.dist <= 0.0001) continue;
    const rayLen = Math.hypot(rayX, rayY);
    const perp = Math.max(0.05, (hit.dist * (rayX * dirX + rayY * dirY)) / rayLen);
    const lineH = Math.max(1, Math.min(height * 6, Math.round(height / perp)));
    const drawStart = Math.max(0, Math.floor(horizon - lineH / 2));
    const drawEnd = Math.min(height - 1, Math.floor(horizon + lineH / 2));

    let base: RGB;
    if (hit.tileId === WALL) {
      base = hit.side === 1 ? WALL_DARK : WALL_LIGHT;
    } else {
      const asset = scene.assets.get(hit.tileId);
      base = asset ? colorForAsset(asset, lens, scene.maxBurn) : hexToRgb('#334155');
      if (hit.side === 1) base = mixRgb(base, [0, 0, 0], 0.24);
    }
    // Distance haze keeps far walls legible but recessed.
    const fog = Math.min(0.72, 1 - Math.exp(-perp * 0.09));
    const shaded = mixRgb(base, [7, 10, 14], fog);
    for (let y = drawStart; y <= drawEnd; y++) put(x, y, shaded);
  }

  // Center-column probe for the crosshair inspector.
  const center = castRay(scene.map, cam.x, cam.y, dirX, dirY, 64);
  const hitTile = center.hit ? center.tileId : 0;
  const hitAssetId = center.hit && center.tileId !== WALL ? center.tileId : 0;
  return { data, width, height, hitTile, hitDist: center.dist, hitAssetId };
}

export function validateMap18(map: number[][]): string[] {
  const errors: string[] = [];
  if (map.length !== MAP) errors.push(`Map must have ${MAP} rows, got ${map.length}`);
  for (let y = 0; y < map.length; y++) {
    if (map[y].length !== MAP) errors.push(`Row ${y} must have ${MAP} columns`);
    for (let x = 0; x < map[y].length; x++) {
      const v = map[y][x];
      if (!Number.isFinite(v)) errors.push(`Non-finite tile at ${x},${y}`);
      if ((y === 0 || y === MAP - 1 || x === 0 || x === MAP - 1) && v !== WALL) {
        errors.push(`Outer border at ${x},${y} is ${v}, expected ${WALL}`);
      }
    }
  }
  return errors;
}
