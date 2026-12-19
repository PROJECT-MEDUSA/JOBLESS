"""Paper Twin — Sunsari PET & Packaging diorama builder (Blender 5.2, headless-safe).

Run through render.py / export_glb.py; `build_scene(shot)` wipes the session and rebuilds
the deterministic scene for the requested camera state ('hero', 'cutaway', 'bottleneck',
'topdown'). Units: metres, Z up. Slab spans X 0..18, Y 0..18 (grid row 0 at +Y), hall
spans -6..24. Back hall walls sit at X = -6 and Y = 24; the camera side (+X / -Y) is open.
"""
import bpy
import math
import os
import sys
from mathutils import Vector, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import lib
import parts
from lib import hexcol, get_coll, box, cyl, lathe, torus, pipe, mat_simple, mat_painted, mat_brushed
from parts import Rig, multi_box

SLAB = 18.0
CELL = SLAB / 16.0
WALL_H = 1.24
TRUSS_Z = 5.2
HALL_Y = [3.0, 7.0, 11.0, 15.0]   # high-bay lamp rows (aisle centre x = 6.75)
AISLE_X = 6.75

# 16x16 PET preset cells -> world centres  (col, row of the top-left cell of each 2x2 block)
MACHINES = [
    dict(key='moulder', label='Blow Moulder 1', zone='Forming', col=2, row=3, builder=parts.build_moulder,
         prefix='M1', x=3.375, y=13.5, size=(2.25, 2.25, 2.15)),
    dict(key='press', label='Capsule Press', zone='Compress', col=2, row=10, builder=parts.build_press,
         prefix='M2', x=3.375, y=5.625, size=(2.25, 2.25, 2.15)),
    dict(key='bench', label='Preform QC', zone='QC', col=8, row=3, builder=parts.build_bench,
         prefix='M3', x=10.125, y=13.5, size=(2.25, 2.25, 2.05)),
    dict(key='label', label='Label Line', zone='Packing', col=8, row=10, builder=parts.build_label,
         prefix='M4', x=10.125, y=5.625, size=(2.25, 2.25, 1.72)),
]

# '#' walls of the PET preset: (col, row of top-left cell of the 2-cell vertical strip)
INNER_WALLS = [(2, 0), (5, 0), (8, 0), (11, 0), (4, 7), (11, 7), (2, 13), (5, 13), (10, 13)]


# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------

def extra_materials(M):
    # free up palette names that are overridden below so the replacements keep clean PT_* names
    for nm in ('PT_StudioFloor', 'PT_GraniteTop', 'PT_ConcreteSlab', 'PT_ConcreteApron', 'PT_EquipmentPad',
               'PT_JointFiller', 'PT_Clerestory'):
        old = bpy.data.materials.get(nm)
        if old is not None:
            old.name = nm + '__orig'
    M['studio'] = mat_simple('PT_StudioFloor', '#0B0B0D', metal=0.3, rough=0.42)
    M['stone'] = lib.mat_stone('PT_GraniteTop')
    # darker honed-concrete floor per DESIGN.md 2.3 (slab base ~#1C1C20 .. #2A2A30)
    M['concrete'] = lib.mat_concrete('PT_ConcreteSlab', base='#3A3A41', dark='#1E1E23', speck=0.42,
                                     scale=1.0, rough=0.48, bump=0.22, stains=0.18)
    M['apron'] = lib.mat_concrete('PT_ConcreteApron', base='#26262B', dark='#141417', speck=0.30,
                                  scale=0.8, rough=0.6, bump=0.25, stains=0.2)
    M['pad'] = lib.mat_concrete('PT_EquipmentPad', base='#33333A', dark='#1B1B20', speck=0.4,
                                scale=1.4, rough=0.46, bump=0.18, stains=0.15)
    M['joint'] = mat_simple('PT_JointFiller', '#0C0C0E', rough=0.85)
    M['window'] = mat_simple('PT_Clerestory', '#AFC4D6', rough=0.25, emit='#FFE7C8', emit_strength=1.9)
    M['estop'] = mat_simple('PT_EStopRed', '#D42A1A', rough=0.35, coat=0.2)
    M['signal'] = mat_simple('PT_SignalGlow', '#FF4D00', rough=0.3, emit='#FF4D00', emit_strength=4.5)
    M['ghost_enamel'] = mat_simple('PT_GhostEnamel', '#D2D5D3', metal=0.0, rough=0.12, alpha=0.20, trans=0.55,
                                   coat=0.4, ior=1.35)
    M['ghost_blue'] = mat_simple('PT_GhostBlue', '#46525F', metal=0.0, rough=0.12, alpha=0.22, trans=0.55,
                                 coat=0.4, ior=1.35)
    M['ghost_green'] = mat_simple('PT_GhostGreen', '#2F5A4E', metal=0.0, rough=0.12, alpha=0.22, trans=0.55,
                                  coat=0.4, ior=1.35)
    M['ghost_guard'] = mat_simple('PT_GhostGuard', '#E8A23A', metal=0.0, rough=0.08, alpha=0.13, trans=0.6,
                                  coat=0.3, ior=1.35)
    return M


