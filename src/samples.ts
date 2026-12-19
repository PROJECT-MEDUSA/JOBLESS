/**
 * Offline capture helpers: load a sketch photo into a raster, run the
 * rectification + classification pipeline, and bundle the sample sources that
 * ship with the app so a judge can try everything without uploading anything.
 */
import {
  classify,
  detectGridQuad,
  ensureWalkableConnected,
  groupCells,
  rectify,
  type ClassifyResult,
  type GroupResult,
} from './capture';
import type { Grid16, Point, Raster } from './types';

export interface CaptureSource {
  key: 'pet' | 'cold' | 'campus' | 'judge';
  label: string;
  short: string;
  photo: string;
  title: string;
  preset: string;
  csv: string;
  csvLabel: string;
}

export const SAMPLE_SOURCES: CaptureSource[] = [
  {
    key: 'pet',
    label: 'PET line sketch',
    short: 'PET',
    photo: 'samples/sketch_pet.png',
    title: 'Sunsari PET Line (captured)',
    preset: 'pet-plant',
    csv: 'samples/pet_shift_messy.csv',
    csvLabel: 'PET shift log',
  },
  {
    key: 'cold',
    label: 'Cold chain sketch',
    short: 'Cold',
    photo: 'samples/sketch_cold.png',
    title: 'Biratnagar Cold Chain (captured)',
    preset: 'cold-chain',
    csv: 'samples/coldchain_shift_messy.csv',
    csvLabel: 'Cold chain log',
  },
  {
    key: 'campus',
    label: 'Campus block sketch',
    short: 'Campus',
    photo: 'samples/sketch_campus.png',
    title: 'Civic Campus Block (captured)',
    preset: 'civic-campus',
    csv: 'samples/campus_power_messy.csv',
    csvLabel: 'Campus power log',
  },
  {
    key: 'judge',
    label: 'Judge card (3 blue machines + 1 red box)',
    short: 'Judge',
    photo: 'samples/sketch_judge.png',
    title: 'Judge card (captured live)',
    preset: '',
    csv: 'samples/judge_shift_messy.csv',
    csvLabel: 'Judge shift log',
  },
];

export function sourceByKey(key: string): CaptureSource {
  return SAMPLE_SOURCES.find((s) => s.key === key) ?? SAMPLE_SOURCES[0];
}

export interface CsvSample {
  key: string;
  label: string;
  csv: string;
  preset: string;
}

/**
 * Shift logs that ship with the app, including the Biratnagar Works register
 * (the Works preset has no sketch card, only a messy CSV log).
 */
export const CSV_SAMPLES: CsvSample[] = [
  { key: 'pet', label: 'PET log', csv: 'samples/pet_shift_messy.csv', preset: 'pet-plant' },
  { key: 'cold', label: 'Cold chain', csv: 'samples/coldchain_shift_messy.csv', preset: 'cold-chain' },
  { key: 'campus', label: 'Campus', csv: 'samples/campus_power_messy.csv', preset: 'civic-campus' },
  { key: 'works', label: 'Biratnagar Works log', csv: 'samples/factory/works_shift_messy.csv', preset: 'works' },
  // Judge card: merge into whatever was just captured (no preset switch).
  { key: 'judge', label: 'Judge shift log', csv: 'samples/judge_shift_messy.csv', preset: '' },
];

export function csvSampleByKey(key: string): CsvSample {
  return CSV_SAMPLES.find((s) => s.key === key) ?? CSV_SAMPLES[0];
}

