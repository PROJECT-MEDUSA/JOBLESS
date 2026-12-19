"""Shared helpers for the Paper Twin Blender asset build (Blender 5.2, bpy data API only)."""
import bpy
import bmesh
import math
from mathutils import Vector, Euler, Matrix

# ---------------------------------------------------------------------------
# Colour helpers
# ---------------------------------------------------------------------------

def _s2l(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexcol(h, alpha=1.0):
    h = h.lstrip('#')
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (_s2l(r), _s2l(g), _s2l(b), alpha)


def get_coll(name, parent=None):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        (parent or bpy.context.scene.collection).children.link(c)
    return c


def empty(name, coll, loc=(0, 0, 0), rot=(0, 0, 0)):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_size = 0.3
    ob.location = loc
    ob.rotation_euler = rot
    coll.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------
# Mesh primitive helpers (bmesh)
# ---------------------------------------------------------------------------

def _bevel(bm, width, seg=2):
    if width <= 0:
        return
    try:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=width, offset_type='OFFSET',
                        segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
    except Exception as ex:  # pragma: no cover - defensive
        print("bevel skipped:", ex)


def _finish(bm, name, mat, coll, loc=(0, 0, 0), rot=(0, 0, 0), smooth=False,
            angle=38.0, parent=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if smooth:
        for f in bm.faces:
            f.smooth = True
        lim = math.radians(angle)
        for e in bm.edges:
            if len(e.link_faces) == 2:
                try:
                    if e.calc_face_angle(0.0) > lim:
                        e.smooth = False
                except ValueError:
                    pass
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if mat is not None:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    ob.rotation_euler = rot
    if parent is not None:
        ob.parent = parent
    coll.objects.link(ob)
    return ob


def box(name, size, loc=(0, 0, 0), mat=None, coll=None, rot=(0, 0, 0), bevel=0.0,
        seg=2, parent=None, smooth=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0:
        _bevel(bm, bevel, seg)
    if smooth is None:
        smooth = bevel > 0
    return _finish(bm, name, mat, coll, loc, rot, smooth, 42.0, parent)


_AXIS_ROT = {
    'x': (0.0, math.radians(90), 0.0),
    'y': (math.radians(-90), 0.0, 0.0),
    'z': (0.0, 0.0, 0.0),
    '-x': (0.0, math.radians(-90), 0.0),
    '-y': (math.radians(90), 0.0, 0.0),
}


def cyl(name, r1, r2, depth, loc, mat, coll, axis='z', segs=24, bevel=0.0, bseg=1,
        parent=None, rot=None, smooth=True, angle=38.0):
    bm = bmesh.new()
    try:
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs,
                              radius1=r1, radius2=r2, depth=depth)
    except TypeError:
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs,
                              diameter1=r1 * 2, diameter2=r2 * 2, depth=depth)
    if bevel > 0:
        _bevel(bm, bevel, bseg)
    r = rot if rot is not None else _AXIS_ROT[axis]
    if axis != 'z' or rot is not None:
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(r).to_matrix(), verts=bm.verts)
    return _finish(bm, name, mat, coll, loc, (0, 0, 0), smooth, angle, parent)


def sphere(name, r, loc, mat, coll, segs=16, rings=10, scale=(1, 1, 1), parent=None,
           rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
    if scale != (1, 1, 1):
        bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    return _finish(bm, name, mat, coll, loc, rot, True, 80.0, parent)


def lathe(name, profile, loc, mat, coll, segs=32, axis='z', parent=None, cap=True,
          smooth=True, angle=40.0, rot=None):
    """Revolve a (radius, z) profile around Z (or axis). Profile ordered bottom->top."""
    bm = bmesh.new()
    rings = []
    for (r, z) in profile:
        if r <= 1e-5:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segs),
                                        r * math.sin(2 * math.pi * i / segs), z))
                          for i in range(segs)])
    for a, b in zip(rings[:-1], rings[1:]):
        if len(a) == 1 and len(b) == 1:
            continue
        if len(a) == 1:
            for i in range(segs):
                bm.faces.new((a[0], b[i], b[(i + 1) % segs]))
        elif len(b) == 1:
            for i in range(segs):
                bm.faces.new((a[i], a[(i + 1) % segs], b[0]))
        else:
            for i in range(segs):
                bm.faces.new((a[i], a[(i + 1) % segs], b[(i + 1) % segs], b[i]))
    if cap:
        if len(rings[0]) > 1:
            c = bm.verts.new((0.0, 0.0, profile[0][1]))
            for i in range(segs):
                bm.faces.new((c, rings[0][(i + 1) % segs], rings[0][i]))
        if len(rings[-1]) > 1:
            c = bm.verts.new((0.0, 0.0, profile[-1][1]))
            for i in range(segs):
                bm.faces.new((c, rings[-1][i], rings[-1][(i + 1) % segs]))
    r = rot if rot is not None else _AXIS_ROT[axis]
    if axis != 'z' or rot is not None:
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(r).to_matrix(), verts=bm.verts)
    return _finish(bm, name, mat, coll, loc, (0, 0, 0), smooth, angle, parent)


