"""Paper Twin — machine, operator and set-dressing builders for the Sunsari PET diorama.

All machine parts are built in machine-local coordinates (origin = footprint centre on
the floor, -Y = operator/front side) and parented to an Empty so the whole unit can be
moved, exploded or exported on its own.
"""
import math
import lib
from mathutils import Vector, Euler

GHOST_MAP = {
    'enamel': 'ghost_enamel', 'enamel_blue': 'ghost_blue', 'enamel_green': 'ghost_green',
    'glass_guard': 'ghost_guard', 'clad': 'ghost_enamel',
}
FRONT = (math.radians(90), 0.0, 0.0)  # rotate a Z-cylinder so it faces -Y


class Rig:
    """Builds parts in machine-local coordinates, parented to root."""

    def __init__(self, M, coll, root, ex=0.0, cut=False, prefix=''):
        self.M, self.coll, self.root, self.ex, self.cut, self.prefix = M, coll, root, ex, cut, prefix
        self.objs = []

    def _name(self, name):
        return f"{self.prefix}_{name}" if self.prefix else name

    def _reg(self, ob, ex=(0, 0, 0), ghost=None):
        d = Vector(ex)
        if d.length > 0 and self.ex:
            ob.location = Vector(ob.location) + d * self.ex
        if ghost and self.cut:
            ob.data.materials.clear()
            ob.data.materials.append(self.M[GHOST_MAP.get(ghost, ghost)])
        self.objs.append(ob)
        return ob

    def box(self, name, size, loc, mat, bevel=0.0, rot=(0, 0, 0), ex=(0, 0, 0), ghost=None, seg=2):
        ob = lib.box(self._name(name), size, loc, self.M[mat], self.coll, rot, bevel, seg, self.root)
        return self._reg(ob, ex, ghost)

    def cyl(self, name, r1, r2, depth, loc, mat, axis='z', segs=24, bevel=0.0, rot=None, ex=(0, 0, 0), ghost=None):
        ob = lib.cyl(self._name(name), r1, r2, depth, loc, self.M[mat], self.coll, axis, segs, bevel, 1, self.root, rot)
        return self._reg(ob, ex, ghost)

    def lathe(self, name, profile, loc, mat, segs=32, axis='z', rot=None, cap=True, angle=40.0, ex=(0, 0, 0),
              ghost=None):
        ob = lib.lathe(self._name(name), profile, loc, self.M[mat], self.coll, segs, axis, self.root, cap, True,
                       angle, rot)
        return self._reg(ob, ex, ghost)

    def sphere(self, name, r, loc, mat, scale=(1, 1, 1), segs=16, rings=10, rot=(0, 0, 0), ex=(0, 0, 0),
               ghost=None):
        ob = lib.sphere(self._name(name), r, loc, self.M[mat], self.coll, segs, rings, scale, self.root, rot)
        return self._reg(ob, ex, ghost)

    def torus(self, name, R, r, loc, mat, axis='z', maj=24, mn=10, rot=None, ex=(0, 0, 0), ghost=None):
        ob = lib.torus(self._name(name), R, r, loc, self.M[mat], self.coll, axis, maj, mn, self.root, rot)
        return self._reg(ob, ex, ghost)

    def pipe(self, name, pts, radius, mat, res=7, segs=12, taper=None, ex=(0, 0, 0), ghost=None):
        ob = lib.pipe(self._name(name), pts, radius, self.M[mat], self.coll, self.root, res, segs, True, taper)
        return self._reg(ob, ex, ghost)

    def beam(self, name, p1, p2, thick, mat, ex=(0, 0, 0), ghost=None, bevel=0.0):
        p1, p2 = Vector(p1), Vector(p2)
        d = p2 - p1
        L = d.length
        q = d.to_track_quat('Z', 'Y')
        size = (thick, thick, L) if isinstance(thick, (int, float)) else (thick[0], thick[1], L)
        ob = lib.box(self._name(name), size, (p1 + p2) * 0.5, self.M[mat], self.coll, q.to_euler(), bevel, 2,
                     self.root)
        return self._reg(ob, ex, ghost)


# ---------------------------------------------------------------------------
# Shared sub-assemblies
# ---------------------------------------------------------------------------

def add_andon(rig, x, y, lit='green', pole_top=1.74):
    """Stack light pole: red (top) / amber / green (bottom)."""
    rig.cyl('andon_base', 0.055, 0.06, 0.06, (x, y, 0.21), 'steel_dark', segs=16)
    rig.cyl('andon_pole', 0.022, 0.022, pole_top - 0.24, (x, y, (pole_top + 0.24) / 2), 'steel', segs=12)
    zs = [pole_top + 0.05, pole_top + 0.18, pole_top + 0.31]
    mats = ['em_red_off', 'em_amber_off', 'em_green_off']
    idx = {'red': 0, 'amber': 1, 'green': 2}[lit]
    mats[idx] = {'red': 'em_red', 'amber': 'em_amber', 'green': 'em_green'}[lit]
    for k, (z, mt) in enumerate(zip(zs, mats)):
        rig.cyl(f'andon_l{k}', 0.058, 0.058, 0.105, (x, y, z), mt, segs=20, bevel=0.012)
    rig.cyl('andon_cap', 0.066, 0.05, 0.035, (x, y, pole_top + 0.39), 'graphite', segs=20)


def add_riser(rig, x, y):
    """Copper process riser from the skid to the overhead main (z = 2.30) + orange valve wheel."""
    rig.pipe('riser', [(x, y, 0.16), (x, y, 1.2), (x, y, 2.30)], 0.055, 'copper', res=6, segs=14)
    rig.cyl('riser_flange', 0.085, 0.085, 0.04, (x, y, 0.20), 'steel_dark', segs=16)
    rig.torus('riser_clamp', 0.062, 0.016, (x, y, 2.24), 'steel_dark', maj=18, mn=8)
    a = math.radians(-45)
    d = Vector((-math.sin(-a), -math.cos(a), 0))  # (-0.707, -0.707, 0)
    rot = (math.radians(90), 0, a)
    rig.cyl('valve_stem', 0.022, 0.022, 0.17, (x + d.x * 0.08, y + d.y * 0.08, 1.30), 'brass', rot=rot, segs=10)
    rig.torus('valve_wheel', 0.085, 0.017, (x + d.x * 0.18, y + d.y * 0.18, 1.30), 'orange', rot=rot, maj=20, mn=8)