# ---------------------------------------------------------------------------
# Ground: studio floor, hall apron, 18x18 slab, joints, pads, markings
# ---------------------------------------------------------------------------

def build_ground(M, coll):
    box('PT_StudioFloor', (140, 140, 0.2), (9, 9, -0.42), M['studio'], coll)
    box('PT_HallApron', (30.0, 30.0, 0.2), (9, 9, -0.14), M['apron'], coll, bevel=0.03)
    box('PT_Slab', (18.0, 18.0, 0.2), (9, 9, -0.10), M['concrete'], coll, bevel=0.025)

    # 1 m expansion joints
    items = []
    for k in range(1, 18):
        items.append(((0.024, 17.94, 0.006), (float(k), 9.0, 0.002)))
        items.append(((17.94, 0.024, 0.006), (9.0, float(k), 0.002)))
    multi_box('PT_SlabJoints', items, M['joint'], coll)

    # equipment pads + hazard edge strips
    for m in MACHINES:
        mx, my = m['x'], m['y']
        box(f"PT_Pad_{m['prefix']}", (2.62, 2.62, 0.03), (mx, my, 0.015), M['pad'], coll, bevel=0.012)
        box(f"PT_PadHazard_{m['prefix']}", (2.30, 0.11, 0.016), (mx, my - 1.365, 0.034), M['hazard'], coll)

    # orange aisle lines
    for i, (sx, sy, lx, ly) in enumerate(((0.10, 16.8, 4.90, 9.0), (0.10, 16.8, 8.60, 9.0),
                                           (16.8, 0.10, 9.0, 7.00), (16.8, 0.10, 9.0, 12.00))):
        box(f'PT_AisleLine{i}', (sx, sy, 0.007), (lx, ly, 0.0035), M['orange'], coll)
    # bone centre dashes
    items = []
    y = 1.0
    while y < 17.2:
        items.append(((0.07, 0.70, 0.007), (AISLE_X, y, 0.0035)))
        y += 1.4
    x = 1.0
    while x < 17.2:
        if x < 5.4 or x > 8.1:
            items.append(((0.70, 0.07, 0.007), (x, 9.5, 0.0035)))
        x += 1.4
    multi_box('PT_AisleDashes', items, M['bone'], coll)

    # floor drainage grates near the open (+X) edge
    for i, gy in enumerate((3.4, 13.6)):
        box(f'PT_GrateFrame{i}', (0.44, 3.6, 0.02), (16.45, gy, 0.008), M['steel_dark'], coll)
        box(f'PT_Grate{i}', (0.34, 3.5, 0.022), (16.45, gy, 0.012), M['grating'], coll)


# ---------------------------------------------------------------------------
# Hall shell: two full-height back walls, columns, trusses, purlins, catwalks
# ---------------------------------------------------------------------------