def torus(name, R, r, loc, mat, coll, axis='z', maj=24, mn=10, parent=None, rot=None,
          smooth=True):
    bm = bmesh.new()
    grid = []
    for i in range(maj):
        th = 2 * math.pi * i / maj
        ring = []
        for j in range(mn):
            ph = 2 * math.pi * j / mn
            x = (R + r * math.cos(ph)) * math.cos(th)
            y = (R + r * math.cos(ph)) * math.sin(th)
            z = r * math.sin(ph)
            ring.append(bm.verts.new((x, y, z)))
        grid.append(ring)
    for i in range(maj):
        a, b = grid[i], grid[(i + 1) % maj]
        for j in range(mn):
            bm.faces.new((a[j], b[j], b[(j + 1) % mn], a[(j + 1) % mn]))
    rr = rot if rot is not None else _AXIS_ROT[axis]
    if axis != 'z' or rot is not None:
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Euler(rr).to_matrix(), verts=bm.verts)
    return _finish(bm, name, mat, coll, loc, (0, 0, 0), smooth, 80.0, parent)


def _catmull(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
                  (-p0 + 3 * p1 - 3 * p2 + p3) * t3)


def pipe(name, pts, radius, mat, coll, parent=None, res=7, segs=12, caps=True,
         taper=None, smooth=True):
    """Swept tube along a Catmull-Rom spline through pts (local coords)."""
    P = [Vector(p) for p in pts]
    n = len(P)
    samples = []
    for i in range(n - 1):
        p0 = P[max(i - 1, 0)]
        p1 = P[i]
        p2 = P[i + 1]
        p3 = P[min(i + 2, n - 1)]
        steps = res if i < n - 2 else res + 1
        for k in range(steps):
            t = k / res
            samples.append(_catmull(p0, p1, p2, p3, t))
    # parallel transport frames
    tangents = []
    for i in range(len(samples)):
        a = samples[max(i - 1, 0)]
        b = samples[min(i + 1, len(samples) - 1)]
        d = (b - a)
        if d.length < 1e-9:
            d = Vector((0, 0, 1))
        tangents.append(d.normalized())
    t0 = tangents[0]
    ref = Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
    nrm = (ref - t0 * ref.dot(t0)).normalized()
    bm = bmesh.new()
    rings = []
    for i, (c, t) in enumerate(zip(samples, tangents)):
        if i > 0:
            # rotate previous normal onto new tangent plane
            nrm = (nrm - t * nrm.dot(t))
            if nrm.length < 1e-6:
                ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
                nrm = ref - t * ref.dot(t)
            nrm.normalize()
        bn = t.cross(nrm).normalized()
        rad = radius
        if taper is not None:
            f = i / max(1, len(samples) - 1)
            rad = radius * (taper[0] + (taper[1] - taper[0]) * f)
        ring = []
        for j in range(segs):
            a = 2 * math.pi * j / segs
            ring.append(bm.verts.new(c + (nrm * math.cos(a) + bn * math.sin(a)) * rad))
        rings.append(ring)
    for a, b in zip(rings[:-1], rings[1:]):
        for j in range(segs):
            bm.faces.new((a[j], a[(j + 1) % segs], b[(j + 1) % segs], b[j]))
    if caps:
        c0 = bm.verts.new(samples[0])
        for j in range(segs):
            bm.faces.new((c0, rings[0][(j + 1) % segs], rings[0][j]))
        c1 = bm.verts.new(samples[-1])
        for j in range(segs):
            bm.faces.new((c1, rings[-1][j], rings[-1][(j + 1) % segs]))
    return _finish(bm, name, mat, coll, (0, 0, 0), (0, 0, 0), smooth, 60.0, parent)


def text_obj(name, body, size, loc, rot, mat, coll, extrude=0.015, parent=None):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.materials.append(mat)
    ob = bpy.data.objects.new(name, cu)
    ob.location = loc
    ob.rotation_euler = rot
    if parent is not None:
        ob.parent = parent
    coll.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------
# Material library
# ---------------------------------------------------------------------------

def _new_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    return m, nt, bsdf