def add_bottle(rig, name, x, y, z, body='pet', cap='cap_orange', h=0.30, r=0.058, label=None, ex=(0, 0, 0)):
    prof = [(0.0, 0.0), (r * 0.86, 0.0), (r, 0.016), (r, 0.50 * h), (r * 0.66, 0.68 * h), (r * 0.50, 0.78 * h),
            (r * 0.50, 0.92 * h), (r * 0.58, 0.935 * h), (r * 0.58, h), (0.0, h)]
    rig.lathe(name + '_body', prof, (x, y, z), body, segs=20, ex=ex)
    rig.cyl(name + '_cap', r * 0.62, r * 0.62, 0.04, (x, y, z + h + 0.02), cap, segs=16, bevel=0.008, ex=ex)
    if label:
        rig.cyl(name + '_label', r + 0.002, r + 0.002, 0.10, (x, y, z + 0.36 * h), 'label_paper', segs=20, ex=ex)
        rig.cyl(name + '_stripe', r + 0.004, r + 0.004, 0.028, (x, y, z + 0.39 * h), 'label_red', segs=20, ex=ex)


def add_preform(rig, name, x, y, z, mat='pet_blue', h=0.24, r=0.045, rot=(0, 0, 0), ex=(0, 0, 0)):
    prof = [(0.0, 0.0), (r * 0.9, 0.0), (r, 0.02), (r, 0.40 * h), (r * 0.58, 0.55 * h), (r * 0.58, 0.74 * h),
            (r * 0.74, 0.76 * h), (r * 0.74, 0.86 * h), (r * 0.55, 0.88 * h), (r * 0.55, h), (0.0, h)]
    rig.lathe(name, prof, (x, y, z), mat, segs=18, rot=rot, ex=ex)


def add_gauge(rig, name, x, y, z, r=0.075, ex=(0, 0, 0)):
    """Dial gauge facing -Y."""
    rig.cyl(name + '_body', r, r, 0.035, (x, y, z), 'steel_dark', rot=FRONT, segs=24, ex=ex)
    rig.cyl(name + '_face', r * 0.9, r * 0.9, 0.012, (x, y - 0.018, z), 'dial', rot=FRONT, segs=24, ex=ex)
    rig.torus(name + '_rim', r + 0.002, 0.012, (x, y - 0.02, z), 'chrome', rot=FRONT, maj=24, mn=8, ex=ex)
    rig.box(name + '_needle', (0.012, 0.012, r * 0.82), (x + r * 0.14, y - 0.03, z + r * 0.2), 'needle',
            rot=(0, math.radians(32), 0), ex=ex)


def add_hmi(rig, name, x, y, z, w=0.40, h=0.28, tint='screen_ui', ex=(0, 0, 0), ghost=None):
    """Bezel + emissive screen + UI bars, facing -Y."""
    rig.box(name + '_bezel', (w + 0.07, 0.055, h + 0.07), (x, y, z), 'graphite', bevel=0.015, ex=ex, ghost=ghost)
    rig.box(name + '_scr', (w, 0.02, h), (x, y - 0.026, z), 'screen', ex=ex, ghost=ghost)
    rig.box(name + '_ui1', (w * 0.52, 0.012, h * 0.16), (x - w * 0.19, y - 0.036, z + h * 0.24), tint, ex=ex)
    rig.box(name + '_ui2', (w * 0.34, 0.012, h * 0.12), (x - w * 0.28, y - 0.036, z - h * 0.04), tint, ex=ex)
    rig.box(name + '_ui3', (w * 0.80, 0.012, h * 0.07), (x, y - 0.036, z - h * 0.26), 'screen_ui2', ex=ex)
    rig.box(name + '_ui4', (w * 0.22, 0.012, h * 0.34), (x + w * 0.30, y - 0.036, z + h * 0.02), 'screen_ui3', ex=ex)


# ---------------------------------------------------------------------------
# 1. Blow Moulder 1  (moulder — bottleneck)
# ---------------------------------------------------------------------------

