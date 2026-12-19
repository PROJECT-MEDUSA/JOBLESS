import { GRID, MAX_ASSETS, WALL, type AssetKind, type Grid16, type RailPoint } from '../types';

export interface GridDrawOpts {
  labels: boolean;
  selectedId?: number | null;
  hover?: { x: number; y: number } | null;
  rail?: RailPoint[];
  /** Cell indices flagged low-confidence by the capture review (amber dashed outline). */
  lowCells?: number[];
}

/** Obsidian / graphite drafting palette: signal orange bottleneck, cold steel blue, amber manual. */
const KIND_PALETTE: Record<AssetKind, { fill: string; stroke: string; text: string }> = {
  red: { fill: '#FF4D00', stroke: '#FFB020', text: '#0E0E10' },
  cool: { fill: '#6E93B8', stroke: '#B8B6B0', text: '#0E0E10' },
  manual: { fill: '#FFB020', stroke: '#FFD27A', text: '#0E0E10' },
};

/** Render a 16x16 floor grid onto a Canvas2D in the obsidian / graphite field-instrument style. */
export function paintGrid(
  canvas: HTMLCanvasElement,
  grid: Grid16,
  kindById: Map<number, AssetKind>,
  opts: GridDrawOpts,
): void {
  const ctx = canvas.getContext('2d')!;
  const S = canvas.width;
  const cs = S / GRID;
  const lw = Math.max(1, S / 512);

  // Obsidian drafting background
  ctx.fillStyle = '#0E0E10';
  ctx.fillRect(0, 0, S, S);

  // Subtle alternating graphite floor tiles
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      if (grid[y * GRID + x] !== 0) continue;
      ctx.fillStyle = (x + y) % 2 === 0 ? '#141417' : '#101013';
      ctx.fillRect(x * cs, y * cs, cs + 0.5, cs + 0.5);
    }
  }

  // Cells (walls and machines)
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const v = grid[y * GRID + x];
      if (v === 0) continue;
      const px = x * cs;
      const py = y * cs;
      if (v === WALL) {
        // Brushed aluminum wall: anodized body + bright coping + drafting hatch
        ctx.fillStyle = '#4A4A50';
        ctx.fillRect(px, py, cs, cs);
        ctx.fillStyle = '#B8B6B0';
        ctx.fillRect(px, py, cs, Math.max(1.5, cs * 0.12));
        ctx.strokeStyle = '#0F0F12';
        ctx.lineWidth = lw;
        ctx.strokeRect(px + lw * 0.5, py + lw * 0.5, cs - lw, cs - lw);
        ctx.strokeStyle = 'rgba(244, 242, 237, 0.24)';
        ctx.beginPath();
        ctx.moveTo(px + cs * 0.22, py + cs * 0.78);
        ctx.lineTo(px + cs * 0.78, py + cs * 0.22);
        ctx.stroke();
      } else if (v >= 1 && v <= MAX_ASSETS) {
        const kind: AssetKind = kindById.get(v) ?? 'manual';
        const col = KIND_PALETTE[kind];
        const pad = cs * 0.08;
        const r = cs * 0.1;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(px + pad, py + pad, cs - pad * 2, cs - pad * 2, r);
        ctx.fillStyle = col.fill;
        ctx.fill();
        ctx.lineWidth = lw * 1.2;
        ctx.strokeStyle = col.stroke;
        ctx.stroke();
        ctx.restore();
        if (opts.labels) {
          ctx.font = `700 ${Math.round(cs * 0.36)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = col.text;
          ctx.fillText(String(v), px + cs / 2, py + cs / 2 + cs * 0.02);
        }
      }
    }
  }

  // Drafting grid lines (minor + major 4x4 bay lines)
  for (let i = 0; i <= GRID; i++) {
    const major = i % 4 === 0;
    ctx.strokeStyle = major ? 'rgba(244, 242, 237, 0.22)' : 'rgba(244, 242, 237, 0.07)';
    ctx.lineWidth = major ? lw * 1.5 : lw;
    ctx.beginPath();
    ctx.moveTo(i * cs, 0);
    ctx.lineTo(i * cs, S);
    ctx.moveTo(0, i * cs);
    ctx.lineTo(S, i * cs);
    ctx.stroke();
  }

  // Rail path overlay in signal orange
  const rail = opts.rail;
  if (rail && rail.length > 1) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < rail.length; i += 2) {
      const p = rail[i];
      const rx = (p.x - 1) * cs;
      const ry = (p.y - 1) * cs;
      if (i === 0) ctx.moveTo(rx, ry);
      else ctx.lineTo(rx, ry);
    }
    ctx.setLineDash([cs * 0.22, cs * 0.18]);
    ctx.strokeStyle = '#FF4D00';
    ctx.lineWidth = Math.max(1.5, S / 260);
    ctx.stroke();
    ctx.restore();

    const start = rail[0];
    if (start) {
      const sx = (start.x - 1) * cs;
      const sy = (start.y - 1) * cs;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(3.5, cs * 0.18), 0, Math.PI * 2);
      ctx.fillStyle = '#0E0E10';
      ctx.fill();
      ctx.lineWidth = Math.max(1.6, S / 240);
      ctx.strokeStyle = '#FF4D00';
      ctx.stroke();
    }
  }

  // Selected asset outline — signal orange ring
  if (opts.selectedId != null) {
    ctx.save();
    ctx.strokeStyle = '#FF4D00';
    ctx.lineWidth = Math.max(2.2, S / 190);
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        if (grid[y * GRID + x] !== opts.selectedId) continue;
        ctx.strokeRect(x * cs + 2, y * cs + 2, cs - 4, cs - 4);
      }
    }
    ctx.restore();
  }

  // Hover cell indicator
  if (opts.hover) {
    ctx.fillStyle = 'rgba(255, 77, 0, 0.16)';
    ctx.fillRect(opts.hover.x * cs, opts.hover.y * cs, cs, cs);
    ctx.strokeStyle = '#FF4D00';
    ctx.lineWidth = Math.max(1.5, S / 280);
    ctx.strokeRect(opts.hover.x * cs + 1, opts.hover.y * cs + 1, cs - 2, cs - 2);
  }

  // Low-confidence cells from the capture review — amber wash + dashed outline
  if (opts.lowCells && opts.lowCells.length) {
    ctx.save();
    for (const idx of opts.lowCells) {
      if (!Number.isFinite(idx) || idx < 0 || idx >= GRID * GRID) continue;
      const lx = (idx % GRID) * cs;
      const ly = Math.floor(idx / GRID) * cs;
      ctx.fillStyle = 'rgba(255, 176, 32, 0.14)';
      ctx.fillRect(lx, ly, cs, cs);
    }
    ctx.strokeStyle = '#FFB020';
    ctx.lineWidth = Math.max(1.4, S / 300);
    ctx.setLineDash([Math.max(2, cs * 0.18), Math.max(2, cs * 0.14)]);
    for (const idx of opts.lowCells) {
      if (!Number.isFinite(idx) || idx < 0 || idx >= GRID * GRID) continue;
      const lx = (idx % GRID) * cs;
      const ly = Math.floor(idx / GRID) * cs;
      ctx.strokeRect(lx + 1.5, ly + 1.5, cs - 3, cs - 3);
    }
    ctx.restore();
  }

  // Sheet border
  ctx.strokeStyle = 'rgba(244, 242, 237, 0.24)';
  ctx.lineWidth = Math.max(1.5, S / 256);
  ctx.strokeRect(1, 1, S - 2, S - 2);
}