def _flat(m, base, metal=0.0, rough=0.5, emit=None, emit_strength=0.0, alpha=1.0, trans=0.0):
    """Record glTF-safe constant PBR values on the material (custom props) so the
    export step can rebuild a Principled-only twin of every procedural material."""
    bc = hexcol(base) if isinstance(base, str) else base
    m["pt_base"] = [float(bc[0]), float(bc[1]), float(bc[2])]
    m["pt_metal"] = float(metal)
    m["pt_rough"] = float(rough)
    m["pt_alpha"] = float(alpha)
    m["pt_trans"] = float(trans)
    if emit is not None:
        ec = hexcol(emit) if isinstance(emit, str) else emit
        m["pt_emit"] = [float(ec[0]), float(ec[1]), float(ec[2])]
        m["pt_emit_s"] = float(emit_strength)


def mat_simple(name, color, metal=0.0, rough=0.5, emit=None, emit_strength=0.0,
               alpha=1.0, trans=0.0, ior=1.45, coat=0.0, coat_rough=0.04, spec=0.5,
               sheen=0.0):
    m, nt, b = _new_mat(name)
    _flat(m, color, metal, rough, emit, emit_strength, alpha, trans)
    b.inputs['Base Color'].default_value = hexcol(color) if isinstance(color, str) else color
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    b.inputs['IOR'].default_value = ior
    b.inputs['Alpha'].default_value = alpha
    b.inputs['Transmission Weight'].default_value = trans
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = coat_rough
    b.inputs['Specular IOR Level'].default_value = spec
    b.inputs['Sheen Weight'].default_value = sheen
    if emit is not None:
        b.inputs['Emission Color'].default_value = hexcol(emit) if isinstance(emit, str) else emit
        b.inputs['Emission Strength'].default_value = emit_strength
    m.diffuse_color = hexcol(color) if isinstance(color, str) else color
    return m


def _texcoord(nt, scale=(1, 1, 1), rot=(0, 0, 0), loc=(0, 0, 0), coords='Object'):
    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = scale
    mp.inputs['Rotation'].default_value = rot
    mp.inputs['Location'].default_value = loc
    nt.links.new(tc.outputs[coords], mp.inputs['Vector'])
    return mp