def build_moulder(M, coll, root, ex=0.0, cut=False):
    r = Rig(M, coll, root, ex, cut, 'Moulder')
    H = (0, 0, 0.35)   # housing lift
    G = (0, 0, 0.55)   # guard lift
    S = (0, 0, 0.18)   # sub-assembly lift

    # --- skid ---
    r.box('skid', (2.02, 2.02, 0.16), (0, 0, 0.10), 'graphite', bevel=0.025)
    r.box('skid_hazard', (1.72, 0.02, 0.085), (0, -1.015, 0.10), 'hazard')
    for sx in (-1, 1):
        for sy in (-1, 1):
            r.cyl('foot', 0.085, 0.10, 0.03, (sx * 0.88, sy * 0.88, 0.012), 'steel_dark', segs=16)
            r.cyl('bolt', 0.035, 0.035, 0.05, (sx * 0.90, sy * 0.55, 0.20), 'steel_mid', segs=12)
            r.cyl('bolt', 0.035, 0.035, 0.05, (sx * 0.45, sy * 0.90, 0.20), 'steel_mid', segs=12)

    # --- extruded aluminium housing (ghosted + lifted in cutaway) ---
    r.box('housing', (1.08, 0.92, 1.42), (-0.42, 0.42, 0.89), 'enamel', bevel=0.035, ex=H, ghost='enamel')
    r.box('housing_cap', (1.13, 0.97, 0.075), (-0.42, 0.42, 1.625), 'steel_mid', bevel=0.02, ex=H)
    r.box('housing_base_trim', (1.11, 0.95, 0.05), (-0.42, 0.42, 0.205), 'steel_dark', bevel=0.012, ex=H)
    r.box('signal_strip', (1.0, 0.022, 0.05), (-0.42, -0.048, 1.47), 'orange', ex=H)
    # louvre slats on the left flank
    for i in range(6):
        r.box(f'louvre{i}', (0.03, 0.62, 0.036), (-0.975, 0.42, 0.42 + i * 0.085), 'steel_dark', ex=H)
    # HMI on housing front (kept clear of the heater cage)
    add_hmi(r, 'hmi', -0.13, -0.048, 1.27, w=0.32, h=0.24, tint='screen_ui', ex=H, ghost='enamel')
    # e-stop + selector buttons
    r.cyl('estop_base', 0.062, 0.062, 0.03, (0.0, -0.05, 1.01), 'safety_yellow', rot=FRONT, segs=20, ex=H)
    r.cyl('estop', 0.042, 0.042, 0.05, (0.0, -0.085, 1.01), 'estop', rot=FRONT, segs=20, ex=H)
    for i, mk in enumerate(('led_green', 'led_amber', 'led_red')):
        r.cyl(f'btn{i}', 0.024, 0.024, 0.03, (-0.30 + i * 0.075, -0.05, 1.02), mk, rot=FRONT,
              segs=14, ex=H)

    # --- vertical accumulator / conditioning vessel (solid internals) ---
    prof = [(0.0, 0.18), (0.46, 0.18), (0.46, 0.27), (0.37, 0.30), (0.37, 0.62), (0.435, 0.64), (0.435, 0.72),
            (0.37, 0.74), (0.37, 1.22), (0.435, 1.24), (0.435, 1.32), (0.37, 1.34), (0.37, 1.70), (0.33, 1.79),
            (0.22, 1.85), (0.22, 1.97), (0.275, 1.99), (0.275, 2.05), (0.16, 2.07), (0.0, 2.07)]
    r.lathe('vessel', prof, (0.50, 0.42, 0.0), 'steel', segs=36, angle=38)
    for i in range(10):  # flange bolts on the mid ring
        a = 2 * math.pi * i / 10
        r.cyl('flange_bolt', 0.02, 0.02, 0.09, (0.50 + 0.40 * math.cos(a), 0.42 + 0.40 * math.sin(a), 0.68),
              'steel_dark', segs=8)
    r.torus('heat_band_a', 0.382, 0.022, (0.50, 0.42, 0.94), 'copper', maj=32, mn=10)
    r.torus('heat_band_b', 0.382, 0.022, (0.50, 0.42, 1.52), 'copper', maj=32, mn=10)
    add_gauge(r, 'vessel_gauge', 0.50, 0.42 - 0.40, 1.60, r=0.07)

    # --- preform heater tube with glowing bands + amber guard ---
    hprof = [(0.0, 0.18), (0.30, 0.18), (0.30, 0.25), (0.24, 0.27), (0.24, 1.02), (0.30, 1.04), (0.30, 1.10),
             (0.20, 1.12), (0.20, 1.17), (0.0, 1.17)]
    hc = (-0.66, -0.45)
    r.lathe('heater', hprof, (hc[0], hc[1], 0.0), 'titanium', segs=28)
    for i, z in enumerate((0.40, 0.55, 0.70, 0.85, 1.00)):
        r.torus(f'heater_band{i}', 0.252, 0.024, (hc[0], hc[1], z), 'heat', maj=28, mn=8)
    add_preform(r, 'heater_preform', hc[0], hc[1], 1.17, mat='pet_blue', h=0.25, r=0.05)
    # guard cage (lifts + clears in cutaway)
    hw = 0.30
    for sx in (-1, 1):
        for sy in (-1, 1):
            r.box('cage_post', (0.04, 0.04, 1.16), (hc[0] + sx * hw, hc[1] + sy * hw, 0.76), 'galv', ex=G)
    for sy in (-1, 1):
        r.box('cage_top', (2 * hw + 0.04, 0.04, 0.04), (hc[0], hc[1] + sy * hw, 1.34), 'galv', ex=G)
    for sx in (-1, 1):
        r.box('cage_top', (0.04, 2 * hw + 0.04, 0.04), (hc[0] + sx * hw, hc[1], 1.34), 'galv', ex=G)
    r.box('cage_mid', (2 * hw + 0.02, 0.022, 0.03), (hc[0], hc[1] - hw, 0.74), 'galv', ex=G)
    r.box('cage_panel_front', (2 * hw - 0.02, 0.016, 0.98), (hc[0], hc[1] - hw - 0.002, 0.80), 'glass_guard', ex=G,
          ghost='glass_guard')
    r.box('cage_panel_left', (0.016, 2 * hw - 0.02, 0.98), (hc[0] - hw - 0.002, hc[1], 0.80), 'glass_guard', ex=G,
          ghost='glass_guard')

    # --- outfeed conveyor with preforms (front right) ---
    cy = -0.80
    r.box('conv_rail_l', (1.12, 0.05, 0.13), (0.46, cy - 0.24, 0.79), 'alu', bevel=0.01)
    r.box('conv_rail_r', (1.12, 0.05, 0.13), (0.46, cy + 0.24, 0.79), 'alu', bevel=0.01)
    r.box('conv_belt', (1.08, 0.44, 0.03), (0.46, cy, 0.865), 'rubber')
    r.box('conv_orange', (1.10, 0.016, 0.035), (0.46, cy - 0.27, 0.85), 'orange')
    for lx in (-0.04, 0.96):
        for ly in (-0.21, 0.21):
            r.box('conv_leg', (0.05, 0.05, 0.58), (lx, cy + ly, 0.47), 'steel_mid')
    for lx in (-0.105, 1.025):
        r.cyl('conv_roller', 0.05, 0.05, 0.48, (lx, cy, 0.885), 'steel', axis='y', segs=16)
    for i, bx in enumerate((0.10, 0.34, 0.58, 0.82)):
        add_preform(r, f'conv_preform{i}', bx, cy, 0.88, mat='pet_blue', h=0.25, r=0.048)

    # --- 2-bone articulated arm on housing roof (lifts with sub-assembly) ---
    ax, ay = -0.18, 0.28
    r.cyl('arm_base', 0.15, 0.16, 0.10, (ax, ay, 1.715), 'steel_dark', segs=24, ex=S)
    r.cyl('arm_base_ring', 0.175, 0.175, 0.03, (ax, ay, 1.685), 'orange', segs=24, ex=S)
    p_sh = Vector((ax, ay, 1.80))
    p_el = Vector((ax + 0.31, ay, 2.125))
    p_wr = Vector((ax + 0.60, ay - 0.36, 1.86))
    r.sphere('arm_shoulder', 0.11, p_sh, 'steel_dark', ex=S)
    r.beam('arm_bone1', p_sh, p_el, 0.095, 'enamel', ex=S, bevel=0.02)
    r.cyl('arm_servo1', 0.05, 0.05, 0.26, p_sh + (p_el - p_sh) * 0.45 + Vector((0.08, 0.0, 0.035)), 'steel_mid',
          rot=(0, math.radians(42), 0), segs=14, ex=S)
    r.cyl('arm_servo1_cap', 0.055, 0.055, 0.045, p_sh + (p_el - p_sh) * 0.80 + Vector((0.08, 0.0, 0.035)), 'orange',
          rot=(0, math.radians(42), 0), segs=14, ex=S)
    r.sphere('arm_elbow', 0.095, p_el, 'steel_dark', ex=S)
    r.beam('arm_bone2', p_el, p_wr, 0.08, 'steel', ex=S, bevel=0.018)
    r.box('arm_gripper', (0.17, 0.12, 0.095), p_wr + Vector((0.02, -0.02, -0.035)), 'graphite', bevel=0.018, ex=S)
    r.box('arm_finger_a', (0.032, 0.032, 0.12), p_wr + Vector((-0.035, -0.03, -0.125)), 'orange', ex=S)
    r.box('arm_finger_b', (0.032, 0.032, 0.12), p_wr + Vector((0.075, -0.03, -0.125)), 'orange', ex=S)

    # --- process piping ---
    r.pipe('pipe_top', [(0.50, 0.42, 2.05), (0.50, 0.42, 2.12), (0.36, 0.42, 2.15), (0.10, 0.42, 2.15),
                        (0.02, 0.42, 1.98)], 0.042, 'copper', res=8, segs=14)
    r.pipe('pipe_heater', [(hc[0], hc[1], 1.15), (hc[0], hc[1], 1.28), (hc[0], -0.20, 1.38), (hc[0], -0.07, 1.38)],
           0.032, 'steel', res=8, segs=12)
    r.pipe('pipe_side', [(0.16, 0.30, 1.32), (0.16, 0.02, 1.32), (0.10, -0.07, 1.32)], 0.028, 'steel', res=8, segs=12)
    r.torus('pipe_clamp', 0.05, 0.016, (0.50, 0.42, 2.12), 'steel_dark', maj=16, mn=8)

    # --- andon + riser ---
    add_andon(r, 0.94, 0.94, lit='red')
    add_riser(r, 0.88, 0.88)
    return r.objs


