"""Render one Paper Twin still with Cycles (OPTIX GPU when available).

Usage:
  blender -b --factory-startup --python render.py -- --shot hero --out out/hero.png --samples 160
Shots: hero | cutaway | bottleneck | topdown
"""
import argparse
import os
import sys
import time

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import build  # noqa: E402


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument('--shot', default='hero')
    ap.add_argument('--out', default='')
    ap.add_argument('--samples', type=int, default=128)
    ap.add_argument('--pct', type=int, default=100)
    ap.add_argument('--no-comp', action='store_true')
    ap.add_argument('--save-blend', default='')
    a = ap.parse_args(argv)

    t0 = time.time()
    info = build.build_scene(a.shot, samples=a.samples)
    scene = info['scene']
    scene.render.resolution_percentage = a.pct
    if a.no_comp:
        scene.render.use_compositing = False
    out = os.path.abspath(a.out) if a.out else os.path.join(HERE, 'out', a.shot + '.png')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    scene.render.filepath = out
    t1 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"[render] shot={a.shot} -> {out} size={os.path.getsize(out)} bytes "
          f"render={time.time() - t1:.1f}s build={t1 - t0:.1f}s res={int(info['res'][0] * a.pct / 100)}x{int(info['res'][1] * a.pct / 100)}")
    if a.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a.save_blend))


if __name__ == '__main__':
    main()
