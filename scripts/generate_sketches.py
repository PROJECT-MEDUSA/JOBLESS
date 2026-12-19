"""Render the sample sketch cards (what a real photo of the A4 card looks like).

Run:  .venv/Scripts/python.exe scripts/generate_sketches.py
Output: public/samples/sketch_{pet,cold,campus,judge}.png  (1260x1500 overhead phone photo:
            workbench + paper + markers + ruler + coffee ring + warm lamp light)
        templates/sketch-card-a4.svg  (printable blank A4 card)
        templates/sketch-card-a4.html (A4 print sheet)
        public/samples/card_{pet,cold,campus,judge}.png (flat scan of the hand-drawn sheet)

Design notes
  * The grid frame keeps the exact geometry the classifier expects:
    frame spans [PAD, PAD_TOP, PAD+FRAME, PAD_TOP+FRAME], cell = FRAME/16 = 49.25 px.
    The frame is hand-inked but stays centred on that boundary and is thick enough
    for the frame detector; the pencil grid lines are light graphite so they never
    read as ink.
  * Marker fills stay inside each cell (irregular edge inset >= ~1.8 px) with the
    same ink hues the HSV classifier was tuned on, so the read results do not change.
  * Everything is deterministic (fixed random seeds, no clock / OS randomness).
"""
from __future__ import annotations

import math
import os
import random
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLES = os.path.join(ROOT, "public", "samples")
TEMPLATES = os.path.join(ROOT, "templates")
os.makedirs(SAMPLES, exist_ok=True)
os.makedirs(TEMPLATES, exist_ok=True)

# 16x16 grids: '.' floor, '#' wall, 'r' red blob (bottleneck), 'c' cool blob (machine)
PET = [
    "..#..#..#..#....",
    "..#..#..#..#....",
    "................",
    "..rr....cc......",
    "..rr....cc......",
    "................",
    "................",
    "....#......#....",
    "....#......#....",
    "................",
    "..cc....cc......",
    "..cc....cc......",
    "................",
    "..#..#....#.....",
    "..#..#....#.....",
    "................",
]
COLD = [
    "..#..#..#.......",
    "..#..#..#.......",
    "................",
    "..rr........cc..",
    "..rr........cc..",
    "................",
    "##..............",
    "........cc......",
    "........cc......",
    "................",
    "..cc........cc..",
    "..cc........cc..",
    "................",
    "....#.....cc....",
    "....#.....cc....",
    "................",
]
CAMPUS = [
    "..#..#..#..#....",
    "..#..#..#..#....",
    "................",
    "..rr......cc....",
    "..rr......cc....",
    "................",
    "................",
    "......##..cc....",
    "......##..cc....",
    "................",
    "..cc........cc..",
    "..cc........cc..",
    "................",
    "..#..#....#.....",
    "..#..#....#.....",
    "................",
]

# The judge card: three blue machines + one red 2x2 bottleneck box drawn by
# the judge on a blank card. Four 2x2 blobs -> four machines, one of them red.
JUDGE = [
    "................",
    "................",
    "..cc......cc....",
    "..cc......cc....",
    "................",
    "................",
    "................",
    "......rr........",
    "......rr........",
    "................",
    "................",
    "..cc............",
    "..cc............",
    "................",
    "................",
    "................",
]

GRID_NAMES = {"pet": PET, "cold": COLD, "campus": CAMPUS, "judge": JUDGE}

CARD_W, CARD_H = 880, 1060
PAD = 46  # left/right margin of the grid frame, in px
PAD_TOP = 104  # top margin so the header sits clear of the frame
FRAME = CARD_W - 2 * PAD  # 788 px square frame

# Palette — warm cartridge paper, printed form ink, graphite, marker inks.
PAPER = (247, 244, 236)
PRINT_DARK = (44, 48, 58)
PRINT_MID = (86, 88, 90)
PRINT_LIGHT = (138, 138, 132)
RULE = (192, 191, 184)
INK = (26, 30, 42)
GRAPHITE = (94, 92, 86)
TEAL = (26, 118, 118)
RED = (218, 38, 46)
BLUE = (30, 98, 212)
WALL = (24, 25, 31)
ORANGE = (240, 92, 22)
PEN_BLUE = (28, 56, 150)
PEN_RED = (190, 36, 40)
PEN_BLACK = (26, 28, 38)


# ---------------------------------------------------------------------------
# Fonts
# ---------------------------------------------------------------------------

def _load(candidates, size):
    for name in candidates:
        for path in (name, os.path.join("C:\\Windows\\Fonts", name)):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def font(size: int, bold: bool = False):
    return _load(("bahnschrift.ttf", "SegUIVar.ttf", "arial.ttf"), size)


def sans(size: int, bold: bool = False):
    return _load(("SegUIVar.ttf", "segoeui.ttf", "arial.ttf"), size)


def mono(size: int, bold: bool = True):
    return _load(("consolab.ttf" if bold else "consola.ttf", "courbd.ttf"), size)


def tracked(draw: ImageDraw.ImageDraw, xy, text: str, fnt, fill, tracking: float = 0.0, anchor: str = "la"):
    """Draw text with letter-spacing (PIL has no tracking option)."""
    if tracking == 0:
        draw.text(xy, text, font=fnt, fill=fill, anchor=anchor)
        return
    x, y = xy
    widths = [draw.textlength(ch, font=fnt) for ch in text]
    total = sum(widths) + tracking * max(0, len(text) - 1)
    if anchor.startswith("r"):
        x -= total
    elif anchor.startswith("m"):
        x -= total / 2
    for ch, w in zip(text, widths):
        draw.text((x, y), ch, font=fnt, fill=fill, anchor="l" + anchor[1:])
        x += w + tracking


def text_w(draw: ImageDraw.ImageDraw, text: str, fnt, tracking: float = 0.0) -> float:
    w = sum(draw.textlength(ch, font=fnt) for ch in text)
    return w + tracking * max(0, len(text) - 1)


# ---------------------------------------------------------------------------
# Fast deterministic noise helpers (randbytes -> L image)
# ---------------------------------------------------------------------------

def noise_l(size, rng: random.Random, amp: float, blur: float = 0.0) -> Image.Image:
    """Deterministic uniform noise centred on 128 with std ~= amp."""
    w, h = max(1, int(size[0])), max(1, int(size[1]))
    raw = rng.randbytes(w * h)
    im = Image.frombytes("L", (w, h), raw)
    k = amp / 73.9
    im = im.point(lambda v: max(0, min(255, int(128 + (v - 128) * k))))
    if blur > 0:
        im = im.filter(ImageFilter.GaussianBlur(blur))
    return im


def add_grain(rgb: Image.Image, rng: random.Random, amp: float, blur: float = 0.0) -> Image.Image:
    n = noise_l(rgb.size, rng, amp, blur)
    return ImageChops.add(rgb, Image.merge("RGB", (n, n, n)), 1.0, -128)


# ---------------------------------------------------------------------------
# Paper, printed form elements
# ---------------------------------------------------------------------------