def build_hall(M, coll_wall, coll_struct, ex=0.0, hide_roof=False):
    lift = 1.2 * ex

    # ---- wall A: along Y = 24 (inner face y = 24), x from -6.25 .. 24.25 ----
    box('PT_WallA_Plinth', (30.5, 0.36, 1.0), (9.0, 24.08, 0.48), M['wall_base'], coll_wall)
    box('PT_WallA_Panel', (30.5, 0.22, 4.28), (9.0, 24.11, 3.12), M['clad'], coll_wall)
    box('PT_WallA_Sill', (30.3, 0.12, 0.09), (9.0, 23.955, 3.72), M['wall_beam'], coll_wall)
    box('PT_WallA_Head', (30.3, 0.12, 0.09), (9.0, 23.955, 4.48), M['wall_beam'], coll_wall)
    box('PT_WallA_Coping', (30.5, 0.40, 0.12), (9.0, 24.06, 5.32), M['coping'], coll_wall)
    ribs, wins, mull = [], [], []
    x = -6.1
    while x < 24.2:
        ribs.append(((0.07, 0.05, 4.24), (x, 23.975, 3.12)))
        x += 0.45
    for i in range(13):
        xc = -5.6 + 2.25 * i + 0.95
        wins.append(((1.90, 0.07, 0.62), (xc, 23.965, 4.10)))
        mull.append(((0.17, 0.10, 0.76), (xc - 1.12, 23.955, 4.10)))
    mull.append(((0.17, 0.10, 0.76), (23.75, 23.955, 4.10)))
    multi_box('PT_WallA_Ribs', ribs, M['clad_rib'], coll_wall)
    multi_box('PT_WallA_Windows', wins, M['window'], coll_wall)
    multi_box('PT_WallA_Mullions', mull, M['wall_beam'], coll_wall)

    # ---- wall B: along X = -6 (inner face x = -6), y from -6.25 .. 24.0 ----
    box('PT_WallB_Plinth', (0.36, 30.25, 1.0), (-6.08, 8.875, 0.48), M['wall_base'], coll_wall)
    box('PT_WallB_Panel', (0.22, 30.25, 4.28), (-6.11, 8.875, 3.12), M['clad'], coll_wall)
    box('PT_WallB_Sill', (0.12, 30.0, 0.09), (-5.955, 8.75, 3.72), M['wall_beam'], coll_wall)
    box('PT_WallB_Head', (0.12, 30.0, 0.09), (-5.955, 8.75, 4.48), M['wall_beam'], coll_wall)
    box('PT_WallB_Coping', (0.40, 30.25, 0.12), (-6.06, 8.875, 5.32), M['coping'], coll_wall)
    ribs, wins, mull = [], [], []
    y = -6.1
    while y < 23.95:
        ribs.append(((0.05, 0.07, 4.24), (-5.975, y, 3.12)))
        y += 0.45
    for i in range(13):
        yc = -5.6 + 2.25 * i + 0.95
        wins.append(((0.07, 1.90, 0.62), (-5.965, yc, 4.10)))
        mull.append(((0.10, 0.17, 0.76), (-5.955, yc - 1.12, 4.10)))
    mull.append(((0.10, 0.17, 0.76), (-5.955, 23.5, 4.10)))
    multi_box('PT_WallB_Ribs', ribs, M['clad_rib'], coll_wall)
    multi_box('PT_WallB_Windows', wins, M['window'], coll_wall)
    multi_box('PT_WallB_Mullions', mull, M['wall_beam'], coll_wall)

    # ---- stencilled bay numbers ----
    for i, tx in enumerate((-1.0, 6.5, 14.0, 21.0)):
        text_mesh(f'PT_BayNoA_{i + 1:02d}', f'{i + 1:02d}', 1.05, (tx, 23.94, 2.86), (math.radians(90), 0, 0),
                  M['bone'], coll_wall, extrude=0.025)
    for i, ty in enumerate((1.4, 8.6, 16.0, 22.2)):
        text_mesh(f'PT_BayNoB_{i + 1:02d}', f'{i + 1:02d}', 1.05, (-5.94, ty, 2.86),
                  (math.radians(90), 0, math.radians(90)), M['bone'], coll_wall, extrude=0.025)

    # ---- H-columns (left wall line, back wall line, right roof line) ----
    cols = [(-5.72, y) for y in (7.9, 12.4, 16.9, 21.4, 23.72)]
    cols += [(x, 23.72) for x in (-1.1, 3.4, 7.9, 12.4, 16.9, 21.4)]
    cols += [(23.72, y) for y in (7.9, 12.4, 16.9, 21.4)]
    for ci, (x, y) in enumerate(cols):
        items = [((0.48, 0.48, 0.05), (0, 0, 0.025)),
                 ((0.30, 0.05, 5.16), (0, -0.128, 2.63)),
                 ((0.30, 0.05, 5.16), (0, 0.128, 2.63)),
                 ((0.05, 0.21, 5.16), (0, 0, 2.63))]
        ob = multi_box(f'PT_Column_{ci + 1:02d}', items, M['wall_beam'], coll_struct)
        ob.location = (x, y, 0.0)
        if ex:
            ob.location.z += lift

    # ---- roof trusses + purlins over the rear half of the hall (lift +1.2 m in cutaway) ----
    truss_ys = [12.4, 16.9, 21.4]
    if not hide_roof:
        for ti, ty in enumerate(truss_ys):
            items = [((30.0, 0.12, 0.14), (0, 0, 0.07)), ((30.0, 0.12, 0.14), (0, 0, 0.87))]
            for k in range(1, 12):
                items.append(((0.06, 0.06, 0.66), (-15.0 + 2.5 * k, 0, 0.47)))
            for k in range(12):
                x0 = -15.0 + 2.5 * k
                if k % 2 == 0:
                    p1, p2 = (x0, 0, 0.14), (x0 + 2.5, 0, 0.80)
                else:
                    p1, p2 = (x0, 0, 0.80), (x0 + 2.5, 0, 0.14)
                dx, dz = p2[0] - p1[0], p2[2] - p1[2]
                L = math.hypot(dx, dz)
                ang = -math.atan2(dz, dx)
                items.append(((L, 0.055, 0.055), ((p1[0] + p2[0]) / 2, 0, (p1[2] + p2[2]) / 2), (0, ang, 0)))
            ob = multi_box(f'PT_Truss_{ti + 1}', items, M['steel_dark'], coll_struct)
            ob.location = (9.0, ty, TRUSS_Z + lift)
        purl = []
        for px in (-5.7, 0.3, AISLE_X, 11.5, 16.5, 21.4, 23.7):
            if px == AISLE_X:   # lamp rail: runs the full hall length
                purl.append(((0.08, 24.0, 0.12), (px, 12.0, 0)))
            else:
                purl.append(((0.08, 14.0, 0.12), (px, 17.0, 0)))
        ob = multi_box('PT_Purlins', purl, M['steel_mid'], coll_struct)
        ob.location = (0.0, 0.0, TRUSS_Z + 1.0 + lift)

    # ---- catwalks at z = 3.2 along both back walls ----
    box('PT_CatwalkA_Deck', (27.0, 0.90, 0.05), (9.0, 23.45, 3.20), M['grating'], coll_struct)
    box('PT_CatwalkB_Deck', (0.90, 27.0, 0.05), (-5.45, 9.0, 3.20), M['grating'], coll_struct)
    items_a, items_b = [], []
    for i in range(19):
        x = -4.5 + 1.5 * i
        items_a.append(((0.045, 0.045, 1.05), (x, 23.02, 3.75)))
        items_b.append(((0.045, 0.045, 1.05), (-5.02, x, 3.75)))
    multi_box('PT_CatwalkA_Posts', items_a, M['steel_mid'], coll_struct)
    multi_box('PT_CatwalkB_Posts', items_b, M['steel_mid'], coll_struct)
    box('PT_CatwalkA_Rail', (27.0, 0.055, 0.055), (9.0, 23.02, 4.25), M['steel_mid'], coll_struct)
    box('PT_CatwalkA_Mid', (27.0, 0.04, 0.04), (9.0, 23.02, 3.75), M['steel_mid'], coll_struct)
    box('PT_CatwalkB_Rail', (0.055, 27.0, 0.055), (-5.02, 9.0, 4.25), M['steel_mid'], coll_struct)
    box('PT_CatwalkB_Mid', (0.04, 27.0, 0.04), (-5.02, 9.0, 3.75), M['steel_mid'], coll_struct)
    br_a, br_b = [], []
    for i in range(7):
        t = -4.5 + 4.5 * i
        br_a.append(((0.08, 0.95, 0.10), (t, 23.48, 3.12)))
        br_b.append(((0.95, 0.08, 0.10), (-5.48, t, 3.12)))
    multi_box('PT_CatwalkA_Brackets', br_a, M['wall_beam'], coll_struct)
    multi_box('PT_CatwalkB_Brackets', br_b, M['wall_beam'], coll_struct)
    # stair up to catwalk B (front end)
    steps = []
    for i in range(10):
        steps.append(((0.86, 0.34, 0.05), (-5.45, -4.55 + 0.32 * i, 0.16 + 0.32 * i)))
    multi_box('PT_StairB_Steps', steps, M['grating'], coll_struct)
    for k, sx in enumerate((-5.04, -5.86)):
        _beam_world(f'PT_StairB_Stringer{k}', (sx, -4.75, 0.06), (sx, -1.25, 3.26), (0.05, 0.16), M['wall_beam'],
                    coll_struct)
    # cable tray along wall A
    box('PT_CableTray_RailA', (18.0, 0.03, 0.06), (6.0, 23.86, 4.62), M['galv'], coll_struct)
    box('PT_CableTray_RailB', (18.0, 0.03, 0.06), (6.0, 23.70, 4.62), M['galv'], coll_struct)
    rungs = [((0.03, 0.20, 0.03), (-3.0 + 0.4 * i, 23.78, 4.60)) for i in range(46)]
    multi_box('PT_CableTray_Rungs', rungs, M['galv'], coll_struct)
    pipe('PT_CableTray_Bundle', [(-2.8, 23.76, 4.66), (5.0, 23.78, 4.66), (14.8, 23.76, 4.66)], 0.022, M['rubber_hose'],
         coll_struct, res=8, segs=8)