# ---------------------------------------------------------------------------
# 2. Capsule Press  (press)
# ---------------------------------------------------------------------------

def build_press(M, coll, root, ex=0.0, cut=False):
    r = Rig(M, coll, root, ex, cut, 'Press')
    H = (0, 0, 0.35)
    G = (0, 0, 0.55)
    S = (0, 0, 0.18)

    r.box('skid', (2.02, 2.02, 0.16), (0, 0, 0.10), 'graphite', bevel=0.025)
    r.box('skid_hazard', (1.72, 0.02, 0.085), (0, -1.015, 0.10), 'hazard')
    for sx in (-1, 1):
        for sy in (-1, 1):
            r.cyl('foot', 0.085, 0.10, 0.03, (sx * 0.88, sy * 0.88, 0.012), 'steel_dark', segs=16)

    # base bolster + lower die
    r.box('bolster', (1.52, 1.22, 0.22), (0, 0.05, 0.29), 'enamel_blue', bevel=0.03, ghost='enamel_blue', ex=H)
    r.box('die_lower', (0.86, 0.72, 0.10), (0, 0.05, 0.45), 'steel', bevel=0.015, ex=S)
    r.box('signal_strip', (1.3, 0.022, 0.05), (0, -0.565, 0.36), 'orange', ex=H)

    # four chrome tie columns
    cols = [(-0.55, -0.35), (0.55, -0.35), (-0.55, 0.45), (0.55, 0.45)]
    for cx, cy in cols:
        r.cyl('tie_col', 0.066, 0.066, 1.52, (cx, cy, 1.16), 'chrome', segs=20)
        r.cyl('tie_nut', 0.105, 0.105, 0.07, (cx, cy, 1.92), 'steel_dark', segs=6)
        r.cyl('tie_collar', 0.11, 0.11, 0.10, (cx, cy, 0.44), 'steel_dark', segs=18)

    # moving crosshead + upper die (sub-assembly)
    r.box('crosshead', (1.30, 1.00, 0.17), (0, 0.05, 1.10), 'steel', bevel=0.02, ex=S)
    for cx, cy in cols:
        r.cyl('cross_boss', 0.105, 0.105, 0.19, (cx, cy, 1.10), 'steel_dark', segs=18, ex=S)
    r.box('die_upper', (0.84, 0.70, 0.10), (0, 0.05, 0.98), 'steel_dark', bevel=0.015, ex=S)

    # hydraulic cylinder + chrome ram
    r.cyl('hyd_cyl', 0.195, 0.195, 0.62, (0, 0.05, 1.58), 'steel_mid', segs=28, ex=S)
    r.cyl('hyd_flange_top', 0.245, 0.245, 0.05, (0, 0.05, 1.87), 'steel_dark', segs=28, ex=S)
    r.cyl('hyd_flange_bot', 0.235, 0.235, 0.05, (0, 0.05, 1.30), 'steel_dark', segs=28, ex=S)
    r.cyl('hyd_ram', 0.09, 0.09, 0.24, (0, 0.05, 1.20), 'chrome', segs=20, ex=S)
    for sx in (-1, 1):
        r.cyl('servo', 0.06, 0.06, 0.42, (sx * 0.40, -0.42, 1.55), 'steel', segs=18, ex=S)
        r.cyl('servo_cap', 0.068, 0.068, 0.05, (sx * 0.40, -0.42, 1.79), 'orange', segs=18, ex=S)

    # upper crosshead (ghosted + lifted in cutaway)
    r.box('top_crown', (1.52, 1.16, 0.26), (0, 0.05, 2.02), 'enamel_blue', bevel=0.035, ex=H, ghost='enamel_blue')
    r.box('top_strip', (1.34, 0.022, 0.05), (0, -0.538, 2.09), 'orange', ex=H)
    add_gauge(r, 'press_gauge', 0.36, -0.53, 2.02, r=0.07, ex=H)

    # hopper at the back
    hprof = [(0.0, 1.05), (0.085, 1.05), (0.085, 1.11), (0.33, 1.60), (0.36, 1.61), (0.36, 1.67), (0.0, 1.67)]
    r.lathe('hopper', hprof, (0, 0.66, 0.0), 'galv', segs=24, angle=30)
    r.box('hopper_bracket', (0.5, 0.08, 0.08), (0, 0.66, 1.12), 'steel_dark')

    # light-curtain posts (safety yellow + amber strip) — lift as guards
    for sx in (-1, 1):
        r.box('curtain_post', (0.055, 0.055, 1.06), (sx * 0.74, -0.54, 0.72), 'safety_yellow', bevel=0.01, ex=G)
        r.box('curtain_strip', (0.014, 0.022, 0.82), (sx * 0.74, -0.57, 0.74), 'led_amber', ex=G)
        r.box('curtain_foot', (0.14, 0.14, 0.03), (sx * 0.74, -0.54, 0.195), 'steel_dark', ex=G)

    # amber guard panels on the right flank + back (lift + clear in cutaway)
    r.box('guard_front', (0.024, 0.78, 1.02), (0.90, 0.24, 0.86), 'glass_guard', ex=G, ghost='glass_guard')
    for gy in (-0.16, 0.64):
        r.box('guard_post', (0.04, 0.04, 1.10), (0.90, gy, 0.86), 'galv', ex=G)
    r.box('guard_rail', (0.04, 0.84, 0.04), (0.90, 0.24, 1.38), 'galv', ex=G)

    # outfeed conveyor with caps / bottles
    cy = -0.80
    r.box('conv_rail_l', (1.30, 0.05, 0.12), (0.36, cy - 0.20, 0.79), 'alu', bevel=0.01)
    r.box('conv_rail_r', (1.30, 0.05, 0.12), (0.36, cy + 0.20, 0.79), 'alu', bevel=0.01)
    r.box('conv_belt', (1.26, 0.36, 0.03), (0.36, cy, 0.86), 'rubber')
    r.box('conv_orange', (1.28, 0.016, 0.032), (0.36, cy - 0.23, 0.845), 'orange')
    for lx in (-0.22, 0.94):
        for ly in (-0.17, 0.17):
            r.box('conv_leg', (0.05, 0.05, 0.60), (lx, cy + ly, 0.46), 'steel_mid')
    for i, bx in enumerate((-0.06, 0.20, 0.46, 0.72)):
        if i % 2 == 0:
            r.cyl(f'cap{i}', 0.05, 0.05, 0.11, (bx, cy, 0.935), 'cap_blue', segs=18, bevel=0.012)
        else:
            add_bottle(r, f'bottle{i}', bx, cy, 0.875, body='pet', cap='cap_orange', h=0.28, r=0.055)

    # HMI pedestal front-right
    r.cyl('hmi_pole', 0.03, 0.03, 0.95, (0.78, -0.62, 0.66), 'steel_mid', segs=14)
    r.box('hmi_box', (0.36, 0.12, 0.28), (0.78, -0.60, 1.24), 'graphite', bevel=0.015, rot=(math.radians(-18), 0, 0))
    r.box('hmi_scr', (0.30, 0.02, 0.20), (0.78, -0.635, 1.255), 'screen_ui2', rot=(math.radians(-18), 0, 0))
    r.box('hmi_ui', (0.22, 0.012, 0.035), (0.76, -0.65, 1.29), 'screen', rot=(math.radians(-18), 0, 0))

    add_andon(r, 0.94, 0.94, lit='green')
    add_riser(r, 0.88, 0.88)
    return r.objs