def paper_base(w: int, h: int, rng: random.Random) -> Image.Image:
    """Warm cartridge paper: low-freq mottle, fine tooth, fibres, a faint fold."""
    base = Image.new("RGB", (w, h), PAPER)
    # low-frequency warm/cool mottle (very subtle)
    low = noise_l((max(4, w // 12), max(4, h // 12)), rng, 58, blur=1.2).resize((w, h), Image.BICUBIC)
    warm = Image.new("RGB", (w, h), (240, 232, 214))
    cool = Image.new("RGB", (w, h), (252, 250, 245))
    mottle = Image.composite(warm, cool, low)
    img = Image.blend(base, mottle, 0.30)
    # fine tooth
    img = add_grain(img, rng, 8.5, blur=0.35)

    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # paper fibres
    for _ in range(320):
        x, y = rng.uniform(0, w), rng.uniform(0, h)
        L = rng.uniform(10, 44)
        ang = rng.uniform(-0.22, 0.22) + (math.pi / 2 if rng.random() < 0.12 else 0.0)
        bend = rng.uniform(-1.6, 1.6)
        mx, my = x + L * 0.5 * math.cos(ang) - bend * math.sin(ang), y + L * 0.5 * math.sin(ang) + bend * math.cos(ang)
        ex, ey = x + L * math.cos(ang), y + L * math.sin(ang)
        c = rng.choice([(255, 253, 246, 30), (226, 220, 206, 26), (238, 233, 222, 24), (206, 200, 186, 18)])
        d.line([(x, y), (mx, my), (ex, ey)], fill=c, width=1, joint="curve")
    # faint fold across the middle of the sheet
    fy = h * 0.512
    fold_pts = [(0, fy + 2.0 * math.sin(x * 0.006 + 0.4)) for x in range(0, w + 1, 14)]
    d.line(fold_pts, fill=(132, 124, 108, 36), width=1, joint="curve")
    d.line([(x, y - 1.4) for x, y in fold_pts], fill=(255, 253, 246, 46), width=1, joint="curve")
    # a couple of soft thumb smudges near the bottom-right corner
    for _ in range(3):
        sx, sy = rng.uniform(w * 0.55, w * 0.95), rng.uniform(h * 0.72, h * 0.97)
        r = rng.uniform(26, 60)
        d.ellipse([sx - r * 1.5, sy - r, sx + r * 1.5, sy + r], fill=(120, 108, 88, 9))
    layer = layer.filter(ImageFilter.GaussianBlur(0.6))
    img = img.convert("RGBA")
    img.alpha_composite(layer)
    return img.convert("RGB")


def brand_glyph(d: ImageDraw.ImageDraw, x: float, y: float, s: float):
    """Small printed Paper Twin mark: dark grid tile with an orange square."""
    d.rounded_rectangle([x, y, x + s, y + s], radius=s * 0.16, fill=(54, 58, 68))
    g = s * 0.62
    gx, gy = x + (s - g) / 2, y + (s - g) / 2
    step = g / 3
    lw = max(1, int(round(s * 0.05)))
    for i in range(4):
        d.line([(gx + i * step, gy), (gx + i * step, gy + g)], fill=(150, 154, 162), width=lw)
        d.line([(gx, gy + i * step), (gx + g, gy + i * step)], fill=(150, 154, 162), width=lw)
    d.rectangle([gx + step, gy + step, gx + 2 * step, gy + 2 * step], fill=ORANGE)


# ---------------------------------------------------------------------------
# Handwriting (per-glyph jitter, baseline wobble, pen/marker ink texture)
# ---------------------------------------------------------------------------

def _ink_finish(layer: Image.Image, rng: random.Random, bleed: float = 0.30) -> Image.Image:
    """Uneven ink flow + a soft bleed halo, like pen/marker on porous paper."""
    a = layer.getchannel("A")
    grain = noise_l(layer.size, rng, 52, blur=0.5).point(lambda v: max(0, min(255, int(212 + (v - 128) * 0.42))))
    layer.putalpha(ImageChops.multiply(a, grain))
    if bleed > 0:
        halo = layer.filter(ImageFilter.GaussianBlur(1.05))
        halo.putalpha(halo.getchannel("A").point(lambda v: int(v * bleed)))
        out = Image.new("RGBA", layer.size, (0, 0, 0, 0))
        out.alpha_composite(halo)
        out.alpha_composite(layer)
        return out
    return layer


def hand_write(img: Image.Image, xy, text: str, size: int, color, rng: random.Random,
               face: str = "segoepr.ttf", bold: int = 0, alpha: int = 232,
               jitter: float = 1.0, max_width: float | None = None,
               angle: float = 0.0, tracking: float = 0.0, bleed: float = 0.28,
               wobble: float = 1.0, spacing_jitter: float = 1.0):
    """Hand-lettered text: each glyph gets its own tiny rotation, baseline wobble,
    size/advance variation and ink density. `xy` is the left end of the baseline."""
    fnt = _load((face, "segoepr.ttf", "arial.ttf"), size)
    probe = ImageDraw.Draw(Image.new("RGBA", (8, 8)))
    advs = [probe.textlength(ch, font=fnt) + tracking for ch in text]
    total = sum(advs)
    if max_width and total > max_width:
        k = max_width / total
        size = max(8, int(size * k))
        fnt = _load((face, "segoepr.ttf", "arial.ttf"), size)
        advs = [probe.textlength(ch, font=fnt) + tracking for ch in text]
        total = sum(advs)
    pad = int(size * 0.95)
    W = int(total) + 2 * pad + 4
    H = int(size * 2.0) + 2 * pad
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    base_y = pad + int(size * 1.12)
    x = float(pad)
    ph = rng.uniform(0, 6.28)
    fq = rng.uniform(0.8, 1.5)
    n_vis = max(1, len(text) - 1)
    for i, ch in enumerate(text):
        adv = advs[i]
        if ch == " ":
            x += adv + rng.uniform(-0.10, 0.10) * size * jitter
            continue
        gw = int(adv) + int(size * 1.0) + 4
        gh = int(size * 1.9)
        tile = Image.new("RGBA", (gw, gh), (0, 0, 0, 0))
        td = ImageDraw.Draw(tile)
        tx = int(size * 0.5)
        ty = int(size * 1.35)
        a = int(max(0, min(255, alpha + rng.randint(-12, 12))))
        td.text((tx, ty), ch, font=fnt, fill=color + (a,), anchor="ls",
                stroke_width=bold, stroke_fill=color + (a,))
        rot = rng.uniform(-3.4, 3.4) * jitter
        if abs(rot) > 0.2:
            tile = tile.rotate(rot, resample=Image.BICUBIC, expand=False, center=(tx, ty))
        t = i / n_vis
        wob = math.sin(2 * math.pi * (fq * t + ph)) * 1.15 * wobble + rng.uniform(-0.7, 0.7) * jitter
        sc = 1.0 + rng.uniform(-0.045, 0.045) * jitter
        if abs(sc - 1.0) > 0.008:
            tile = tile.resize((int(gw * sc), int(gh * sc)), Image.BICUBIC)
            ox = x - tx * sc
            oy = base_y + wob - ty * sc
        else:
            ox = x - tx
            oy = base_y + wob - ty
        layer.alpha_composite(tile, (int(round(ox)), int(round(oy))))
        x += adv * (1.0 + rng.uniform(-0.035, 0.035) * jitter * spacing_jitter) + rng.uniform(-0.45, 0.45) * jitter
    layer = _ink_finish(layer, rng, bleed=bleed)
    if abs(angle) > 0.05:
        rot_layer = layer.rotate(angle, resample=Image.BICUBIC, expand=True)
        px = xy[0] - pad - (rot_layer.width - W) / 2.0
        py = xy[1] - base_y - (rot_layer.height - H) / 2.0
        img.alpha_composite(rot_layer, (int(round(px)), int(round(py))))
    else:
        img.alpha_composite(layer, (int(round(xy[0] - pad)), int(round(xy[1] - base_y))))


def hand_underline(img: Image.Image, x0: float, x1: float, y: float, color, rng: random.Random,
                   width: int = 2, alpha: int = 170, wobble: float = 1.6):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    l1 = Image.new("RGBA", img.size, (0, 0, 0, 0))
    l2 = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d1 = ImageDraw.Draw(l1)
    d2 = ImageDraw.Draw(l2)
    n = max(4, int((x1 - x0) / 18))
    ph = rng.uniform(0, 6.28)
    pts = []
    for i in range(n + 1):
        t = i / n
        pts.append((x0 + (x1 - x0) * t,
                    y + wobble * math.sin(2 * math.pi * (1.3 * t + ph)) + rng.uniform(-0.5, 0.5)
                    - 1.4 * math.sin(t * math.pi)))
    d1.line(pts, fill=color + (alpha,), width=width, joint="curve")
    # second lighter pass, slightly offset
    pts2 = [(px + rng.uniform(-1, 1), py + rng.uniform(1.2, 2.6)) for px, py in pts]
    d2.line(pts2, fill=color + (int(alpha * 0.5),), width=max(1, width - 1), joint="curve")
    layer.alpha_composite(l1)
    layer.alpha_composite(l2)
    img.alpha_composite(layer)


def hand_arrow(img: Image.Image, pts, color, rng: random.Random, width: int = 2, alpha: int = 190):
    """A quick pen arrow along pts with a wobbly head."""
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    wobbly = []
    for i in range(len(pts) - 1):
        (ax, ay), (bx, by) = pts[i], pts[i + 1]
        L = math.hypot(bx - ax, by - ay)
        n = max(2, int(L / 16))
        nx, ny = -(by - ay) / max(1e-6, L), (bx - ax) / max(1e-6, L)
        for k in range(n):
            t = k / n
            off = rng.uniform(-1.2, 1.2) + 1.2 * math.sin(t * 5 + i)
            wobbly.append((ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + ny * off))
    wobbly.append(pts[-1])
    d.line(wobbly, fill=color + (alpha,), width=width, joint="curve")
    ex, ey = pts[-1]
    px, py = pts[-2]
    ang = math.atan2(ey - py, ex - px)
    for da in (2.6, -2.6):
        hx = ex + 13 * math.cos(ang + da) + rng.uniform(-1, 1)
        hy = ey + 13 * math.sin(ang + da) + rng.uniform(-1, 1)
        d.line([(ex, ey), (hx, hy)], fill=color + (alpha,), width=width, joint="curve")
    img.alpha_composite(layer)


# ---------------------------------------------------------------------------
# Hand-ruled grid (pencil) and hand-inked frame (marker)
# ---------------------------------------------------------------------------

def _side_pts(a, b, rng: random.Random, amp: float, step: float = 9.0, ext0: float = 0.0, ext1: float = 0.0,
              end_taper: float = 0.35):
    ax, ay = a
    bx, by = b
    L = math.hypot(bx - ax, by - ay)
    if L < 1e-6:
        return [a, b]
    ux, uy = (bx - ax) / L, (by - ay) / L
    nx, ny = -uy, ux
    n = max(3, int(L / step))
    f1 = rng.uniform(0.45, 1.05)
    p1 = rng.uniform(0, 6.28)
    f2 = rng.uniform(1.6, 3.0)
    p2 = rng.uniform(0, 6.28)
    a1 = amp * rng.uniform(0.55, 0.95)
    a2 = amp * rng.uniform(0.18, 0.42)
    pts = []
    for i in range(n + 1):
        t = i / n
        s = -ext0 + t * (L + ext0 + ext1)
        off = a1 * math.sin(2 * math.pi * (f1 * t + p1)) + a2 * math.sin(2 * math.pi * (f2 * t + p2))
        off += rng.uniform(-0.28, 0.28) * amp
        if i == 0 or i == n:
            off *= end_taper
        pts.append((ax + ux * s + nx * off, ay + uy * s + ny * off))
    return pts


def _closed_rect(x0, y0, x1, y1, rng: random.Random, amp: float = 1.5, step: float = 9.0, cj: float = 0.8):
    c = [(x0 + rng.uniform(-cj, cj), y0 + rng.uniform(-cj, cj)),
         (x1 + rng.uniform(-cj, cj), y0 + rng.uniform(-cj, cj)),
         (x1 + rng.uniform(-cj, cj), y1 + rng.uniform(-cj, cj)),
         (x0 + rng.uniform(-cj, cj), y1 + rng.uniform(-cj, cj))]
    pts = []
    for k in range(4):
        seg = _side_pts(c[k], c[(k + 1) % 4], rng, amp, step, end_taper=0.6)
        if k > 0:
            seg = seg[1:]
        pts.extend(seg)
    return pts


def draw_hand_grid(img: Image.Image, gx0: float, gy0: float, frame: float, cell: float, rng: random.Random):
    """Pencil-ruled 16x16 grid: wobbly graphite lines with pressure variation,
    slight overshoot at the frame, and occasional double strokes. Kept light so
    the classifier never mistakes a grid line for ink."""
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for i in range(1, 16):
        for horiz in (True, False):
            if horiz:
                a = (gx0, gy0 + i * cell)
                b = (gx0 + frame, gy0 + i * cell)
            else:
                a = (gx0 + i * cell, gy0)
                b = (gx0 + i * cell, gy0 + frame)
            passes = 2 if rng.random() < 0.8 else 1
            for p in range(passes):
                pl = Image.new("RGBA", img.size, (0, 0, 0, 0))
                pd = ImageDraw.Draw(pl)
                amp = rng.uniform(1.5, 2.4) if p == 0 else rng.uniform(2.0, 3.0)
                ext0 = rng.uniform(0.0, 3.6)
                ext1 = rng.uniform(0.0, 3.6)
                pts = _side_pts(a, b, rng, amp, step=11.0, ext0=ext0, ext1=ext1, end_taper=0.45)
                base_a = rng.uniform(126, 160) if p == 0 else rng.uniform(56, 84)
                w = rng.choice([2, 2, 1]) if p == 0 else 1
                # segment-by-segment so pressure varies along the stroke
                for k in range(len(pts) - 1):
                    t = k / max(1, len(pts) - 2)
                    pr = 0.80 + 0.20 * math.sin(2 * math.pi * (1.4 * t + i * 0.7)) + rng.uniform(-0.07, 0.07)
                    if rng.random() < 0.07:
                        pr *= 0.58
                    al = int(max(30, min(185, base_a * pr)))
                    gc = (GRAPHITE[0] + rng.randint(-5, 5), GRAPHITE[1] + rng.randint(-5, 5), GRAPHITE[2] + rng.randint(-5, 5))
                    pd.line([pts[k], pts[k + 1]], fill=gc + (al,), width=w)
                    if w == 2:
                        # rounded joint dot
                        pd.ellipse([pts[k][0] - 1, pts[k][1] - 1, pts[k][0] + 1, pts[k][1] + 1], fill=gc + (al,))
                layer.alpha_composite(pl)
    # pencil grain: break the ink up a little (kept mostly opaque so lines stay readable)
    a = layer.getchannel("A")
    grain = noise_l(layer.size, rng, 54, blur=0.4).point(lambda v: max(0, min(255, int(226 + (v - 128) * 0.40))))
    layer.putalpha(ImageChops.multiply(a, grain))
    layer = layer.filter(ImageFilter.GaussianBlur(0.22))
    img.alpha_composite(layer)


def draw_hand_frame(img: Image.Image, gx0: float, gy0: float, frame: float, rng: random.Random):
    """Thick black marker frame, hand-drawn over the pencil grid: wobbly centreline
    that stays on the exact grid boundary, uneven pressure, slight corner overshoot."""
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    c = [(gx0, gy0), (gx0 + frame, gy0), (gx0 + frame, gy0 + frame), (gx0, gy0 + frame)]
    base_col = (22, 25, 34)
    for k in range(4):
        a = c[k]
        b = c[(k + 1) % 4]
        # pass 1: main thick stroke, wobble kept small (<= ~1.3 px) so the frame stays detectable
        pl = Image.new("RGBA", img.size, (0, 0, 0, 0))
        pd = ImageDraw.Draw(pl)
        pts = _side_pts(a, b, rng, amp=1.15, step=14.0, ext0=3.0, ext1=3.0, end_taper=0.5)
        for j in range(len(pts) - 1):
            t = j / max(1, len(pts) - 2)
            pr = 0.88 + 0.12 * math.sin(2 * math.pi * (1.1 * t + k * 0.9)) + rng.uniform(-0.04, 0.04)
            al = int(max(195, min(252, 240 * pr)))
            col = tuple(max(0, min(255, ch + rng.randint(-4, 4))) for ch in base_col)
            pd.line([pts[j], pts[j + 1]], fill=col + (al,), width=rng.choice([7, 7, 8]))
        layer.alpha_composite(pl)
        # pass 2: thinner second stroke with its own wobble, slightly inside/outside
        pl2 = Image.new("RGBA", img.size, (0, 0, 0, 0))
        pd2 = ImageDraw.Draw(pl2)
        pts2 = _side_pts(a, b, rng, amp=1.35, step=12.0, ext0=rng.uniform(0, 4), ext1=rng.uniform(0, 4), end_taper=0.5)
        for j in range(len(pts2) - 1):
            al = rng.randint(130, 190)
            pd2.line([pts2[j], pts2[j + 1]], fill=(16, 18, 26, al), width=rng.choice([3, 4]))
        layer.alpha_composite(pl2)
    # ink texture (dry marker streaks, kept dark so the frame stays solid)
    a = layer.getchannel("A")
    grain = noise_l(layer.size, rng, 36, blur=0.5).point(lambda v: max(0, min(255, int(242 + (v - 128) * 0.22))))
    layer.putalpha(ImageChops.multiply(a, grain))
    img.alpha_composite(layer)


# ---------------------------------------------------------------------------
# Marker blobs (machines: red/blue, and walls: black)
# ---------------------------------------------------------------------------

def _components(grid, chars: str):
    """4-connected components of cells whose character is in `chars`."""
    seen = set()
    comps = []
    for gy in range(16):
        for gx in range(16):
            if grid[gy][gx] in chars and (gx, gy) not in seen:
                stack = [(gx, gy)]
                seen.add((gx, gy))
                comp = []
                while stack:
                    x, y = stack.pop()
                    comp.append((x, y))
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < 16 and 0 <= ny < 16 and grid[ny][nx] in chars and (nx, ny) not in seen:
                            seen.add((nx, ny))
                            stack.append((nx, ny))
                comps.append(comp)
    return comps


def _comp_bounds(comp, gx0: float, gy0: float, cell: float):
    xs = [c[0] for c in comp]
    ys = [c[1] for c in comp]
    return (gx0 + min(xs) * cell, gy0 + min(ys) * cell,
            gx0 + (max(xs) + 1) * cell, gy0 + (max(ys) + 1) * cell)


def draw_marker_blob(img: Image.Image, comp, color, gx0: float, gy0: float, cell: float,
                     rng: random.Random, is_wall: bool = False):
    """One machine / wall block drawn with a real chisel marker: irregular painted
    edge, overlapping zigzag fill strokes, ink pooling at the edge, dry streaks,
    a hand-drawn outline with corner overshoot, and a faint bleed halo."""
    bx0, by0, bx1, by1 = _comp_bounds(comp, gx0, gy0, cell)
    pad = 18
    ox = int(math.floor(bx0)) - pad
    oy = int(math.floor(by0)) - pad
    W = int(math.ceil(bx1)) + pad - ox
    H = int(math.ceil(by1)) + pad - oy

    # local rect: inset ~3.4 px from the cell boundary, with hand wobble (>= ~1.4 px inset always)
    inset = 3.4 if not is_wall else 3.2
    x0 = bx0 + inset - ox
    y0 = by0 + inset - oy
    x1 = bx1 - inset - ox
    y1 = by1 - inset - oy
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    bw, bh = x1 - x0, y1 - y0

    # --- painted mask: wobbly polygon, soft edge
    mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(mask)
    md.polygon(_closed_rect(x0, y0, x1, y1, rng, amp=1.25, step=11.0, cj=1.0), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(0.9))

    # --- fill strokes (one or two overlapping passes at different angles)
    ink = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if is_wall:
        # walls: back-and-forth marker passes, mostly upright for tall blocks, across for wide ones
        if bh > bw * 1.25:
            base_ang = rng.uniform(-78, -68)
        elif bw > bh * 1.25:
            base_ang = rng.uniform(-22, -12)
        else:
            base_ang = rng.uniform(-64, -52)
    else:
        base_ang = rng.choice([-64, -58, -54, -68, 118, 124]) + rng.uniform(-4, 4)
    diag = math.hypot(bw, bh)
    pass_angles = [base_ang]
    if rng.random() < 0.7:
        pass_angles.append(base_ang + rng.choice([-1, 1]) * rng.uniform(42, 68))
    for pi, ang_deg in enumerate(pass_angles):
        pl = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        pd = ImageDraw.Draw(pl)
        ang = math.radians(ang_deg)
        ux, uy = math.cos(ang), math.sin(ang)
        vx, vy = -uy, ux
        proj = [((px - cx) * vx + (py - cy) * vy) for px in (x0, x1) for py in (y0, y1)]
        vmin, vmax = min(proj) - 4.0, max(proj) + 4.0
        step = (rng.uniform(9.2, 11.0) if not is_wall else rng.uniform(8.2, 9.8)) * (1.0 if pi == 0 else 1.35)
        t = vmin
        while t <= vmax:
            w = int(rng.uniform(11.0, 14.5) if not is_wall else rng.uniform(11.0, 13.5))
            delta = rng.randint(-12, 10) if not is_wall else rng.randint(-5, 5)
            col = tuple(max(0, min(255, ch + delta)) for ch in color)
            if pi == 0:
                al = rng.randint(196, 242) if not is_wall else rng.randint(216, 248)
            else:
                al = rng.randint(92, 138) if not is_wall else rng.randint(96, 140)
            L = diag * 0.5 + 14
            bend = rng.uniform(-2.2, 2.2)
            p0 = (cx + vx * t - ux * L, cy + vy * t - uy * L)
            pm = (cx + vx * (t + bend) + rng.uniform(-0.8, 0.8), cy + vy * (t + bend) + rng.uniform(-0.8, 0.8))
            p1 = (cx + vx * t + ux * L, cy + vy * t + uy * L)
            pd.line([p0, pm, p1], fill=col + (al,), width=w, joint="curve")
            t += step + rng.uniform(-0.8, 0.8)
        ink.alpha_composite(pl)

    # a couple of subtle dry streaks + darker double-pass strokes along the first pass direction
    ux, uy = math.cos(math.radians(base_ang)), math.sin(math.radians(base_ang))
    dry = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dry)
    for _ in range(rng.randint(1, 2) if not is_wall else 1):
        sx, sy = cx + rng.uniform(-bw * 0.34, bw * 0.34), cy + rng.uniform(-bh * 0.34, bh * 0.34)
        L = rng.uniform(0.12, 0.30) * diag
        light = tuple(min(255, int(c + (250 - c) * 0.26)) for c in color)
        dd.line([(sx - ux * L, sy - uy * L), (sx + ux * L, sy + uy * L)],
                fill=light + (rng.randint(30, 56),), width=1)
    ink.alpha_composite(dry)
    dbl = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    db = ImageDraw.Draw(dbl)
    for _ in range(rng.randint(2, 3)):
        sx, sy = cx + rng.uniform(-bw * 0.38, bw * 0.38), cy + rng.uniform(-bh * 0.38, bh * 0.38)
        L = rng.uniform(0.16, 0.34) * diag
        dark = tuple(int(c * 0.76) for c in color) if not is_wall else (8, 9, 12)
        db.line([(sx - ux * L, sy - uy * L), (sx + ux * L, sy + uy * L)],
                fill=dark + (rng.randint(58, 100),), width=rng.choice([5, 6, 7]))
    ink.alpha_composite(dbl)

    # ink pooling: darker band just inside the painted edge
    inner = mask.filter(ImageFilter.MinFilter(7))
    edge = ImageChops.subtract(mask, inner).filter(ImageFilter.GaussianBlur(0.8))
    pool_col = tuple(int(c * 0.72) for c in color) if not is_wall else (8, 9, 12)
    pool = Image.new("RGBA", (W, H), pool_col + (0,))
    pool.putalpha(edge.point(lambda v: int(v * 0.58)))
    ink.alpha_composite(pool)

    # clip fill to painted mask
    ink.putalpha(ImageChops.multiply(ink.getchannel("A"), mask))

    # --- bleed halo: faint ink creeping into the paper fibres just outside the edge
    halo_mask = Image.new("L", (W, H), 0)
    hd = ImageDraw.Draw(halo_mask)
    g = 2.0
    hd.polygon(_closed_rect(x0 - g, y0 - g, x1 + g, y1 + g, rng, amp=1.7, step=10.0, cj=1.0), fill=255)
    halo_mask = halo_mask.filter(ImageFilter.GaussianBlur(2.4))
    halo = Image.new("RGBA", (W, H), color + (0,))
    halo.putalpha(halo_mask.point(lambda v: int(v * 0.20)))
    img.alpha_composite(halo, (ox, oy))
    img.alpha_composite(ink, (ox, oy))

    # --- hand-drawn outline: wobbly box strokes with corner overshoot, drawn over the fill
    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dark = tuple(int(c * 0.72) for c in color) if not is_wall else (11, 12, 16)
    oi = 3.2  # outline centre inset from the cell boundary
    oc = [(bx0 + oi - ox, by0 + oi - oy), (bx1 - oi - ox, by0 + oi - oy),
          (bx1 - oi - ox, by1 - oi - oy), (bx0 + oi - ox, by1 - oi - oy)]
    ol1 = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od1 = ImageDraw.Draw(ol1)
    ol2 = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od2 = ImageDraw.Draw(ol2)
    for k in range(4):
        a = oc[k]
        b = oc[(k + 1) % 4]
        pts = _side_pts(a, b, rng, amp=1.25, step=8.0, ext0=rng.uniform(1.2, 3.8), ext1=rng.uniform(1.2, 3.8), end_taper=0.5)
        od1.line(pts, fill=dark + (rng.randint(212, 244),), width=rng.choice([4, 4, 5]), joint="curve")
        pts2 = _side_pts(a, b, rng, amp=1.45, step=8.0, ext0=rng.uniform(0.0, 2.4), ext1=rng.uniform(0.0, 2.4), end_taper=0.5)
        od2.line(pts2, fill=dark + (rng.randint(90, 140),), width=rng.choice([2, 3]), joint="curve")
    out.alpha_composite(ol1)
    out.alpha_composite(ol2)
    out = _ink_finish(out, rng, bleed=0.22)
    img.alpha_composite(out, (ox, oy))


# ---------------------------------------------------------------------------
# Card render (the hand-drawn sheet itself, 880 x 1060)
# ---------------------------------------------------------------------------

def render_card(kind: str, title: str, legend: str) -> Image.Image:
    """Draw the sheet in the same coordinate space as the classifier's 16x16 grid:
    the frame spans exactly [PAD, PAD_TOP, PAD+FRAME, PAD_TOP+FRAME] and each cell
    is FRAME/16 = 49.25 px. Light printed form + pencil grid + marker work + pen."""
    rng = random.Random(sum(ord(c) for c in kind) * 7 + 11)
    img = paper_base(CARD_W, CARD_H, rng).convert("RGBA")
    d = ImageDraw.Draw(img, "RGBA")
    cell = FRAME / 16.0
    gx0, gy0 = PAD, PAD_TOP

    # ---- printed form header (small, light, form-like — not app chrome)
    brand_glyph(d, PAD, 12, 14)
    f_small = mono(7.4, False)
    tracked(d, (PAD + 19, 20.2), "PAPER TWIN", f_small, PRINT_DARK, tracking=2.0, anchor="lm")
    w1 = text_w(d, "PAPER TWIN", f_small, 2.0)
    d.line([(PAD + 19 + w1 + 8, 14.8), (PAD + 19 + w1 + 8, 25.4)], fill=RULE, width=1)
    tracked(d, (PAD + 19 + w1 + 15, 20.2), "FLOOR SKETCH CARD", f_small, PRINT_MID, tracking=1.7, anchor="lm")
    tracked(d, (CARD_W - PAD, 20.2), "16 × 16  ·  1 CELL = 1 TILE", mono(6.8, False), PRINT_LIGHT, tracking=0.7, anchor="rm")
    d.line([(PAD, 29), (CARD_W - PAD, 29)], fill=RULE, width=1)

    # ---- printed form fields with write-on lines
    tracked(d, (PAD, 60), "SITE / LINE", mono(6.8, False), PRINT_MID, tracking=0.9, anchor="ls")
    d.line([(PAD + 62, 68), (CARD_W - 178, 68)], fill=RULE, width=1)
    tracked(d, (CARD_W - 166, 44), "DATE", mono(6.8, False), PRINT_MID, tracking=0.9, anchor="ls")
    d.line([(CARD_W - 168, 68), (CARD_W - 88, 68)], fill=RULE, width=1)
    tracked(d, (CARD_W - 78, 44), "SHIFT", mono(6.8, False), PRINT_MID, tracking=0.9, anchor="ls")
    d.line([(CARD_W - 80, 68), (CARD_W - PAD, 68)], fill=RULE, width=1)

    # ---- tiny printed column / row coordinates (outside the frame)
    for i in range(16):
        cx = gx0 + (i + 0.5) * cell
        d.text((cx, gy0 - 9), str(i + 1), font=mono(6.5, False), fill=(176, 176, 170), anchor="mm")
        cy = gy0 + (i + 0.5) * cell
        d.text((gx0 - 11, cy), str(i + 1), font=mono(6.5, False), fill=(176, 176, 170), anchor="mm")

    # ---- printed registration ticks at the frame corners (small, grey)
    tick, off = 10, 12
    for cx, sx in ((gx0 - 3, -1), (gx0 + FRAME + 3, 1)):
        for cy, sy in ((gy0 - 3, -1), (gy0 + FRAME + 3, 1)):
            d.line([(cx + sx * off, cy), (cx + sx * (off + tick), cy)], fill=(108, 110, 112), width=2)
            d.line([(cx, cy + sy * off), (cx, cy + sy * (off + tick))], fill=(108, 110, 112), width=2)

    # ---- hand-ruled pencil grid + hand-inked black frame
    draw_hand_grid(img, gx0, gy0, FRAME, cell, rng)
    draw_hand_frame(img, gx0, gy0, FRAME, rng)

    # ---- hand-drawn marker work: walls first, then machines
    grid = GRID_NAMES[kind]
    for comp in _components(grid, "#"):
        draw_marker_blob(img, comp, WALL, gx0, gy0, cell, rng, is_wall=True)
    for comp in _components(grid, "c"):
        draw_marker_blob(img, comp, BLUE, gx0, gy0, cell, rng)
    for comp in _components(grid, "r"):
        draw_marker_blob(img, comp, RED, gx0, gy0, cell, rng)

    # ---- handwriting: title in black marker, date/shift in blue ballpoint
    title_disp = title.replace("·", "-")
    hand_write(img, (PAD + 68, 64), title_disp, 25, PEN_BLACK, rng, face="segoeprb.ttf", bold=1,
               alpha=236, jitter=1.0, max_width=(CARD_W - 184) - (PAD + 68), angle=0.0, bleed=0.30, wobble=1.0)
    hand_write(img, (CARD_W - 162, 64), "19/12", 21, PEN_BLUE, rng, face="segoepr.ttf", bold=0,
               alpha=224, jitter=0.9, max_width=68, angle=0.0, bleed=0.22)
    hand_write(img, (CARD_W - 62, 64), "1", 22, PEN_BLUE, rng, face="segoepr.ttf", bold=0,
               alpha=226, jitter=0.6, angle=0.0, bleed=0.22)

    # ---- printed footer: legend, one-line how-to, sign-off block
    fy = gy0 + FRAME + 14  # 906
    d.line([(PAD, fy), (CARD_W - PAD, fy)], fill=RULE, width=1)
    ly = fy + 12
    lx = PAD
    chips = [("WALL · BLACK PEN", WALL), ("BOTTLENECK · RED MARKER", RED), ("MACHINE · BLUE MARKER", BLUE)]
    for label, col in chips:
        d.rounded_rectangle([lx, ly, lx + 10, ly + 10], radius=1.5, fill=col)
        tracked(d, (lx + 15, ly + 5.2), label, mono(6.9, False), PRINT_MID, tracking=0.7, anchor="lm")
        lx += 15 + text_w(d, label, mono(6.9, False), 0.7) + 18
    d.text((PAD, fy + 40), "Photo or scan the whole card, then drag the 4 corner handles onto the frame.",
           font=sans(9.4), fill=PRINT_MID)

    # red-pen supervisor scribble on the right
    notes = {"pet": "temp on M1 high!", "cold": "comp 2 noisy?", "campus": "AC after 10pm?", "judge": "3 blue + 1 red box"}
    if notes.get(kind):
        nx = CARD_W - PAD - 200
        hand_write(img, (nx, fy + 30), notes[kind], 19, PEN_RED, rng, face="segoepr.ttf", bold=0,
                   alpha=218, jitter=1.0, max_width=200, angle=-1.6, bleed=0.24)
        hand_underline(img, nx - 2, nx + min(188, 8.6 * len(notes[kind]) + 16), fy + 36, PEN_RED, rng, width=1, alpha=150)
        hand_arrow(img, [(nx + 74, fy + 2), (nx + 60, fy - 14), (CARD_W - PAD - 62, fy - 22)], PEN_RED, rng, width=1, alpha=140)

    # sign-off block
    sy = fy + 74
    tracked(d, (PAD, sy + 9), "DRAWN BY", mono(6.6, False), PRINT_LIGHT, tracking=0.8, anchor="ls")
    d.line([(PAD, sy + 30), (PAD + 190, sy + 30)], fill=RULE, width=1)
    tracked(d, (PAD + 230, sy + 9), "CHECKED BY", mono(6.6, False), PRINT_LIGHT, tracking=0.8, anchor="ls")
    d.line([(PAD + 230, sy + 30), (PAD + 420, sy + 30)], fill=RULE, width=1)
    names = {"pet": ("S. Rai", "R. K."), "cold": ("A. Thapa", "R. K."), "campus": ("M. Gurung", "S. Rai"), "judge": ("Judge", "-")}
    who1, who2 = names.get(kind, ("S. Rai", "R. K."))
    hand_write(img, (PAD + 18, sy + 25), who1, 20, PEN_BLUE, rng, face="segoesc.ttf", bold=0, alpha=222,
               jitter=0.8, angle=-1.2, bleed=0.20)
    if who2 != "-":
        hand_write(img, (PAD + 250, sy + 25), who2, 20, PEN_BLUE, rng, face="segoesc.ttf", bold=0, alpha=222,
                   jitter=0.8, angle=-0.8, bleed=0.20)
    tracked(d, (CARD_W - PAD, sy + 12), "PT-" + kind.upper() + "-01  ·  REV 2.1  ·  SHEET 1 / 1", mono(6.6, False),
            PRINT_LIGHT, tracking=0.6, anchor="rs")
    tracked(d, (CARD_W - PAD, sy + 25), "PAPER TWIN · FLOOR SKETCH CARD · OFFLINE", mono(6.6, False),
            PRINT_LIGHT, tracking=0.6, anchor="rs")
    return img.convert("RGB")


# ---------------------------------------------------------------------------
# Desk + props for the overhead phone photo
# ---------------------------------------------------------------------------

def _radial(size, cx, cy, radius, invert=False, power=1.7):
    """Low-res radial gradient mask, resized up (fast, smooth)."""
    w, h = size
    lw, lh = max(2, w // 6), max(2, h // 6)
    m = Image.new("L", (lw, lh), 0)
    px = m.load()
    r = radius / 6.0
    ccx, ccy = cx / 6.0, cy / 6.0
    for y in range(lh):
        dy = y - ccy
        for x in range(lw):
            d = math.hypot(x - ccx, dy) / r
            v = 0.0 if d >= 1 else (1 - d) ** power
            if invert:
                v = 1 - v
            px[x, y] = int(max(0, min(1, v)) * 255)
    return m.resize((w, h), Image.BICUBIC)


def _desk(bw: int, bh: int, rng: random.Random) -> Image.Image:
    """Dark walnut workbench: broad tonal planks, wavy grain streaks, knots, speckle."""
    desk = Image.new("RGB", (bw, bh), (54, 40, 30))
    d = ImageDraw.Draw(desk)
    for y in range(0, bh, 2):
        t = y / bh
        v = 1.0 + 0.10 * math.sin(y * 0.004 + 0.7) + 0.06 * math.sin(y * 0.013 + 2.1) - 0.10 * t
        d.rectangle([0, y, bw, y + 2], fill=(int(58 * v), int(42 * v), int(31 * v)))
    # plank seams
    for py in (bh * 0.33, bh * 0.68):
        d.line([(0, py), (bw, py + 4)], fill=(26, 18, 13), width=3)
        d.line([(0, py + 4), (bw, py + 8)], fill=(74, 55, 42), width=1)
    # wood grain: long wavy streaks
    for _ in range(1100):
        y0 = rng.uniform(0, bh)
        x0 = rng.uniform(-200, bw)
        L = rng.uniform(100, 700)
        amp = rng.uniform(0.5, 3.6)
        ph = rng.uniform(0, 6.28)
        f = rng.uniform(0.0012, 0.0042)
        delta = rng.randint(7, 17) * (-1 if rng.random() < 0.58 else 1)
        col = (max(0, min(255, 58 + delta)), max(0, min(255, 42 + int(delta * 0.8))), max(0, min(255, 31 + int(delta * 0.6))))
        pts = []
        steps = int(L / 22) + 1
        for i in range(steps + 1):
            xx = x0 + i * 22
            pts.append((xx, y0 + amp * math.sin(xx * f * 6.28 + ph)))
        d.line(pts, fill=col, width=rng.choice([1, 1, 1, 2]), joint="curve")
    # knots
    for _ in range(3):
        kx, ky = rng.uniform(0, bw), rng.uniform(0, bh)
        for rr in range(20, 5, -4):
            d.ellipse([kx - rr * 2.4, ky - rr, kx + rr * 2.4, ky + rr], outline=(36, 25, 18), width=2)
    # fine speckle
    desk = add_grain(desk, rng, 5.5, blur=0.3)
    return desk


def _marker_pen(color, dark_color, length: int, width: int, body=(228, 226, 220)) -> Image.Image:
    """A chisel-tip marker lying horizontally (cap on the left), RGBA."""
    pad = 6
    W, H = length + 2 * pad, width + 2 * pad
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x0, y0 = pad, pad
    x1, y1 = pad + length, pad + width
    cy = (y0 + y1) / 2.0
    cap_len = int(width * 2.5)
    # barrel (rounded)
    d.rounded_rectangle([x0 + cap_len - 4, y0 + 2, x1, y1 - 2], radius=width * 0.32, fill=body + (255,),
                        outline=(40, 40, 44, 150), width=1)
    # barrel shading: lighter top band, darker bottom band
    d.rounded_rectangle([x0 + cap_len, y0 + 4, x1 - 3, y0 + width * 0.32], radius=3, fill=(255, 255, 252, 130))
    d.rounded_rectangle([x0 + cap_len, y1 - width * 0.30, x1 - 4, y1 - 4], radius=3, fill=(120, 118, 112, 70))
    # label: color band + pale label with text lines
    band_x = x0 + cap_len + 10
    d.rectangle([band_x, y0 + 3, band_x + 12, y1 - 3], fill=color + (245,))
    lab_x = band_x + 18
    lab_w = int(length * 0.42)
    d.rounded_rectangle([lab_x, y0 + 6, lab_x + lab_w, y1 - 6], radius=2, fill=(246, 244, 236, 235))
    for i in range(4):
        yy = y0 + 10 + i * (width - 20) / 3.2
        d.line([(lab_x + 6, yy), (lab_x + lab_w - rng_len(i, lab_w), yy)], fill=(70, 70, 76, 150), width=2)
    d.rectangle([lab_x + 6, y0 + width * 0.62, lab_x + 6 + 26, y0 + width * 0.62 + 5], fill=color + (230,))
    # cap: colored, slightly wider than barrel, with a clip and end plug
    d.rounded_rectangle([x0, y0 - 1, x0 + cap_len, y1 + 1], radius=width * 0.34, fill=color + (255,),
                        outline=dark_color + (220,), width=1)
    d.rounded_rectangle([x0 + 4, y0 + 3, x0 + cap_len - 6, y0 + width * 0.30], radius=4, fill=(255, 255, 255, 60))
    d.rounded_rectangle([x0 + 3, y1 - width * 0.28, x0 + cap_len - 4, y1 - 3], radius=4, fill=dark_color + (90,))
    # clip along the top of the cap
    d.rounded_rectangle([x0 + 8, y0 - 1, x0 + cap_len - 10, y0 + 4], radius=2, fill=dark_color + (235,))
    # seam between cap and barrel
    d.line([(x0 + cap_len, y0), (x0 + cap_len, y1)], fill=dark_color + (200,), width=2)
    # highlight along the whole pen
    d.line([(x0 + cap_len + 6, y0 + width * 0.26), (x1 - 10, y0 + width * 0.26)], fill=(255, 255, 255, 70), width=2)
    return im


def rng_len(i, lab_w):
    return [18, 26, 12, 20][i % 4]


def _ruler(length: int, width: int, rng: random.Random) -> Image.Image:
    """A brushed-steel ruler lying horizontally, RGBA."""
    pad = 4
    W, H = length + 2 * pad, width + 2 * pad
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x0, y0, x1, y1 = pad, pad, pad + length, pad + width
    d.rounded_rectangle([x0, y0, x1, y1], radius=3, fill=(156, 160, 164, 255), outline=(70, 74, 78, 220), width=1)
    # steel shading bands
    d.rectangle([x0 + 2, y0 + 2, x1 - 2, y0 + 5], fill=(206, 210, 214, 220))
    d.rectangle([x0 + 2, y1 - 7, x1 - 2, y1 - 2], fill=(112, 116, 122, 200))
    for _ in range(70):
        xx = rng.uniform(x0 + 6, x1 - 6)
        yy = rng.uniform(y0 + 6, y1 - 8)
        L = rng.uniform(20, 90)
        c = rng.choice([(190, 194, 198, 60), (120, 124, 130, 55)])
        d.line([(xx, yy), (min(x1 - 3, xx + L), yy)], fill=c, width=1)
    # tick marks + numbers along the top edge
    for k in range(0, int(length - 24), 9):
        xx = x0 + 12 + k
        long = (k % 45 == 0)
        d.line([(xx, y0 + 1), (xx, y0 + (13 if long else 8))], fill=(44, 46, 50, 220), width=1 if not long else 2)
        if long and k > 0:
            d.text((xx + 2, y0 + 14), str(k // 9), font=_load(("arial.ttf",), 6), fill=(50, 52, 56, 220))
    # hanging hole
    hx = x1 - 16
    d.ellipse([hx - 5, (y0 + y1) / 2 - 5, hx + 5, (y0 + y1) / 2 + 5], fill=(40, 36, 32, 255), outline=(210, 214, 218, 180), width=1)
    return im


def _coffee_ring(rng: random.Random, size: int = 150) -> Image.Image:
    """A dried coffee-cup ring (broken arcs + faint wash), RGBA."""
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx, cy = size / 2.0, size / 2.0
    # faint inner wash
    d.ellipse([cx - 52, cy - 48, cx + 52, cy + 48], fill=(150, 104, 62, 26))
    # ring: several overlapping arcs with varying radius/width/alpha
    for ring in range(3):
        r0 = 56 + ring * 1.8 + rng.uniform(-1, 1)
        start = rng.uniform(0, 360)
        span = rng.uniform(270, 355)
        segs = 90
        for i in range(segs):
            if rng.random() < 0.10:
                continue
            a0 = math.radians(start + span * i / segs)
            a1 = math.radians(start + span * (i + 1.15) / segs)
            r = r0 + rng.uniform(-0.9, 0.9)
            pts = [(cx + r * 1.08 * math.cos(a0), cy + r * 0.96 * math.sin(a0)),
                   (cx + r * 1.08 * math.cos(a1), cy + r * 0.96 * math.sin(a1))]
            al = int(rng.uniform(46, 128) * (1.0 if ring == 0 else 0.62))
            d.line(pts, fill=(166, 120, 76, al), width=rng.choice([3, 4, 5, 6]) if ring == 0 else rng.choice([2, 3]))
    # a small spill dab
    d.ellipse([cx + 36, cy + 30, cx + 62, cy + 50], fill=(160, 114, 70, 48))
    im = im.filter(ImageFilter.GaussianBlur(1.0))
    return im


def _sticky_note(rng: random.Random) -> Image.Image:
    """A pale yellow post-it with a quick pen scribble, RGBA (80 x 80)."""
    s = 84
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([4, 4, s - 5, s - 5], fill=(236, 220, 148, 255), outline=(196, 180, 112, 220), width=1)
    # adhesive strip slightly darker at the top
    d.rectangle([5, 5, s - 6, 17], fill=(226, 208, 132, 255))
    # subtle shading toward bottom-right
    for i in range(10):
        d.rectangle([5 + i, 5 + i, s - 6 - i, s - 6 - i], outline=None)
    d.polygon([(s - 22, s - 5), (s - 5, s - 22), (s - 5, s - 5)], fill=(250, 242, 200, 255))
    # pen scribble: three wavy "lines" of writing
    pen = (32, 54, 140, 220)
    for row in range(3):
        y0 = 28 + row * 15
        x = 11
        while x < s - 14 - row * 8:
            seg = rng.randint(4, 9)
            pts = [(x, y0 + rng.uniform(-2.2, 2.2))]
            for k in range(1, seg + 1):
                pts.append((x + k * 2.2, y0 + rng.uniform(-2.6, 2.6)))
            d.line(pts, fill=pen, width=2, joint="curve")
            x += seg * 2.2 + rng.uniform(2.5, 4.5)
    # little underline
    d.line([(11, 70), (46, 71), (62, 69)], fill=(190, 36, 40, 200), width=2, joint="curve")
    im = im.filter(ImageFilter.GaussianBlur(0.4))
    return im


def _paste_prop(canvas: Image.Image, prop: Image.Image, center, angle: float, shadow=(7, 9)):
    rot = prop.rotate(angle, resample=Image.BICUBIC, expand=True)
    x = int(round(center[0] - rot.width / 2.0))
    y = int(round(center[1] - rot.height / 2.0))
    a = rot.getchannel("A")
    sh = Image.new("L", canvas.size, 0)
    sh.paste(a, (x + shadow[0], y + shadow[1]))
    sh = sh.filter(ImageFilter.GaussianBlur(5.5))
    dark = Image.new("RGBA", canvas.size, (8, 6, 5, 0))
    dark.putalpha(sh.point(lambda v: int(v * 0.62)))
    canvas.alpha_composite(dark)
    canvas.alpha_composite(rot, (x, y))


def _find_coeffs(dst_quad, src_quad):
    """Perspective coefficients mapping output (dst) coords to input (src) coords."""
    matrix = []
    rhs = []
    for (x, y), (u, v) in zip(dst_quad, src_quad):
        matrix.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        rhs.append(u)
        matrix.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        rhs.append(v)
    n = 8
    a = [row[:] + [rhs[i]] for i, row in enumerate(matrix)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(a[r][col]))
        a[col], a[piv] = a[piv], a[col]
        if abs(a[col][col]) < 1e-12:
            return (1, 0, 0, 0, 1, 0, 0, 0)
        for r in range(n):
            if r == col:
                continue
            f = a[r][col] / a[col][col]
            for c in range(col, n + 1):
                a[r][c] -= f * a[col][c]
    return tuple(a[i][n] / a[i][i] for i in range(n))


def _tilt(card_rgba: Image.Image, angle: float, keystone: float) -> Image.Image:
    """Mild handheld tilt: rotate with transparent corners, then a slight keystone."""
    rot = card_rgba.rotate(angle, resample=Image.BICUBIC, expand=True)
    w, h = rot.size
    k = keystone * h
    src = [(0, 0), (w, 0), (w, h), (0, h)]
    dst = [(k, 0), (w - k, 0), (w, h), (0, h)]
    coeffs = _find_coeffs(dst, src)
    return rot.transform((w, h), Image.PERSPECTIVE, coeffs, Image.BICUBIC)


def _light_gradient(w: int, h: int) -> Image.Image:
    """Warm lamp from the top-left falling off to the bottom-right + soft vignette."""
    lw, lh = 48, 57
    g = Image.new("RGB", (lw, lh))
    px = g.load()
    for y in range(lh):
        for x in range(lw):
            u = x / (lw - 1)
            v = y / (lh - 1)
            f = 1.0 - 0.100 * (0.60 * u + 0.40 * v) - 0.03 * (u * u + v * v) * 0.5
            d = math.hypot(u - 0.42, v - 0.36)
            f -= 0.082 * max(0.0, d - 0.46) ** 1.35
            f = max(0.80, min(1.0, f))
            px[x, y] = (int(255 * f), int(255 * min(1.0, f * 0.996)), int(255 * min(1.0, f * 0.978)))
    return g.resize((w, h), Image.BICUBIC)


def photo_of(card: Image.Image, seed: int) -> Image.Image:
    """Overhead phone photo: dark wooden workbench with markers, ruler and a
    coffee ring, a slightly tilted sheet of paper with soft shadow, warm lamp
    pool from the top-left, camera grain and slight lens softness."""
    rng = random.Random(seed)
    BW, BH = 1260, 1500
    bg = _desk(BW, BH, rng)

    # warm lamp pool from the top-left on the desk
    pool = _radial((BW, BH), BW * 0.20, BH * 0.10, BW * 1.25, power=1.6)
    lamp = Image.new("RGB", (BW, BH), (255, 226, 184))
    bg = Image.composite(lamp, bg, pool.point(lambda v: int(v * 0.30)))
    canvas = bg.convert("RGBA")

    # desk props (drawn before the sheet, so the sheet sits on top of anything it overlaps)
    ring = _coffee_ring(rng, 150)
    canvas.alpha_composite(ring, (0, 1322))
    note = _sticky_note(rng)
    _paste_prop(canvas, note, (1168, 92), 7.0, shadow=(4, 6))
    red_pen = _marker_pen((204, 46, 50), (146, 24, 32), 252, 26)
    _paste_prop(canvas, red_pen, (62, 640), -87.0, shadow=(8, 9))
    blue_pen = _marker_pen((36, 94, 202), (20, 60, 150), 252, 26)
    _paste_prop(canvas, blue_pen, (1196, 520), 86.0, shadow=(-8, 9))
    ruler = _ruler(740, 34, rng)
    _paste_prop(canvas, ruler, (640, 1446), -0.7, shadow=(5, 8))

    # paper: scale, subtle handheld tilt, centre (tiny per-seed offset)
    scale = min(1.18, 1460 / card.height, 1150 / card.width)
    base = card.resize((int(card.width * scale), int(card.height * scale)), Image.LANCZOS).convert("RGBA")
    paper = _tilt(base, angle=-0.45, keystone=0.004)
    pw, ph = paper.size
    px = (BW - pw) // 2 + rng.randint(-3, 3)
    py = (BH - ph) // 2 + rng.randint(-3, 3)

    sheet = Image.new("RGBA", (BW, BH), (0, 0, 0, 0))
    sheet.paste(paper, (px, py), paper)
    alpha = sheet.getchannel("A")

    # two-layer drop shadow following the tilted sheet (light from top-left)
    sh_tight = ImageChops.offset(alpha, 9, 12).filter(ImageFilter.GaussianBlur(9))
    canvas.paste((8, 7, 6, 255), (0, 0), sh_tight.point(lambda v: int(v * 0.68)))
    sh_soft = ImageChops.offset(alpha, 24, 32).filter(ImageFilter.GaussianBlur(36))
    canvas.paste((8, 7, 6, 255), (0, 0), sh_soft.point(lambda v: int(v * 0.44)))

    # edge curl shading on the sheet (outer ~12 px slightly darker) + thin lit edge
    edge = alpha.filter(ImageFilter.MinFilter(25))
    rim = ImageChops.subtract(alpha, edge)
    canvas.paste((24, 20, 16, 255), (0, 0), rim.point(lambda v: int(v * 0.20)))

    canvas.alpha_composite(sheet)

    # lamp falloff across the whole frame (paper + desk)
    bg = ImageChops.multiply(canvas.convert("RGB"), _light_gradient(BW, BH))

    # camera grain + slight lens softness + warm cast
    bg = add_grain(bg, rng, 6.5, blur=0.0)
    bg = bg.filter(ImageFilter.GaussianBlur(0.5))
    warm = Image.new("RGB", (BW, BH), (255, 238, 214))
    bg = Image.blend(bg, warm, 0.03)
    return bg


def scan_of(card: Image.Image, seed: int) -> Image.Image:
    """Flat scan / flatbed photo of the same hand-drawn sheet: no desk, no tilt,
    but real paper tone, light scanner falloff and a touch of sensor grain."""
    rng = random.Random(seed + 500)
    scale = min(1.18, 1460 / card.height, 1150 / card.width)
    flat = card.resize((int(card.width * scale), int(card.height * scale)), Image.LANCZOS).convert("RGB")
    w, h = flat.size
    # very light scanner falloff (brighter centre/top, a hair darker at the edges)
    g = Image.new("RGB", (18, 22))
    gp = g.load()
    for y in range(22):
        for x in range(18):
            u, v = x / 17.0, y / 21.0
            f = 1.0 - 0.018 * ((u - 0.5) ** 2 + (v - 0.5) ** 2) * 4 - 0.012 * v
            gp[x, y] = (int(255 * min(1.0, f)), int(255 * min(1.0, f * 0.997)), int(255 * min(1.0, f * 0.985)))
    flat = ImageChops.multiply(flat, g.resize((w, h), Image.BICUBIC))
    flat = add_grain(flat, rng, 3.8, blur=0.0)
    flat = flat.filter(ImageFilter.GaussianBlur(0.22))
    return flat


# ---------------------------------------------------------------------------
# Printable blank A4 card (SVG, 210 x 297 mm) + print HTML
# ---------------------------------------------------------------------------

def write_blank_svg(path: str) -> None:
    """Printable blank A4 sketch card (210 x 297 mm) in the same visual language
    as the sample sheets: warm paper, small printed form, light write-on fields,
    pencil-friendly grid (cell = 11 mm, 16 cells = 176 mm, frame 17,48 -> 193,224)."""
    cell = 11
    gx, gy = 17, 48
    grid = cell * 16
    svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297" font-family="Bahnschrift, \'Segoe UI\', Arial, Helvetica, sans-serif">',
        '<defs>',
        '  <filter id="paper" x="0" y="0" width="100%" height="100%">',
        '    <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="n"/>',
        '    <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.42  0 0 0 0 0.38  0 0 0 0 0.30  0 0 0 0.07 0"/>',
        '  </filter>',
        '</defs>',
        '<rect width="210" height="297" fill="#F7F4EC"/>',
        '<rect width="210" height="297" filter="url(#paper)"/>',
        # header: small printed form line (brand mark + form name + grid spec)
        '<g transform="translate(14,12)">',
        '  <rect width="7.4" height="7.4" rx="1.1" fill="#363A44"/>',
        '  <g stroke="#969AA2" stroke-width="0.32"><path d="M2.4 0V7.4M4.9 0V7.4M0 2.4H7.4M0 4.9H7.4"/></g>',
        '  <rect x="2.4" y="2.4" width="2.6" height="2.6" fill="#F05C16"/>',
        '</g>',
        '<text x="24" y="17.2" font-size="3.8" fill="#2C303A" font-family="Consolas, monospace" letter-spacing="1.1">PAPER TWIN</text>',
        '<line x1="55.5" y1="13.6" x2="55.5" y2="19.2" stroke="#C0BFB8" stroke-width="0.35"/>',
        '<text x="59" y="17.2" font-size="3.8" fill="#56585A" font-family="Consolas, monospace" letter-spacing="0.9">FLOOR SKETCH CARD</text>',
        '<text x="196" y="17.2" font-size="2.5" fill="#8A8A84" text-anchor="end" font-family="Consolas, monospace" letter-spacing="0.3">16 × 16 · 1 CELL = 1 TILE</text>',
        '<line x1="14" y1="22.5" x2="196" y2="22.5" stroke="#C0BFB8" stroke-width="0.35"/>',
        # write-on form fields (same layout as the sample sheets)
        '<text x="14" y="34.6" font-size="2.5" fill="#56585A" font-family="Consolas, monospace" letter-spacing="0.35">SITE / LINE</text>',
        '<line x1="37" y1="36.8" x2="152" y2="36.8" stroke="#C0BFB8" stroke-width="0.3"/>',
        '<text x="156" y="29.4" font-size="2.5" fill="#56585A" font-family="Consolas, monospace" letter-spacing="0.35">DATE</text>',
        '<line x1="156" y1="36.8" x2="176" y2="36.8" stroke="#C0BFB8" stroke-width="0.3"/>',
        '<text x="178" y="29.4" font-size="2.5" fill="#56585A" font-family="Consolas, monospace" letter-spacing="0.35">SHIFT</text>',
        '<line x1="178" y1="36.8" x2="196" y2="36.8" stroke="#C0BFB8" stroke-width="0.3"/>',
        # legend row above the frame (black = wall, red = bottleneck, blue = machine)
        '<rect x="14" y="41.3" width="3.3" height="3.3" rx="0.55" fill="#18191F"/>',
        '<text x="19" y="44.1" font-size="2.7" fill="#56585A">wall — black pen</text>',
        '<rect x="51" y="41.3" width="3.3" height="3.3" rx="0.65" fill="#DA262E"/>',
        '<text x="56" y="44.1" font-size="2.7" fill="#56585A">bottleneck — red marker</text>',
        '<rect x="97" y="41.3" width="3.3" height="3.3" rx="0.65" fill="#1E62D4"/>',
        '<text x="102" y="44.1" font-size="2.7" fill="#56585A">machine — blue marker</text>',
        # grid frame + light hand-friendly grid lines
        f'<rect x="{gx - 0.5}" y="{gy - 0.5}" width="{grid + 1}" height="{grid + 1}" fill="none" stroke="#1A1E2A" stroke-width="1.25"/>',
        '<g stroke="#BFC3C6" stroke-width="0.22">',
    ]
    for i in range(1, 16):
        svg.append(f'  <line x1="{gx + i * cell}" y1="{gy}" x2="{gx + i * cell}" y2="{gy + grid}"/>')
        svg.append(f'  <line x1="{gx}" y1="{gy + i * cell}" x2="{gx + grid}" y2="{gy + i * cell}"/>')
    svg.append("</g>")
    # coordinates
    for i in range(16):
        svg.append(f'<text x="{gx + (i + 0.5) * cell}" y="{gy - 1.8}" font-size="2.1" fill="#9C9C96" text-anchor="middle" font-family="Consolas, monospace">{i + 1}</text>')
        svg.append(f'<text x="{gx - 2.6}" y="{gy + (i + 0.5) * cell + 0.8}" font-size="2.1" fill="#9C9C96" text-anchor="end" font-family="Consolas, monospace">{i + 1}</text>')
    # registration ticks at the frame corners
    svg.append('<g stroke="#6C6E70" stroke-width="0.55">')
    for cx, sx in ((gx - 0.5, -1), (gx + grid + 0.5, 1)):
        for cy, sy in ((gy - 0.5, -1), (gy + grid + 0.5, 1)):
            svg.append(f'<line x1="{cx + sx * 2.4}" y1="{cy}" x2="{cx + sx * 5.4}" y2="{cy}"/>')
            svg.append(f'<line x1="{cx}" y1="{cy + sy * 2.4}" x2="{cx}" y2="{cy + sy * 5.4}"/>')
    svg.append("</g>")
    # footer
    fy = gy + grid + 12  # 236
    svg += [
        f'<line x1="14" y1="{fy}" x2="196" y2="{fy}" stroke="#C0BFB8" stroke-width="0.35"/>',
        f'<text x="14" y="{fy + 6.4}" font-size="2.6" fill="#56585A" font-family="Consolas, monospace" letter-spacing="0.4">HOW TO DRAW IT</text>',
    ]
    steps = [
        "1. Walls: solid black pen blocks along the grid.  2. Bottleneck machine: red marker box.  3. Other machines: blue marker box (1–4 cells each).",
        "4. Photo the whole card from above with all four frame corners visible (or scan it flat).",
        "5. Paper Twin → Capture → Build twin. One cell = one tile. Keep a walkable border around the floor.",
    ]
    for i, line in enumerate(steps):
        svg.append(f'<text x="14" y="{fy + 11.8 + i * 4.4}" font-size="2.75" fill="#4A4C50">{line}</text>')
    sy = fy + 34
    svg += [
        f'<text x="14" y="{sy - 1.6}" font-size="2.2" fill="#8A8A84" font-family="Consolas, monospace" letter-spacing="0.3">DRAWN BY</text>',
        f'<line x1="14" y1="{sy}" x2="76" y2="{sy}" stroke="#C0BFB8" stroke-width="0.35"/>',
        f'<text x="86" y="{sy - 1.6}" font-size="2.2" fill="#8A8A84" font-family="Consolas, monospace" letter-spacing="0.3">CHECKED BY</text>',
        f'<line x1="86" y1="{sy}" x2="148" y2="{sy}" stroke="#C0BFB8" stroke-width="0.35"/>',
        f'<text x="196" y="{sy + 0.4}" font-size="2.2" fill="#8A8A84" text-anchor="end" font-family="Consolas, monospace">PT-BLANK-01 · REV 2.1 · SHEET 1 / 1</text>',
        '<line x1="14" y1="286" x2="196" y2="286" stroke="#C0BFB8" stroke-width="0.3"/>',
        '<text x="14" y="291" font-size="2.35" fill="#8A8A84">Paper Twin · floor sketch card · offline · Catalyst 2026, Arniko Hack Club, Biratnagar</text>',
        '<text x="196" y="291" font-size="2.35" fill="#8A8A84" text-anchor="end" font-family="Consolas, monospace">REV 2.1</text>',
        "</svg>",
    ]
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(svg))


def write_print_html(path: str) -> None:
    html = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Paper Twin — A4 Sketch Card</title>
<style>
  @page { size: A4; margin: 0; }
  html, body { margin: 0; padding: 0; background: #2a211b; }
  .sheet { width: 210mm; height: 297mm; margin: 0 auto; background: #F7F4EC; box-shadow: 0 10px 40px rgba(0,0,0,.45); page-break-after: always; }
  .sheet img { width: 210mm; height: 297mm; display: block; }
  @media print { html, body { background: #fff; } .sheet { box-shadow: none; margin: 0; } .hint { display: none; } }
  .hint { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); background: #1d1712; color: #EFE7D8; font: 14px/1.4 Arial, sans-serif; padding: 8px 14px; border-radius: 8px; border: 1px solid #4a3a2c; }
</style>
</head>
<body>
<div class="hint">Print at 100% (A4, no scaling) · Ctrl+P · then draw with black pen + red/blue markers</div>
<div class="sheet"><img src="sketch-card-a4.svg" alt="Paper Twin A4 sketch card"></div>
<script>if (location.search.includes('print=1')) window.print();</script>
</body>
</html>
"""
    with open(path, "w", encoding="utf-8") as f:
        f.write(html)


def main():
    specs = {
        "pet": ("Sunsari PET & Packaging", "Sunsari PET & Packaging · Shift 1 · floor sketch"),
        "cold": ("Biratnagar Cold Chain Hub", "Biratnagar Cold Chain Hub · Freezer hall · floor sketch"),
        "campus": ("Civic Campus Block", "Civic Campus Block · Ground floor · floor sketch"),
        "judge": ("Judge Card · 3 blue machines + 1 red box", "Judge card · 3 blue machines + 1 red 2x2 bottleneck box"),
    }
    for i, (kind, (title, legend)) in enumerate(specs.items()):
        card = render_card(kind, title, legend)
        photo = photo_of(card, 100 + i)
        photo.save(os.path.join(SAMPLES, f"sketch_{kind}.png"))
        flat = scan_of(card, 100 + i)
        flat.save(os.path.join(SAMPLES, f"card_{kind}.png"))
        print("wrote", kind, photo.size, flat.size)
    write_blank_svg(os.path.join(TEMPLATES, "sketch-card-a4.svg"))
    write_print_html(os.path.join(TEMPLATES, "sketch-card-a4.html"))
    print("wrote A4 card")


if __name__ == "__main__":
    main()
