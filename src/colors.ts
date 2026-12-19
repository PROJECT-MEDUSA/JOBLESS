export type RGB = [number, number, number];
export type LensMode = 'natural' | 'risk' | 'burn';

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
}

/** Locked heat ramp (risk lens): calm verification green -> amber -> signal orange -> vermilion. */
export const HEAT_RAMP: Array<{ t: number; hex: string }> = [
  { t: 0.0, hex: '#3DDC97' },
  { t: 0.45, hex: '#FFB020' },
  { t: 0.7, hex: '#FF4D00' },
  { t: 1.0, hex: '#FF2D0F' },
];

/** Locked burn ramp (burn lens): cold graphite -> amber -> hot orange -> vermilion. */
const BURN_RAMP: Array<{ t: number; hex: string }> = [
  { t: 0.0, hex: '#5A5A60' },
  { t: 0.35, hex: '#FFB020' },
  { t: 0.65, hex: '#FF5A1F' },
  { t: 0.85, hex: '#FF4D00' },
  { t: 1.0, hex: '#FF2D0F' },
];

const RISK_STOPS: Array<[number, RGB]> = HEAT_RAMP.map((s) => [s.t, hexToRgb(s.hex)]);
const BURN_STOPS: Array<[number, RGB]> = BURN_RAMP.map((s) => [s.t, hexToRgb(s.hex)]);

function ramp(t: number, stops: Array<[number, RGB]>): RGB {
  const k = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++) {
    if (k <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      return mixRgb(c0, c1, (k - t0) / (t1 - t0 || 1));
    }
  }
  return stops[stops.length - 1][1];
}

export function riskColor(risk: number): RGB {
  return ramp(Math.max(0, Math.min(1, risk / 100)), RISK_STOPS);
}

export function burnColor(burn: number, maxBurn: number): RGB {
  if (!maxBurn) return BURN_STOPS[0][1];
  return ramp(burn / maxBurn, BURN_STOPS);
}

/** True thermal-camera palette (additive): deep indigo -> magenta -> orange -> white-hot. */
export const THERMAL_RAMP: Array<{ t: number; hex: string }> = [
  { t: 0.0, hex: '#1B1B4B' },
  { t: 0.28, hex: '#7A1E8C' },
  { t: 0.55, hex: '#E0452B' },
  { t: 0.8, hex: '#FFB03A' },
  { t: 1.0, hex: '#FFF3D6' },
];

const THERMAL_STOPS: Array<[number, RGB]> = THERMAL_RAMP.map((s) => [s.t, hexToRgb(s.hex)]);

/** Thermal-camera colour for a burn value normalised against maxBurn. Additive helper. */
export function thermalColor(burn: number, maxBurn: number): RGB {
  if (!maxBurn || maxBurn <= 0) return THERMAL_STOPS[0][1];
  return ramp(burn / maxBurn, THERMAL_STOPS);
}

/** Natural lens: bottleneck (red) signal orange, support (cool) brushed aluminum, manual amber. */
export function kindColor(kind: 'red' | 'cool' | 'manual'): RGB {
  if (kind === 'red') return hexToRgb('#FF4D00');
  if (kind === 'cool') return hexToRgb('#B8B6B0');
  return hexToRgb('#FFB020');
}

export interface AssetColorInput {
  risk: number;
  burn: number;
  active: 0 | 1;
  kind?: 'red' | 'cool' | 'manual';
}

const OFFLINE_RGB: RGB = hexToRgb('#4A4A50');

export function colorForAsset(a: AssetColorInput, lens: LensMode, maxBurn: number): RGB {
  if (!a.active) return [OFFLINE_RGB[0], OFFLINE_RGB[1], OFFLINE_RGB[2]];
  if (lens === 'risk') return riskColor(a.risk);
  if (lens === 'burn') return burnColor(a.burn, maxBurn);
  return kindColor(a.kind ?? 'manual');
}

export function rgbCss([r, g, b]: RGB, alpha = 1): string {
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