# ---------------------------------------------------------------------------
# 3. Preform QC  (bench)
# ---------------------------------------------------------------------------

def build_bench(M, coll, root, ex=0.0, cut=False):
    r = Rig(M, coll, root, ex, cut, 'QC')
    S = (0, 0, 0.18)   # instruments lift
    G = (0, 0, 0.55)

    # extruded aluminium legs + shelf + stone top
    for sx in (-1, 1):
        for sy in (-1, 1):
            r.box('leg', (0.075, 0.075, 0.84), (sx * 0.86, sy * 0.36, 0.44), 'alu', bevel=0.012)
            r.box('foot', (0.11, 0.11, 0.025), (sx * 0.86, sy * 0.36, 0.012), 'steel_dark')
    r.box('shelf', (1.64, 0.66, 0.035), (0, 0, 0.30), 'steel_mid', bevel=0.01)
    r.box('top', (1.96, 0.88, 0.06), (0, 0, 0.89), 'stone', bevel=0.012)
    r.box('top_edge_orange', (1.96, 0.016, 0.026), (0, -0.444, 0.875), 'orange')
    # shelf storage: bins + a crate
    r.box('shelf_crate', (0.50, 0.42, 0.24), (-0.55, 0.0, 0.44), 'crate', bevel=0.02)
    r.box('shelf_box', (0.42, 0.36, 0.20), (0.02, 0.02, 0.42), 'cardboard', bevel=0.012)

    # overhead inspection gantry
    for sx in (-1, 1):
        r.box('gantry_post', (0.075, 0.075, 1.06), (sx * 0.90, 0.36, 1.45), 'alu', bevel=0.012)
    r.box('gantry_beam', (1.96, 0.10, 0.11), (0, 0.36, 1.97), 'alu', bevel=0.015)
    r.box('gantry_cable', (1.4, 0.05, 0.035), (0.0, 0.30, 1.90), 'rubber_hose')

    # articulated camera arm + vision head with ring light
    r.cyl('cam_carriage', 0.075, 0.075, 0.14, (0.30, 0.36, 1.88), 'steel_dark', segs=18, ex=S)
    p0 = Vector((0.30, 0.36, 1.84))
    p1 = Vector((0.42, 0.12, 1.62))
    p2 = Vector((0.16, -0.04, 1.50))
    r.beam('cam_arm1', p0, p1, 0.055, 'steel_mid', ex=S, bevel=0.012)
    r.sphere('cam_joint1', 0.062, p1, 'orange', ex=S)
    r.beam('cam_arm2', p1, p2, 0.048, 'steel_mid', ex=S, bevel=0.01)
    r.box('cam_head', (0.21, 0.17, 0.15), (0.16, -0.04, 1.42), 'graphite', bevel=0.02, ex=S)
    r.cyl('cam_lens', 0.058, 0.058, 0.10, (0.16, -0.04, 1.31), 'steel_dark', segs=20, ex=S)
    r.torus('cam_ringlight', 0.105, 0.02, (0.16, -0.04, 1.30), 'lamp_lens', maj=28, mn=10, ex=S)
    r.cyl('cam_cap', 0.04, 0.04, 0.03, (0.16, -0.04, 1.505), 'orange', segs=16, ex=S)

    # monitor on pole (back-left)
    r.cyl('mon_pole', 0.032, 0.032, 0.66, (-0.72, 0.26, 1.25), 'steel_mid', segs=14, ex=S)
    r.cyl('mon_base', 0.14, 0.14, 0.03, (-0.72, 0.26, 0.935), 'steel_dark', segs=20, ex=S)
    r.box('monitor', (0.60, 0.055, 0.38), (-0.72, 0.24, 1.64), 'graphite', bevel=0.018, ex=S)
    r.box('monitor_scr', (0.54, 0.02, 0.32), (-0.72, 0.208, 1.64), 'screen', ex=S)
    r.box('monitor_ui1', (0.30, 0.012, 0.06), (-0.82, 0.196, 1.74), 'screen_ui', ex=S)
    r.box('monitor_ui2', (0.22, 0.012, 0.045), (-0.86, 0.196, 1.65), 'screen_ui3', ex=S)
    r.box('monitor_ui3', (0.40, 0.012, 0.035), (-0.77, 0.196, 1.55), 'screen_ui2', ex=S)
    r.box('monitor_ui4', (0.10, 0.012, 0.18), (-0.56, 0.196, 1.66), 'screen_ui', ex=S)

    # part bins + preforms on the bench top (z = 0.92)
    r.box('bin_a', (0.34, 0.26, 0.15), (-0.62, -0.20, 0.995), 'crate', bevel=0.02, ex=S)
    r.box('bin_b', (0.34, 0.26, 0.15), (-0.24, -0.20, 0.995), 'crate', bevel=0.02, ex=S)
    r.box('bin_c', (0.34, 0.26, 0.15), (0.14, -0.20, 0.995), 'cardboard', bevel=0.015, ex=S)
    r.box('bin_a_lip', (0.35, 0.02, 0.03), (-0.62, -0.335, 1.06), 'safety_yellow', ex=S)
    r.box('bin_b_lip', (0.35, 0.02, 0.03), (-0.24, -0.335, 1.06), 'safety_yellow', ex=S)
    for i, px in enumerate((0.48, 0.60, 0.72)):
        add_preform(r, f'qc_preform{i}', px, -0.22, 0.92, mat='pet_blue', h=0.24, r=0.046, ex=S)
    add_bottle(r, 'qc_bottle0', 0.84, -0.22, 0.92, body='pet', cap='cap_orange', h=0.30, r=0.058, ex=S)
    add_bottle(r, 'qc_bottle1', 0.72, -0.02, 0.92, body='pet', cap='cap_orange', h=0.30, r=0.058, label=True, ex=S)
    add_preform(r, 'qc_preform_lying', 0.50, 0.02, 0.965, mat='pet_blue', h=0.24, r=0.046,
                rot=(0, math.radians(90), math.radians(25)), ex=S)

    # small operator panel on the front edge
    r.box('panel', (0.30, 0.05, 0.20), (0.56, -0.455, 0.80), 'graphite', bevel=0.012, rot=(math.radians(-20), 0, 0))
    r.box('panel_scr', (0.24, 0.02, 0.13), (0.56, -0.485, 0.815), 'screen_ui3', rot=(math.radians(-20), 0, 0))

    add_andon(r, 0.93, 0.36, lit='green')
    add_riser(r, 0.88, 0.80)
    return r.objs


