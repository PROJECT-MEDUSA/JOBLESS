/**
 * Browser-only canvas helpers: turn raw 3D stills (twin.snapshot) into
 * workbook-ready JPEGs with caption bars. Used by the Excel export to show
 * the 3D models inside the workbook (Dashboard sheet).
 */

export interface CaptionedStill {
  dataUrl: string;
  width: number;
  height: number;
}

export interface StripItem {
  dataUrl: string;
  title: string;
  sub: string;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = dataUrl;
  });
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 2 && ctx.measureText(`${s}…`).width > maxW) s = s.slice(0, -1);
  return `${s}…`;
}

/** Draw one still with a dark gradient caption bar (title + optional sub-line). */
export async function composeCaptionedStill(src: string, width: number, height: number, title: string, sub?: string): Promise<CaptionedStill | null> {
  try {
    const img = await loadImage(src);
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const barH = Math.round(height * (sub ? 0.19 : 0.13));
    const grad = ctx.createLinearGradient(0, height - barH * 1.8, 0, height);
    grad.addColorStop(0, 'rgba(10,14,20,0)');
    grad.addColorStop(1, 'rgba(10,14,20,0.9)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, height - barH * 1.8, width, barH * 1.8);
    ctx.textBaseline = 'alphabetic';
    const pad = Math.round(width * 0.028);
    const fs = Math.max(13, Math.round(height * 0.055));
    ctx.font = `700 ${fs}px "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = '#F4F2ED';
    ctx.fillText(fitText(ctx, title, width - pad * 2), pad, height - Math.round(barH * (sub ? 0.56 : 0.36)));
    if (sub) {
      ctx.font = `600 ${Math.max(11, Math.round(fs * 0.8))}px Consolas, "Courier New", monospace`;
      ctx.fillStyle = '#FF8A55';
      ctx.fillText(fitText(ctx, sub, width - pad * 2), pad, height - Math.round(barH * 0.18));
    }
    return { dataUrl: c.toDataURL('image/jpeg', 0.92), width, height };
  } catch {
    return null;
  }
}

/** Compose per-machine stills into one contact sheet (cols × rows cards with captions). */
export async function composeMachineStrip(items: StripItem[], cols = 3, cardW = 316, cardH = 200, gap = 10): Promise<CaptionedStill | null> {
  if (!items.length) return null;
  try {
    const rows = Math.ceil(items.length / cols);
    const W = cols * cardW + (cols - 1) * gap;
    const H = rows * cardH + (rows - 1) * gap;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#0E141B';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const x = (i % cols) * (cardW + gap);
      const y = Math.floor(i / cols) * (cardH + gap);
      try {
        const img = await loadImage(it.dataUrl);
        ctx.drawImage(img, x, y, cardW, cardH);
      } catch {
        ctx.fillStyle = '#19232E';
        ctx.fillRect(x, y, cardW, cardH);
      }
      const barH = Math.round(cardH * 0.26);
      const g = ctx.createLinearGradient(0, y + cardH - barH * 2.0, 0, y + cardH);
      g.addColorStop(0, 'rgba(10,14,20,0)');
      g.addColorStop(1, 'rgba(10,14,20,0.92)');
      ctx.fillStyle = g;
      ctx.fillRect(x, y + cardH - barH * 2.0, cardW, barH * 2.0);
      ctx.textBaseline = 'alphabetic';
      const pad = 10;
      ctx.font = `700 ${Math.round(cardH * 0.088)}px "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = '#F4F2ED';
      ctx.fillText(fitText(ctx, it.title, cardW - pad * 2), x + pad, y + cardH - Math.round(barH * 0.52));
      ctx.font = `600 ${Math.round(cardH * 0.072)}px Consolas, "Courier New", monospace`;
      ctx.fillStyle = '#FF8A55';
      ctx.fillText(fitText(ctx, it.sub, cardW - pad * 2), x + pad, y + cardH - Math.round(barH * 0.14));
    }
    return { dataUrl: c.toDataURL('image/jpeg', 0.92), width: W, height: H };
  } catch {
    return null;
  }
}