def _noise(nt, vec, scale=10.0, detail=4.0, rough=0.55, distortion=0.0):
    n = nt.nodes.new('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = scale
    n.inputs['Detail'].default_value = detail
    n.inputs['Roughness'].default_value = rough
    n.inputs['Distortion'].default_value = distortion
    if vec is not None:
        nt.links.new(vec, n.inputs['Vector'])
    return n


def _ramp(nt, fac, stops):
    r = nt.nodes.new('ShaderNodeValToRGB')
    el = r.color_ramp.elements
    el[0].position, el[0].color = stops[0][0], stops[0][1]
    el[1].position, el[1].color = stops[1][0], stops[1][1]
    for pos, col in stops[2:]:
        e = el.new(pos)
        e.color = col
    nt.links.new(fac, r.inputs['Factor'])
    return r


def _mix(nt, fac, a, b, blend='MIX'):
    mx = nt.nodes.new('ShaderNodeMixRGB')
    mx.blend_type = blend
    if isinstance(fac, (int, float)):
        mx.inputs['Factor'].default_value = fac
    else:
        nt.links.new(fac, mx.inputs['Factor'])
    for sock, v in ((mx.inputs['Color1'], a), (mx.inputs['Color2'], b)):
        if isinstance(v, (tuple, list)):
            sock.default_value = v
        else:
            nt.links.new(v, sock)
    return mx


def _bump(nt, bsdf, height, strength=0.15, distance=0.003):
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = strength
    bp.inputs['Distance'].default_value = distance
    nt.links.new(height, bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    return bp


def mat_painted(name, color, metal=0.15, rough=0.42, coat=0.15, peel=0.06, grime=0.25,
                bump_scale=55.0):
    """Painted / powder-coated enamel with orange-peel micro bump and faint grime."""
    m, nt, b = _new_mat(name)
    base = hexcol(color)
    _flat(m, base, metal, rough)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = 0.08
    mp = _texcoord(nt, scale=(1, 1, 1))
    n1 = _noise(nt, mp.outputs['Vector'], scale=2.2, detail=6.0, rough=0.6, distortion=0.4)
    n2 = _noise(nt, mp.outputs['Vector'], scale=bump_scale, detail=3.0, rough=0.5)
    dark = tuple(c * 0.72 for c in base[:3]) + (1.0,)
    gr = _ramp(nt, n1.outputs[0], [(0.36, (0, 0, 0, 1)), (0.72, (grime, grime, grime, 1))])
    mx = _mix(nt, gr.outputs['Color'], base, dark, 'MIX')
    nt.links.new(mx.outputs['Color'], b.inputs['Base Color'])
    rr = _ramp(nt, n1.outputs[0], [(0.3, (max(0.05, rough - 0.1),) * 3 + (1,)),
                                   (0.75, (min(1.0, rough + 0.14),) * 3 + (1,))])
    nt.links.new(rr.outputs['Color'], b.inputs['Roughness'])
    _bump(nt, b, n2.outputs[0], strength=peel, distance=0.0015)
    return m


def mat_brushed(name, color, rough=0.28, metal=1.0, stretch=(1.0, 28.0, 28.0), bump=0.05,
                var=0.12):
    """Brushed / machined metal with directional micro-streaks."""
    m, nt, b = _new_mat(name)
    base = hexcol(color)
    _flat(m, base, metal, rough)
    b.inputs['Metallic'].default_value = metal
    mp = _texcoord(nt, scale=stretch)
    n1 = _noise(nt, mp.outputs['Vector'], scale=14.0, detail=5.0, rough=0.6)
    n2 = _noise(nt, mp.outputs['Vector'], scale=90.0, detail=2.0, rough=0.5)
    rr = _ramp(nt, n1.outputs[0], [(0.3, (max(0.03, rough - var),) * 3 + (1,)),
                                   (0.72, (min(1.0, rough + var),) * 3 + (1,))])
    nt.links.new(rr.outputs['Color'], b.inputs['Roughness'])
    _bump(nt, b, n2.outputs[0], strength=bump, distance=0.001)
    b.inputs['Base Color'].default_value = base
    return m


def mat_metal_var(name, color, rough=0.4, metal=1.0, scale=3.0, bump=0.08, var=0.16):
    """Metal with large-scale roughness variation (used castings / plates)."""
    m, nt, b = _new_mat(name)
    _flat(m, hexcol(color), metal, rough)
    b.inputs['Base Color'].default_value = hexcol(color)
    b.inputs['Metallic'].default_value = metal
    mp = _texcoord(nt)
    n1 = _noise(nt, mp.outputs['Vector'], scale=scale, detail=7.0, rough=0.62, distortion=0.3)
    n2 = _noise(nt, mp.outputs['Vector'], scale=scale * 22, detail=3.0, rough=0.5)
    rr = _ramp(nt, n1.outputs[0], [(0.3, (max(0.05, rough - var),) * 3 + (1,)),
                                   (0.72, (min(1.0, rough + var),) * 3 + (1,))])
    nt.links.new(rr.outputs['Color'], b.inputs['Roughness'])
    _bump(nt, b, n2.outputs[0], strength=bump, distance=0.002)
    return m


def mat_concrete(name, base='#6E6B66', dark='#4B4844', speck=0.5, scale=1.0, rough=0.62,
                 bump=0.3, stains=0.35):
    """Honed concrete: cloudy stain variation + fine aggregate speckle + trowel bump."""
    m, nt, b = _new_mat(name)
    _flat(m, hexcol(base), 0.0, rough)
    mp = _texcoord(nt, scale=(scale, scale, scale))
    n_big = _noise(nt, mp.outputs['Vector'], scale=1.4, detail=8.0, rough=0.62, distortion=0.6)
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.feature = 'F1'
    vor.inputs['Scale'].default_value = 75.0
    nt.links.new(mp.outputs['Vector'], vor.inputs['Vector'])
    n_fine = _noise(nt, mp.outputs['Vector'], scale=130.0, detail=4.0, rough=0.6)
    c_base = hexcol(base)
    c_dark = hexcol(dark)
    r1 = _ramp(nt, n_big.outputs[0], [(0.3, c_dark), (0.72, c_base)])
    # aggregate speckle: voronoi distance threshold -> light specks
    rs = _ramp(nt, vor.outputs[0], [(0.0, (1, 1, 1, 1)), (0.11, (0, 0, 0, 1))])
    spec_col = (min(1, c_base[0] * 1.55 + 0.05), min(1, c_base[1] * 1.55 + 0.05),
                min(1, c_base[2] * 1.55 + 0.05), 1.0)
    mx1 = _mix(nt, speck, r1.outputs['Color'], spec_col, 'MIX')
    nt.links.new(rs.outputs['Color'], mx1.inputs['Factor'])
    # second darker aggregate
    vor2 = nt.nodes.new('ShaderNodeTexVoronoi')
    vor2.inputs['Scale'].default_value = 38.0
    nt.links.new(mp.outputs['Vector'], vor2.inputs['Vector'])
    rd = _ramp(nt, vor2.outputs[0], [(0.0, (1, 1, 1, 1)), (0.16, (0, 0, 0, 1))])
    dk = tuple(c * 0.55 for c in c_dark[:3]) + (1.0,)
    mx2 = _mix(nt, speck * 0.55, mx1.outputs['Color'], dk, 'MIX')
    nt.links.new(rd.outputs['Color'], mx2.inputs['Factor'])
    nt.links.new(mx2.outputs['Color'], b.inputs['Base Color'])
    rr = _ramp(nt, n_big.outputs[0], [(0.28, (rough - stains, rough - stains, rough - stains, 1)),
                                      (0.75, (min(1.0, rough + stains * 0.5),) * 3 + (1,))])
    nt.links.new(rr.outputs['Color'], b.inputs['Roughness'])
    b.inputs['Specular IOR Level'].default_value = 0.45
    # bump: fine grain + voronoi pits
    mixh = _mix(nt, 0.35, n_fine.outputs[0], vor.outputs[0], 'MIX')
    _bump(nt, b, mixh.outputs['Color'], strength=bump, distance=0.004)
    return m


def mat_hazard(name, yellow='#E8B414', black='#17181A', freq=11.0, rough=0.5):
    """Diagonal yellow/black hazard chevrons via object-space stripes."""
    m, nt, b = _new_mat(name)
    _flat(m, hexcol(yellow), 0.1, rough)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = 0.1
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Object'], sep.inputs['Vector'])
    add = nt.nodes.new('ShaderNodeMath')
    add.operation = 'ADD'
    nt.links.new(sep.outputs['X'], add.inputs[0])
    nt.links.new(sep.outputs['Y'], add.inputs[1])
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY'
    mul.inputs[1].default_value = freq * 2 * math.pi
    nt.links.new(add.outputs[0], mul.inputs[0])
    sin = nt.nodes.new('ShaderNodeMath')
    sin.operation = 'SINE'
    nt.links.new(mul.outputs[0], sin.inputs[0])
    gt = nt.nodes.new('ShaderNodeMath')
    gt.operation = 'GREATER_THAN'
    gt.inputs[1].default_value = 0.0
    nt.links.new(sin.outputs[0], gt.inputs[0])
    mx = _mix(nt, gt.outputs[0], hexcol(yellow), hexcol(black))
    mp = _texcoord(nt)
    n = _noise(nt, mp.outputs['Vector'], scale=18.0, detail=5.0, rough=0.6)
    _bump(nt, b, n.outputs[0], strength=0.1, distance=0.002)
    nt.links.new(mx.outputs['Color'], b.inputs['Base Color'])
    return m


def mat_wood(name, c1='#9A7F5C', c2='#6E5638', scale=3.0):
    m, nt, b = _new_mat(name)
    _flat(m, hexcol(c1), 0.0, 0.82)
    mp = _texcoord(nt, scale=(1.0, 1.0, 1.0))
    wv = nt.nodes.new('ShaderNodeTexWave')
    wv.wave_type = 'BANDS'
    wv.bands_direction = 'X'
    wv.inputs['Scale'].default_value = scale
    wv.inputs['Distortion'].default_value = 5.0
    wv.inputs['Detail'].default_value = 3.0
    nt.links.new(mp.outputs['Vector'], wv.inputs['Vector'])
    r = _ramp(nt, wv.outputs[0], [(0.2, hexcol(c2)), (0.8, hexcol(c1))])
    nt.links.new(r.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.82
    _bump(nt, b, wv.outputs[0], strength=0.25, distance=0.003)
    return m


def mat_stone(name):
    """Speckled dark granite worktop."""
    m, nt, b = _new_mat(name)
    _flat(m, hexcol('#3A3D41'), 0.0, 0.3)
    mp = _texcoord(nt, scale=(1, 1, 1))
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.inputs['Scale'].default_value = 110.0
    nt.links.new(mp.outputs['Vector'], vor.inputs['Vector'])
    n = _noise(nt, mp.outputs['Vector'], scale=3.0, detail=6.0, rough=0.6)
    r = _ramp(nt, vor.outputs[0], [(0.0, hexcol('#B9B6AE')), (0.28, hexcol('#2A2C2F')),
                                   (0.75, hexcol('#3A3D41'))])
    nt.links.new(r.outputs['Color'], b.inputs['Base Color'])
    rr = _ramp(nt, n.outputs[0], [(0.3, (0.18,) * 3 + (1,)), (0.75, (0.42,) * 3 + (1,))])
    nt.links.new(rr.outputs['Color'], b.inputs['Roughness'])
    _bump(nt, b, vor.outputs[0], strength=0.12, distance=0.001)
    return m


def mat_cone(name, color='#FFE9C8', strength=1.6, density=0.085):
    """Fake volumetric light cone: emission * facing falloff * vertical gradient, mixed over transparent."""
    m, nt, b = _new_mat(name)
    _flat(m, hexcol(color), 0.0, 0.5, emit=color, emit_strength=strength, alpha=0.10)
    nt.nodes.remove(b)
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = hexcol(color)
    em.inputs['Strength'].default_value = strength
    tr = nt.nodes.new('ShaderNodeBsdfTransparent')
    mix = nt.nodes.new('ShaderNodeMixShader')
    # vertical gradient in object space (cone built from z=-4.3 .. 0)
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Object'], sep.inputs['Vector'])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = -4.3
    mr.inputs['From Max'].default_value = 0.0
    mr.inputs['To Min'].default_value = 0.0
    mr.inputs['To Max'].default_value = 1.0
    nt.links.new(sep.outputs['Z'], mr.inputs['Value'])
    pw = nt.nodes.new('ShaderNodeMath')
    pw.operation = 'POWER'
    pw.inputs[1].default_value = 2.2
    nt.links.new(mr.outputs['Result'], pw.inputs[0])
    lw = nt.nodes.new('ShaderNodeLayerWeight')
    lw.inputs['Blend'].default_value = 0.5
    inv = nt.nodes.new('ShaderNodeMath')
    inv.operation = 'SUBTRACT'
    inv.inputs[0].default_value = 1.0
    nt.links.new(lw.outputs['Facing'], inv.inputs[1])
    fpow = nt.nodes.new('ShaderNodeMath')
    fpow.operation = 'POWER'
    fpow.inputs[1].default_value = 2.0
    nt.links.new(inv.outputs[0], fpow.inputs[0])
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY'
    nt.links.new(pw.outputs[0], mul.inputs[0])
    nt.links.new(fpow.outputs[0], mul.inputs[1])
    mul2 = nt.nodes.new('ShaderNodeMath')
    mul2.operation = 'MULTIPLY'
    mul2.inputs[1].default_value = density
    nt.links.new(mul.outputs[0], mul2.inputs[0])
    nt.links.new(mul2.outputs[0], mix.inputs['Fac'])
    nt.links.new(tr.outputs['BSDF'], mix.inputs[1])
    nt.links.new(em.outputs['Emission'], mix.inputs[2])
    nt.links.new(mix.outputs['Shader'], out.inputs['Surface'])
    return m


def build_materials():
    """Create the full named material palette. Returns dict M."""
    M = {}
    # ---- ground / markings ----
    M['concrete'] = mat_concrete('PT_ConcreteSlab', base='#6A6762', dark='#46433F', speck=0.42,
                                 scale=1.0, rough=0.56, bump=0.28, stains=0.22)
    M['apron'] = mat_concrete('PT_ConcreteApron', base='#4A4744', dark='#2E2C2A', speck=0.32,
                              scale=0.8, rough=0.7, bump=0.3, stains=0.25)
    M['pad'] = mat_concrete('PT_EquipmentPad', base='#5E5B57', dark='#3E3C39', speck=0.4,
                            scale=1.4, rough=0.52, bump=0.2, stains=0.18)
    M['joint'] = mat_simple('PT_JointFiller', '#141517', rough=0.85)
    M['lane_yellow'] = mat_painted('PT_LaneYellow', '#E3AE12', metal=0.05, rough=0.5, coat=0.1,
                                   peel=0.04, grime=0.45)
    M['orange'] = mat_painted('PT_SignalOrange', '#FF5A1F', metal=0.1, rough=0.42, coat=0.15,
                              peel=0.04, grime=0.3)
    M['bone'] = mat_painted('PT_BonePaint', '#E8E4DA', metal=0.05, rough=0.5, coat=0.08,
                            peel=0.04, grime=0.3)
    M['hazard'] = mat_hazard('PT_HazardChevron')
    M['grating'] = mat_metal_var('PT_Grating', '#3A3D40', rough=0.5, metal=0.9, scale=6.0, bump=0.3)
    # ---- structural steel ----
    M['steel'] = mat_brushed('PT_StainlessSteel', '#C2C6CA', rough=0.26, metal=1.0,
                             stretch=(1.0, 24.0, 24.0), bump=0.05)
    M['steel_mid'] = mat_metal_var('PT_SteelMid', '#6C7075', rough=0.42, metal=0.92, scale=3.5)
    M['steel_dark'] = mat_metal_var('PT_SteelDark', '#3C434C', rough=0.46, metal=0.88, scale=2.6)
    M['galv'] = mat_metal_var('PT_Galvanized', '#8E9499', rough=0.52, metal=0.85, scale=2.2, bump=0.14)
    M['titanium'] = mat_brushed('PT_Titanium', '#9A9DA1', rough=0.34, metal=1.0, stretch=(1.0, 14.0, 14.0))
    M['alu'] = mat_brushed('PT_Aluminium', '#C9CDD1', rough=0.22, metal=1.0, stretch=(1.0, 18.0, 18.0))
    M['chrome'] = mat_simple('PT_Chrome', '#E4E7EA', metal=1.0, rough=0.07)
    M['graphite'] = mat_painted('PT_Graphite', '#262A2F', metal=0.35, rough=0.48, coat=0.1, peel=0.08)
    M['cast_iron'] = mat_metal_var('PT_CastIron', '#30353A', rough=0.62, metal=0.75, scale=8.0, bump=0.3)
    M['clad'] = mat_metal_var('PT_Cladding', '#53565A', rough=0.58, metal=0.35, scale=1.2, bump=0.1)
    M['clad_rib'] = mat_metal_var('PT_CladdingRib', '#44484D', rough=0.5, metal=0.5, scale=1.2, bump=0.08)
    M['wall_base'] = mat_concrete('PT_WallPlinth', base='#4D4B4A', dark='#2F2E2D', speck=0.3,
                                  scale=1.0, rough=0.76, bump=0.3, stains=0.2)
    M['wall_panel'] = mat_concrete('PT_CutWallPanel', base='#77767A', dark='#525156', speck=0.25,
                                   scale=1.6, rough=0.7, bump=0.22, stains=0.2)
    M['wall_beam'] = mat_metal_var('PT_WallBeam', '#2F343A', rough=0.5, metal=0.75, scale=3.0)
    M['coping'] = mat_brushed('PT_CopingAlu', '#AEB2B6', rough=0.3, metal=0.95, stretch=(1.0, 10.0, 10.0))
    # ---- machine finishes ----
    M['enamel'] = mat_painted('PT_BoneEnamel', '#D2D5D3', metal=0.18, rough=0.4, coat=0.22, peel=0.05,
                              grime=0.22)
    M['enamel_blue'] = mat_painted('PT_MachineryBlue', '#46525F', metal=0.25, rough=0.42, coat=0.2,
                                   peel=0.05, grime=0.3)
    M['enamel_green'] = mat_painted('PT_MachineryGreen', '#2F5A4E', metal=0.2, rough=0.44, coat=0.2,
                                    peel=0.05, grime=0.3)
    M['safety_yellow'] = mat_painted('PT_SafetyYellow', '#E8B414', metal=0.12, rough=0.44, coat=0.15,
                                     peel=0.05, grime=0.28)
    M['guard_orange'] = mat_painted('PT_GuardAmber', '#FF8A1F', metal=0.1, rough=0.42, coat=0.15,
                                    peel=0.05, grime=0.25)
    M['rubber'] = mat_simple('PT_RubberBelt', '#15171A', rough=0.86, metal=0.02)
    M['rubber_hose'] = mat_painted('PT_RubberHose', '#1D1F22', metal=0.0, rough=0.72, coat=0.05, peel=0.12)
    M['copper'] = mat_brushed('PT_Copper', '#C97B4A', rough=0.28, metal=1.0, stretch=(1.0, 10.0, 10.0),
                              var=0.14)
    M['brass'] = mat_brushed('PT_Brass', '#C9A24A', rough=0.3, metal=1.0, stretch=(1.0, 10.0, 10.0))
    M['insul'] = mat_painted('PT_InsulationClad', '#B9BCC0', metal=0.55, rough=0.38, coat=0.1, peel=0.1)
    # ---- props / products ----
    M['wood'] = mat_wood('PT_PalletWood')
    M['wood_dark'] = mat_wood('PT_PalletWoodDark', c1='#7A6246', c2='#4F3D29')
    M['crate'] = mat_painted('PT_CrateSlate', '#3B4A5C', metal=0.05, rough=0.55, coat=0.05, peel=0.1,
                             grime=0.35)
    M['cardboard'] = mat_painted('PT_Cardboard', '#B48A5C', metal=0.0, rough=0.8, coat=0.0, peel=0.2,
                                 grime=0.35)
    M['tape'] = mat_simple('PT_PackingTape', '#C9A24A', rough=0.3, metal=0.0, coat=0.4)
    M['pet'] = mat_simple('PT_PETPlastic', '#BFE2EE', metal=0.0, rough=0.06, trans=0.72, ior=1.57,
                          coat=0.6)
    M['pet_blue'] = mat_simple('PT_PETPreform', '#7FB6D8', metal=0.0, rough=0.08, trans=0.45, ior=1.57,
                               coat=0.5)
    M['cap_orange'] = mat_simple('PT_BottleCap', '#E8531C', metal=0.0, rough=0.35)
    M['cap_blue'] = mat_simple('PT_BottleCapBlue', '#2C6FA8', metal=0.0, rough=0.35)
    M['label_paper'] = mat_simple('PT_LabelPaper', '#EDE9DF', metal=0.0, rough=0.55)
    M['label_red'] = mat_simple('PT_LabelRed', '#C8372D', metal=0.0, rough=0.5)
    M['steel_drum'] = mat_painted('PT_BarrelBlue', '#2C4E73', metal=0.3, rough=0.45, coat=0.15,
                                  peel=0.06, grime=0.4)
    M['steel_drum2'] = mat_painted('PT_BarrelGrey', '#6A6F73', metal=0.35, rough=0.48, coat=0.1,
                                   peel=0.06, grime=0.4)
    # ---- glass / screens / emissives ----
    M['glass_guard'] = mat_simple('PT_GuardPolycarb', '#E8A23A', rough=0.12, alpha=0.34, trans=0.55,
                                  ior=1.46, coat=0.3)
    M['glass_clear'] = mat_simple('PT_ClearGlass', '#CFE0EA', rough=0.04, trans=0.9, ior=1.5)
    M['screen'] = mat_simple('PT_HmiScreen', '#0E1A22', rough=0.18, metal=0.2, emit='#1E6C86',
                             emit_strength=1.6)
    M['screen_ui'] = mat_simple('PT_HmiUi', '#0A0F14', rough=0.2, emit='#5FD3E8', emit_strength=2.6)
    M['screen_ui2'] = mat_simple('PT_HmiUiAmber', '#140E06', rough=0.2, emit='#FFA630', emit_strength=2.6)
    M['screen_ui3'] = mat_simple('PT_HmiUiGreen', '#06120C', rough=0.2, emit='#3DDC97', emit_strength=2.4)
    M['screen_off'] = mat_simple('PT_MonitorOff', '#0B1016', rough=0.14, metal=0.4)
    M['led_green'] = mat_simple('PT_LedGreen', '#0A1A10', rough=0.25, emit='#3DDC97', emit_strength=9.0)
    M['led_amber'] = mat_simple('PT_LedAmber', '#1A1206', rough=0.25, emit='#FFB020', emit_strength=9.0)
    M['led_red'] = mat_simple('PT_LedRed', '#1A0806', rough=0.25, emit='#FF3B1F', emit_strength=10.0)
    M['led_blue'] = mat_simple('PT_LedBlue', '#08101A', rough=0.25, emit='#6E93B8', emit_strength=8.0)
    M['em_red'] = mat_simple('PT_AndonRed', '#200604', rough=0.2, emit='#FF2E12', emit_strength=14.0,
                             coat=0.5)
    M['em_red_off'] = mat_simple('PT_AndonRedOff', '#3A1512', rough=0.22, coat=0.5)
    M['em_amber'] = mat_simple('PT_AndonAmber', '#201204', rough=0.2, emit='#FFA51F', emit_strength=11.0,
                               coat=0.5)
    M['em_amber_off'] = mat_simple('PT_AndonAmberOff', '#3D2C12', rough=0.22, coat=0.5)
    M['em_green'] = mat_simple('PT_AndonGreen', '#04180E', rough=0.2, emit='#2FE08C', emit_strength=10.0,
                               coat=0.5)
    M['em_green_off'] = mat_simple('PT_AndonGreenOff', '#12301F', rough=0.22, coat=0.5)
    M['status_hot'] = mat_simple('PT_StatusHot', '#1A0C06', rough=0.25, emit='#FF5A1F', emit_strength=9.0)
    M['status_cool'] = mat_simple('PT_StatusCool', '#1A1206', rough=0.25, emit='#FFB020', emit_strength=7.5)
    M['heat'] = mat_simple('PT_HeaterBand', '#1A0A04', rough=0.35, emit='#FF5A1F', emit_strength=7.0)
    M['lamp_lens'] = mat_simple('PT_LampLens', '#FFF1DC', rough=0.3, emit='#FFF0D8', emit_strength=38.0)
    M['window'] = mat_simple('PT_Clerestory', '#AFC4D6', rough=0.25, emit='#FFE7C8', emit_strength=3.2)
    M['lamp_shade'] = mat_brushed('PT_LampShade', '#C6CACE', rough=0.36, metal=0.75, stretch=(1, 8, 8))
    M['dial'] = mat_simple('PT_GaugeDial', '#EDE8DA', rough=0.42, emit='#FFE9C4', emit_strength=0.25)
    M['needle'] = mat_simple('PT_GaugeNeedle', '#D6351C', rough=0.4)
    M['hivis'] = mat_simple('PT_HiVis', '#E8B414', rough=0.62, emit='#E8B414', emit_strength=0.08)
    M['hivis_band'] = mat_brushed('PT_ReflectiveBand', '#D8DCE0', rough=0.3, metal=0.6, stretch=(1, 30, 30))
    M['skin'] = mat_simple('PT_Skin', '#B98A6A', rough=0.55)
    M['cloth'] = mat_simple('PT_Workwear', '#2E3640', rough=0.82)
    M['helmet'] = mat_painted('PT_HardHat', '#E8B414', metal=0.0, rough=0.3, coat=0.35, peel=0.03,
                              grime=0.15)
    M['cone'] = mat_cone('PT_LampCone')
    return M