# ---------------------------------------------------------------------------
# 4. Label Line  (rack / labeler + conveyor)
# ---------------------------------------------------------------------------

def build_label(M, coll, root, ex=0.0, cut=False):
    r = Rig(M, coll, root, ex, cut, 'Label')
    H = (0, 0, 0.35)
    G = (0, 0, 0.55)

    # conveyor along X at the front
    cy = -0.55
    r.box('conv_rail_l', (2.0, 0.06, 0.14), (0, cy - 0.26, 0.83), 'alu', bevel=0.012)
    r.box('conv_rail_r', (2.0, 0.06, 0.14), (0, cy + 0.26, 0.83), 'alu', bevel=0.012)
    r.box('conv_belt', (1.96, 0.46, 0.03), (0, cy, 0.895), 'rubber')
    r.box('conv_orange', (2.0, 0.016, 0.035), (0, cy - 0.292, 0.89), 'orange')
    for lx in (-0.86, 0.86):
        for ly in (-0.22, 0.22):
            r.box('conv_leg', (0.06, 0.06, 0.74), (lx, cy + ly, 0.39), 'steel_mid')
            r.box('conv_foot', (0.12, 0.12, 0.025), (lx, cy + ly, 0.012), 'steel_dark')
    for lx in (-0.985, 0.985):
        r.cyl('conv_roller', 0.055, 0.055, 0.50, (lx, cy, 0.89), 'steel', axis='y', segs=16)

    # bottles riding the belt
    for i, bx in enumerate((-0.72, -0.42, -0.12, 0.18, 0.48, 0.78)):
        add_bottle(r, f'line_bottle{i}', bx, cy, 0.91, body='pet', cap='cap_orange', h=0.30, r=0.058,
                   label=True if i < 3 else None)

    # labeler cabinet (ghosted + lifted in cutaway) on its own plinth
    r.box('cab_plinth', (0.86, 0.70, 0.16), (0.42, 0.36, 0.08), 'graphite', bevel=0.02)
    r.box('cabinet', (0.78, 0.62, 1.32), (0.42, 0.36, 0.82), 'enamel_green', bevel=0.03, ex=H, ghost='enamel_green')
    r.box('cab_top', (0.82, 0.66, 0.06), (0.42, 0.36, 1.51), 'steel_mid', bevel=0.015, ex=H)
    r.box('cab_strip', (0.70, 0.02, 0.045), (0.42, 0.045, 1.44), 'orange', ex=H)
    # side vents
    for i in range(5):
        r.box(f'vent{i}', (0.02, 0.40, 0.035), (0.815, 0.36, 0.52 + i * 0.075), 'steel_dark', ex=H)
    # label reels on the cabinet front
    for nm, rx, rz, rr in (('reel_supply', 0.22, 1.22, 0.215), ('reel_takeup', 0.66, 1.16, 0.135)):
        r.cyl(nm + '_roll', rr, rr, 0.07, (rx, 0.03, rz), 'label_paper', axis='y', segs=28, ex=H)
        r.cyl(nm + '_disc_a', rr + 0.03, rr + 0.03, 0.014, (rx, 0.07, rz), 'alu', axis='y', segs=28, ex=H)
        r.cyl(nm + '_disc_b', rr + 0.03, rr + 0.03, 0.014, (rx, -0.01, rz), 'alu', axis='y', segs=28, ex=H)
        r.cyl(nm + '_hub', 0.05, 0.05, 0.11, (rx, 0.03, rz), 'steel_dark', axis='y', segs=18, ex=H)
        r.cyl(nm + '_hubcap', 0.032, 0.032, 0.03, (rx, -0.032, rz), 'orange', axis='y', segs=16, ex=H)
    r.box('label_web', (0.035, 0.012, 0.58), (0.40, 0.012, 0.98), 'label_paper', rot=(0, math.radians(-16), 0), ex=H)
    r.cyl('web_roller', 0.04, 0.04, 0.10, (0.44, 0.0, 0.99), 'steel', axis='y', segs=16, ex=H)
    # HMI + status LEDs on cabinet front
    add_hmi(r, 'lbl_hmi', 0.42, 0.048, 0.72, w=0.34, h=0.22, tint='screen_ui', ex=H, ghost='enamel_green')
    for i, mk in enumerate(('led_green', 'led_green', 'led_amber')):
        r.box(f'cab_led{i}', (0.05, 0.02, 0.025), (0.16 + i * 0.09, 0.04, 1.02), mk, ex=H)

    # guard panel in front of the reels (lift + clear in cutaway)
    r.box('guard_panel', (0.72, 0.02, 0.72), (0.42, -0.075, 1.12), 'glass_guard', ex=G, ghost='glass_guard')
    for gx in (0.06, 0.78):
        r.box('guard_post', (0.04, 0.04, 0.80), (gx, -0.075, 1.10), 'galv', ex=G)
    r.box('guard_rail', (0.76, 0.04, 0.04), (0.42, -0.075, 1.50), 'galv', ex=G)

    add_andon(r, 0.94, 0.94, lit='green')
    add_riser(r, 0.88, 0.88)
    return r.objs