def _beam_world(name, p1, p2, thick_xy, mat, coll):
    p1, p2 = Vector(p1), Vector(p2)
    d = p2 - p1
    q = d.to_track_quat('Z', 'Y')
    return box(name, (thick_xy[0], thick_xy[1], d.length), (p1 + p2) * 0.5, mat, coll, rot=q.to_euler())


def text_mesh(name, body, size, loc, rot, mat, coll, extrude=0.02):
    cu = bpy.data.curves.new(name + '_cu', 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    tmp = bpy.data.objects.new(name + '_tmp', cu)
    coll.objects.link(tmp)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    bpy.data.curves.remove(cu)
    me.name = name
    me.materials.clear()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    ob.rotation_euler = rot
    coll.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------
# High-bay pendant lamps + volumetric cones
# ---------------------------------------------------------------------------

def build_lamps(M, coll, ex=0.0, hide_roof=False):
    cones = []
    if hide_roof:
        return cones
    lift = 1.2 * ex
    z0 = 4.58 + lift
    for i, ly in enumerate(HALL_Y):
        cyl(f'PT_Lamp{i + 1}_Stem', 0.024, 0.024, 1.36, (AISLE_X, ly, z0 + 1.00), M['steel_mid'], coll, segs=12)
        cyl(f'PT_Lamp{i + 1}_Canopy', 0.10, 0.12, 0.06, (AISLE_X, ly, z0 + 1.50), M['steel_dark'], coll, segs=20)
        prof = [(0.44, 0.0), (0.455, 0.025), (0.43, 0.06), (0.16, 0.32), (0.115, 0.36), (0.115, 0.40)]
        lathe(f'PT_Lamp{i + 1}_Shade', prof, (AISLE_X, ly, z0), M['lamp_shade'], coll, segs=28, cap=False, angle=50)
        cyl(f'PT_Lamp{i + 1}_Lens', 0.36, 0.36, 0.035, (AISLE_X, ly, z0 + 0.02), M['lamp_lens'], coll, segs=28)
        cone = lathe(f'PT_Lamp{i + 1}_Cone', [(2.05, -4.30), (0.37, 0.0)], (AISLE_X, ly, z0), M['cone'], coll,
                     segs=32, cap=False, angle=80)
        cone.visible_shadow = False
        cone.visible_diffuse = False
        cone.visible_glossy = False
        cone.visible_transmission = False
        cone.visible_volume_scatter = False
        cones.append(cone)
    return cones


# ---------------------------------------------------------------------------
# Interior 1.24 m partition walls (from the '#' cells of the PET grid)
# ---------------------------------------------------------------------------

def build_inner_walls(M, coll):
    L = 2 * CELL
    for i, (col, row) in enumerate(INNER_WALLS):
        x = (col + 0.5) * CELL
        y = SLAB - (row + 1) * CELL
        p = f'PT_Wall{i + 1:02d}'
        box(p + '_Plinth', (0.26, L, 0.40), (x, y, 0.20), M['wall_base'], coll, bevel=0.012)
        box(p + '_Panel', (0.18, L, 0.86), (x, y, 0.82), M['wall_panel'], coll, bevel=0.01)
        box(p + '_Coping', (0.25, L + 0.04, 0.055), (x, y, 1.268), M['coping'], coll, bevel=0.012)
        for k in (-1, 1):
            box(p + '_EndPost', (0.21, 0.055, 1.25), (x, y + k * (L / 2 - 0.02), 0.625), M['wall_beam'], coll,
                bevel=0.008)


# ---------------------------------------------------------------------------
# Overhead copper process main + supports
# ---------------------------------------------------------------------------

def build_pipes(M, coll):
    pts = [(4.255, 14.38, 2.30), (11.6, 14.38, 2.30), (11.6, 6.505, 2.30), (4.255, 6.505, 2.30)]
    pipe('PT_CopperMain', pts, 0.058, M['copper'], coll, res=10, segs=16)
    pipe('PT_SteelMainB', [(4.30, 14.22, 2.19), (11.42, 14.22, 2.19)], 0.036, M['steel'], coll, res=6, segs=12)
    for i, (px, py) in enumerate(((11.6, 14.38), (11.6, 6.505))):
        cyl(f'PT_PipePost{i}', 0.048, 0.048, 2.34, (px, py, 1.13), M['steel_mid'], coll, segs=16)
        cyl(f'PT_PipePostFoot{i}', 0.13, 0.13, 0.04, (px, py, 0.0), M['steel_dark'], coll, segs=20)
        torus(f'PT_PipeClamp{i}', 0.072, 0.018, (px, py, 2.30), M['steel_dark'], coll, maj=18, mn=8)
    for i, (px, py) in enumerate(((7.9, 14.38), (7.9, 6.505), (9.7, 14.38), (9.7, 6.505))):
        torus(f'PT_PipeHanger{i}', 0.066, 0.015, (px, py, 2.30), M['steel_dark'], coll, axis='x', maj=18, mn=8)
        cyl(f'PT_PipeHangerRod{i}', 0.014, 0.014, 2.9, (px, py, 3.75), M['steel_mid'], coll, segs=8)
    for i, px in enumerate((6.0, 8.9)):
        torus(f'PT_PipeHangerB{i}', 0.044, 0.012, (px, 14.22, 2.19), M['steel_dark'], coll, axis='x', maj=16, mn=8)


# ---------------------------------------------------------------------------
# Floor rail pips (walk-tour rail down the main aisle)
# ---------------------------------------------------------------------------

def build_rail(M, coll):
    for k, dx in enumerate((-0.07, 0.07)):
        box(f'PT_Rail_{k}', (0.05, 16.2, 0.022), (AISLE_X + dx, 9.1, 0.011), M['graphite'], coll, bevel=0.006)
    items = []
    y = 1.4
    while y < 17.0:
        items.append(((0.10, 0.06, 0.022), (AISLE_X, y, 0.020)))
        y += 0.8
    multi_box('PT_RailPips', items, M['signal'], coll)


# ---------------------------------------------------------------------------
# Set dressing (hall apron, outside the slab)
# ---------------------------------------------------------------------------

def build_dressing(M, coll):
    z = -0.04
    # pallet stack + cartons (north-east apron)
    parts.build_pallet(M, coll, 15.2, 20.6, z, 0.10, 'PT_Pallet1')
    parts.build_pallet(M, coll, 15.22, 20.58, z + 0.118, -0.04, 'PT_Pallet2')
    parts.build_pallet(M, coll, 15.18, 20.62, z + 0.236, 0.06, 'PT_Pallet3')
    box('PT_Carton1', (0.62, 0.50, 0.40), (15.0, 20.55, z + 0.354 + 0.20), M['cardboard'], coll, bevel=0.02,
        rot=(0, 0, 0.12))
    box('PT_Carton1_Tape', (0.63, 0.08, 0.012), (15.0, 20.55, z + 0.354 + 0.402), M['tape'], coll, rot=(0, 0, 0.12))
    box('PT_Carton2', (0.50, 0.42, 0.34), (15.42, 20.95, z + 0.354 + 0.17), M['cardboard'], coll, bevel=0.02,
        rot=(0, 0, -0.2))
    # crates
    parts.build_crate(M, coll, 17.5, 20.0, z, rot_z=0.18, name='PT_Crate1')
    parts.build_crate(M, coll, 18.28, 20.12, z, rot_z=-0.08, name='PT_Crate2')
    parts.build_crate(M, coll, 17.9, 20.06, z + 0.62, rot_z=0.30, name='PT_Crate3', size=(0.62, 0.62, 0.52))
    # drums
    parts.build_drum(M, coll, 20.3, 19.5, z, 'steel_drum', 'PT_Drum1')
    parts.build_drum(M, coll, 21.0, 19.85, z, 'steel_drum2', 'PT_Drum2')
    parts.build_drum(M, coll, 20.55, 20.5, z, 'steel_drum', 'PT_Drum3')
    parts.build_drum(M, coll, 21.35, 20.6, z, 'steel_drum2', 'PT_Drum4')
    # gas bottles along the west apron
    parts.build_gas_bottle(M, coll, -4.25, 17.5, 'enamel_blue', 'PT_Gas1')
    parts.build_gas_bottle(M, coll, -3.92, 17.82, 'guard_orange', 'PT_Gas2')
    parts.build_gas_bottle(M, coll, -4.28, 18.12, 'enamel_green', 'PT_Gas3')
    # hose reel + crates along the west apron
    parts.build_hose_reel(M, coll, -4.1, 2.6, 0.55, 'PT_HoseReel')
    parts.build_crate(M, coll, -4.3, 5.3, z, rot_z=0.25, name='PT_Crate4')
    parts.build_crate(M, coll, -4.35, 6.12, z, rot_z=-0.06, name='PT_Crate5', size=(0.66, 0.66, 0.56))
    parts.build_pallet(M, coll, -4.2, 9.4, z, 1.57, 'PT_Pallet4')
    box('PT_Carton3', (0.56, 0.46, 0.36), (-4.2, 9.4, z + 0.118 + 0.18), M['cardboard'], coll, bevel=0.02,
        rot=(0, 0, 0.2))


# ---------------------------------------------------------------------------
# Lights / world / camera / render
# ---------------------------------------------------------------------------

def _look_at(ob, target):
    d = Vector(target) - Vector(ob.location)
    ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def _area(name, loc, target, energy, size, color, coll):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.energy = energy
    ld.shape = 'DISK'
    ld.size = size
    ld.color = hexcol(color)[:3]
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    coll.objects.link(ob)
    _look_at(ob, target)
    return ob


def _spot(name, loc, target, energy, size_rad, blend, color, coll, radius=0.22):
    ld = bpy.data.lights.new(name, 'SPOT')
    ld.energy = energy
    ld.spot_size = size_rad
    ld.spot_blend = blend
    ld.shadow_soft_size = radius
    ld.color = hexcol(color)[:3]
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    coll.objects.link(ob)
    _look_at(ob, target)
    return ob


def build_lights(scene, coll, shot, ex=0.0):
    w = bpy.data.worlds.new('PT_World')
    w.use_nodes = True
    bg = next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs['Color'].default_value = hexcol('#0B0D13')
    bg.inputs['Strength'].default_value = 0.22
    scene.world = w

    _area('PT_Key', (18.5, -9.0, 13.0), (9.0, 9.0, 1.0), 4200.0, 7.0, '#FFF4E6', coll)
    _area('PT_Rim', (-1.5, 21.8, 9.6), (9.0, 9.0, 1.4), 2300.0, 5.0, '#D8DEE6', coll)
    _area('PT_Fill', (-7.0, 1.0, 7.0), (8.5, 10.0, 1.0), 750.0, 8.0, '#E8ECF2', coll)

    lift = 1.2 * ex
    for i, ly in enumerate(HALL_Y):
        _spot(f'PT_HighBay{i + 1}', (AISLE_X, ly, 4.56 + lift), (AISLE_X, ly, 0.0), 1150.0, math.radians(74), 0.75,
              '#FFEFD8', coll, radius=0.25)

    if shot == 'bottleneck':
        _area('PT_Kicker', (8.2, 8.6, 3.4), (3.375, 13.5, 1.2), 420.0, 2.6, '#FFE6C8', coll)
        _area('PT_BackRim', (0.2, 17.5, 4.2), (3.375, 13.5, 1.3), 380.0, 2.2, '#DCE6F2', coll)
    if shot == 'topdown':
        _area('PT_TopSoft', (9.0, 9.0, 22.0), (9.0, 9.0, 0.0), 1000.0, 16.0, '#FFF6EA', coll)


def set_camera(scene, coll, shot):
    cd = bpy.data.cameras.new('PT_Cam_' + shot)
    cam = bpy.data.objects.new('PT_Cam_' + shot, cd)
    coll.objects.link(cam)
    scene.camera = cam
    cd.clip_start = 0.1
    cd.clip_end = 400.0
    if shot == 'topdown':
        cd.type = 'ORTHO'
        cd.ortho_scale = 21.6
        cam.location = (9.0, 9.0, 34.0)
        cam.rotation_euler = (0.0, 0.0, 0.0)
        return cam, (1600, 1600)
    cd.sensor_fit = 'VERTICAL'
    if shot == 'hero':
        tx, ty, tz, theta, elev, rad, fov = 8.9, 9.3, 1.0, 0.72, 0.44, 18.8, 30.0
    elif shot == 'cutaway':
        tx, ty, tz, theta, elev, rad, fov = 9.0, 9.0, 1.1, 0.78, 0.62, 16.4, 34.0
    elif shot == 'bottleneck':
        tx, ty, tz, theta, elev, rad, fov = 3.375, 13.5, 1.15, 0.9273, 0.40, 7.35, 30.0
    else:
        raise ValueError('unknown shot ' + shot)
    cam.location = (tx + rad * math.cos(elev) * math.sin(theta),
                    ty - rad * math.cos(elev) * math.cos(theta),
                    tz + rad * math.sin(elev))
    cd.angle = math.radians(fov)
    _look_at(cam, (tx, ty, tz))
    return cam, (1920, 1080)


def setup_render(scene, res, samples=128, exposure=0.3, look='AgX - Medium High Contrast'):
    scene.render.engine = 'CYCLES'
    device = 'CPU'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'OPTIX'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = (d.type == 'OPTIX')
        if any(d.use for d in prefs.devices):
            device = 'GPU'
            scene.cycles.denoiser = 'OPTIX'
    except Exception as e:  # pragma: no cover
        print('GPU setup failed, using CPU:', e)
    scene.cycles.device = device
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 6
    scene.cycles.transparent_max_bounces = 24
    scene.cycles.sample_clamp_indirect = 6.0
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    scene.render.film_transparent = False
    scene.render.use_file_extension = True
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = look
    except Exception as e:
        print('look fallback:', e)
    scene.view_settings.exposure = exposure
    return device


def setup_compositor(scene, strength=0.30, threshold=1.0, size=0.55):
    try:
        ng = bpy.data.node_groups.new('PT_Comp', 'CompositorNodeTree')
        ng.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
        rl = ng.nodes.new('CompositorNodeRLayers')
        rl.scene = scene
        gl = ng.nodes.new('CompositorNodeGlare')
        gl.inputs['Type'].default_value = 'Bloom'
        gl.inputs['Threshold'].default_value = threshold
        gl.inputs['Strength'].default_value = strength
        gl.inputs['Size'].default_value = size
        out = ng.nodes.new('NodeGroupOutput')
        ng.links.new(rl.outputs['Image'], gl.inputs['Image'])
        ng.links.new(gl.outputs['Image'], out.inputs[0])
        scene.compositing_node_group = ng
        scene.render.use_compositing = True
        return True
    except Exception as e:  # pragma: no cover
        print('compositor skipped:', e)
        return False


# ---------------------------------------------------------------------------
# Scene assembly
# ---------------------------------------------------------------------------

def build_scene(shot='hero', samples=128, log=print):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = 'PaperTwin_' + shot
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0

    cut = (shot == 'cutaway')
    ex = 1.0 if cut else 0.0
    hide_roof = (shot == 'topdown')

    M = extra_materials(lib.build_materials())

    c_ground = get_coll('PT_Ground')
    c_hall = get_coll('PT_Hall')
    c_struct = get_coll('PT_Structure')
    c_walls = get_coll('PT_InnerWalls')
    c_pipes = get_coll('PT_Pipes')
    c_mach = get_coll('PT_Machines')
    c_props = get_coll('PT_Props')
    c_light = get_coll('PT_Lights')
    c_cam = get_coll('PT_Cameras')

    build_ground(M, c_ground)
    build_hall(M, c_hall, c_struct, ex=ex, hide_roof=hide_roof)
    cones = build_lamps(M, c_struct, ex=ex, hide_roof=hide_roof)
    build_inner_walls(M, c_walls)
    build_pipes(M, c_pipes)
    build_rail(M, c_pipes)
    build_dressing(M, c_props)

    for m in MACHINES:
        mc = get_coll(f"{m['prefix']}_{m['key']}", c_mach)
        root = lib.empty(f"{m['prefix']}_{m['key']}", mc, loc=(m['x'], m['y'], 0.0))
        m['builder'](M, mc, root, ex=ex, cut=cut)

    parts.build_operator(M, c_props, 6.15, 10.15, rot_z=math.radians(205))

    build_lights(scene, c_light, shot, ex=ex)
    cam, res = set_camera(scene, c_cam, shot)
    device = setup_render(scene, res, samples=samples, exposure=(0.40 if shot == 'topdown' else 0.30))
    comp = setup_compositor(scene)

    meshes = [o for o in scene.objects if o.type == 'MESH']
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes)
    log(f"[build] shot={shot} ex={ex} objects={len(scene.objects)} meshes={len(meshes)} tris={tris} "
        f"materials={len(bpy.data.materials)} device={device} comp={comp} res={res[0]}x{res[1]}")
    return dict(scene=scene, cam=cam, res=res, cones=cones, meshes=meshes, materials=M, tris=tris)


if __name__ == '__main__':
    info = build_scene('hero', samples=16)
    print('scene built ok:', len(info['meshes']), 'meshes')