export function assetUrl(rel: string): string {
  return new URL(rel, document.baseURI).href;
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image: ${url}`));
    img.src = url;
  });
}

/** Downscale the photo and flatten it into an RGBA raster that capture.ts can read. */
export function imageToRaster(img: HTMLImageElement | HTMLVideoElement, maxSide = 1400): Raster {
  const sw = img instanceof HTMLVideoElement ? img.videoWidth : img.naturalWidth;
  const sh = img instanceof HTMLVideoElement ? img.videoHeight : img.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(sw || 1, sh || 1));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const cv = document.createElement('canvas');
  cv.width = width;
  cv.height = height;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height);
  return { width, height, data: data.data };
}

/**
 * Load a user-selected photo (File/Blob) into an RGBA raster for the capture
 * pipeline. Creates a temporary object URL, decodes it through `loadImage`,
 * rasterises with `imageToRaster`, and always revokes the URL in `finally`.
 * Rejects with a clear Error when the DOM APIs are missing or decoding fails.
 */
export async function loadPhotoRaster(file: File | Blob): Promise<{ raster: Raster; url: string }> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Photo loading unavailable: URL.createObjectURL is not supported in this environment.');
  }
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    throw new Error('Photo loading unavailable: this environment has no DOM Image/canvas support.');
  }
  let url = '';
  try {
    url = URL.createObjectURL(file);
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'could not create object URL';
    throw new Error(`Could not read photo: ${detail}`);
  }
  if (!url) throw new Error('Could not read photo: browser returned an empty object URL.');
  try {
    let img: HTMLImageElement;
    try {
      img = await loadImage(url);
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : 'image decode failed';
      throw new Error(`Could not decode photo: ${detail}`);
    }
    let raster: Raster;
    try {
      raster = imageToRaster(img);
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : 'canvas read failed';
      throw new Error(`Could not decode photo: ${detail}`);
    }
    if (!raster || raster.width < 1 || raster.height < 1) {
      throw new Error('Could not decode photo: image has no pixels.');
    }
    return { raster, url };
  } finally {
    try {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    } catch {
      /* URL already revoked or unsupported */
    }
  }
}

/** True when the browser exposes a webcam capture API (does not prompt). */
export function cameraSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
}

/**
 * Start a live webcam feed into `video` (rear camera preferred, 1280x960 ideal,
 * no audio). Resolves with a `stop()` handle that halts every track and clears
 * `video.srcObject` (idempotent). On unsupported/denied/unavailable camera or a
 * playback failure, any acquired stream is stopped before a clear Error is thrown
 * so no tracks are left dangling; the caller can toast and keep the active sample.
 */
export async function startCamera(video: HTMLVideoElement): Promise<{ stop(): void }> {
  if (!cameraSupported()) {
    throw new Error('Camera unavailable: this browser does not expose getUserMedia. Use a sample sketch or upload a photo instead.');
  }
  let stream: MediaStream | null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    });
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : 'permission denied or no camera found';
    throw new Error(`Camera unavailable: ${detail}. Use a sample sketch or upload a photo instead.`);
  }

  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    const active = stream;
    stream = null;
    if (active) {
      for (const track of active.getTracks()) {
        try {
          track.stop();
        } catch {
          /* track already ended */
        }
      }
    }
    if (video.srcObject === active) video.srcObject = null;
  };

  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    stop();
    const detail = err instanceof Error && err.message ? err.message : 'could not start video playback';
    throw new Error(`Camera unavailable: ${detail}. Use a sample sketch or upload a photo instead.`);
  }
  return { stop };
}

export interface CaptureAnalysis {
  corners: Point[];
  rectified: Raster;
  cls: ClassifyResult;
  grouped: GroupResult;
  grid: Grid16;
  warnings: string[];
  ms: number;
  auto: boolean;
}

/**
 * Rectify the paper quad, classify every cell, split blobs into <=4-cell
 * machines, and guarantee the walkable floor stays connected for the rail.
 */
export function analyzeCapture(raster: Raster, corners?: Point[]): CaptureAnalysis {
  const t0 = performance.now();
  const auto = !corners;
  const quad = corners && corners.length === 4 ? corners : detectGridQuad(raster);
  const rectified = rectify(raster, quad, 320);
  const cls = classify(rectified);
  const grouped = groupCells(cls.raw);
  const connected = ensureWalkableConnected(grouped.grid);
  const finalGroup = groupCells(connected.grid);
  // Re-grouping a numeric grid loses the red/cool marker kinds, so carry them over by asset id.
  const kindById = new Map(grouped.seeds.map((s) => [s.id, s.kind] as const));
  const seeds = finalGroup.seeds.map((s) => ({ ...s, kind: kindById.get(s.id) ?? s.kind }));
  const warnings = [...connected.warnings, ...finalGroup.warnings];
  if (cls.confidence < 0.55) {
    warnings.push('Low read confidence — drag the four corners onto the frame, or fix cells in the editor after building.');
  }
  if (seeds.length === 0) {
    warnings.push('No red or blue machines were found. Check that the frame corners hug the grid border.');
  }
  return {
    corners: quad,
    rectified,
    cls,
    grouped: { grid: finalGroup.grid, seeds, warnings: finalGroup.warnings },
    grid: connected.grid,
    warnings,
    ms: Math.round((performance.now() - t0) * 10) / 10,
    auto,
  };
}