# ---------------------------------------------------------------------------
# Operator silhouette (1.80 m scale reference)
# ---------------------------------------------------------------------------

def build_operator(M, coll, x, y, rot_z=math.radians(180)):
    root = lib.empty('PT_Operator', coll, loc=(x, y, 0), rot=(0, 0, rot_z))
    r = Rig(M, coll, root, 0.0, False, 'Op')
    for sx in (-1, 1):
        r.box('boot', (0.115, 0.27, 0.09), (sx * 0.11, -0.02, 0.045), 'rubber', bevel=0.02)
        r.cyl('leg', 0.088, 0.072, 0.84, (sx * 0.11, 0, 0.50), 'cloth', segs=16)
        r.cyl('arm', 0.062, 0.052, 0.60, (sx * 0.275, 0, 1.23), 'hivis', segs=14, rot=(0, sx * math.radians(-7), 0))
        r.sphere('hand', 0.055, (sx * 0.31, -0.01, 0.905), 'skin', segs=12, rings=8)
        r.box('shoulder', (0.14, 0.20, 0.14), (sx * 0.235, 0, 1.50), 'hivis', bevel=0.05)
    r.box('hips', (0.37, 0.23, 0.20), (0, 0, 0.94), 'cloth', bevel=0.05)
    r.box('torso', (0.45, 0.27, 0.58), (0, 0, 1.28), 'hivis', bevel=0.07, seg=3)
    r.box('band_a', (0.465, 0.285, 0.05), (0, 0, 1.13), 'hivis_band')
    r.box('band_b', (0.465, 0.285, 0.05), (0, 0, 1.37), 'hivis_band')
    r.cyl('neck', 0.055, 0.055, 0.09, (0, 0, 1.60), 'skin', segs=14)
    r.sphere('head', 0.105, (0, 0, 1.70), 'skin', scale=(1, 1, 1.12), segs=18, rings=12)
    r.sphere('helmet', 0.122, (0, 0, 1.755), 'helmet', scale=(1, 1.04, 0.86), segs=18, rings=10)
    r.cyl('helmet_brim', 0.148, 0.148, 0.022, (0, -0.01, 1.735), 'helmet', segs=20)
    r.box('helmet_ridge', (0.03, 0.24, 0.03), (0, 0, 1.85), 'helmet', bevel=0.012)
    return root


# ---------------------------------------------------------------------------
# Set dressing (outside the 18x18 slab)
# ---------------------------------------------------------------------------

def build_pallet(M, coll, x, y, z=0.0, rot_z=0.0, name='Pallet'):
    items = []
    for sx in (-0.5, 0.0, 0.5):
        items.append(((0.10, 1.0, 0.09), (sx, 0, 0.045)))
    for i in range(5):
        items.append(((0.15, 1.0, 0.028), (-0.5 + i * 0.25, 0, 0.104)))
    ob = multi_box(name, items, M['wood'], coll)
    ob.location = (x, y, z)
    ob.rotation_euler = (0, 0, rot_z)
    return ob


def build_crate(M, coll, x, y, z, size=(0.72, 0.72, 0.62), rot_z=0.0, name='Crate', mat='crate'):
    sx, sy, sz = size
    root = lib.empty(name, coll, loc=(x, y, z), rot=(0, 0, rot_z))
    lib.box(name + '_body', (sx, sy, sz), (0, 0, sz / 2), M[mat], coll, bevel=0.025, parent=root)
    for k in (-1, 1):
        lib.box(name + '_slat', (sx + 0.03, 0.05, sz * 0.82), (0, k * (sy / 2 - 0.02), sz / 2), M['wood_dark'], coll,
                bevel=0.01, parent=root)
    lib.box(name + '_lid', (sx * 0.9, sy * 0.16, 0.03), (0, 0, sz + 0.012), M['tape'], coll, parent=root)
    return root


def build_drum(M, coll, x, y, z=0.0, mat='steel_drum', name='Drum', r=0.29, h=0.88):
    prof = [(0.0, 0.0), (r * 0.94, 0.0), (r, 0.03), (r, h * 0.31), (r * 1.045, h * 0.33), (r * 1.045, h * 0.37),
            (r, h * 0.39), (r, h * 0.61), (r * 1.045, h * 0.63), (r * 1.045, h * 0.67), (r, h * 0.69), (r, h - 0.03),
            (r * 0.94, h), (r * 0.9, h), (r * 0.9, h - 0.02), (0.0, h - 0.02)]
    return lib.lathe(name, prof, (x, y, z), M[mat], coll, segs=28, angle=40)


def build_gas_bottle(M, coll, x, y, mat='enamel_blue', name='GasBottle', h=1.18, r=0.105):
    prof = [(0.0, 0.0), (r * 0.95, 0.0), (r, 0.03), (r, h * 0.72), (r * 0.86, h * 0.84), (r * 0.45, h * 0.92),
            (r * 0.3, h * 0.94), (r * 0.3, h), (0.0, h)]
    lib.lathe(name, prof, (x, y, 0.0), M[mat], coll, segs=20, angle=40)
    lib.cyl(name + '_valve', 0.035, 0.035, 0.10, (x, y, h + 0.05), M['brass'], coll, segs=12)
    lib.torus(name + '_guard', 0.07, 0.014, (x, y, h + 0.02), M['steel_dark'], coll, maj=16, mn=8)


def build_hose_reel(M, coll, x, y, z=0.55, name='HoseReel'):
    lib.torus(name + '_coil', 0.28, 0.085, (x, y, z), M['rubber_hose'], coll, rot=(0, math.radians(90), 0), maj=24, mn=10)
    lib.cyl(name + '_drum', 0.20, 0.20, 0.16, (x, y, z), M['orange'], coll, axis='y', segs=24)
    for k in (-1, 1):
        lib.box(name + '_stand', (0.05, 0.06, z), (x + k * 0.26, y, z / 2), M['steel_dark'], coll)
    lib.box(name + '_base', (0.66, 0.36, 0.04), (x, y, 0.02), M['steel_dark'], coll, bevel=0.01)


def multi_box(name, items, mat, coll, parent=None, smooth=False):
    """Build one mesh from many boxes. items: (size, loc) or (size, loc, rot)."""
    import bmesh
    bm = bmesh.new()
    for it in items:
        size, loc = it[0], it[1]
        rot = it[2] if len(it) > 2 else (0, 0, 0)
        res = bmesh.ops.create_cube(bm, size=1.0)
        vs = res['verts']
        bmesh.ops.scale(bm, vec=Vector(size), verts=vs)
        if any(rot):
            bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(rot).to_matrix(), verts=vs)
        bmesh.ops.translate(bm, vec=Vector(loc), verts=vs)
    return lib._finish(bm, name, mat, coll, (0, 0, 0), (0, 0, 0), smooth, 42.0, parent)
