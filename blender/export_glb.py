"""Export Paper Twin GLB assets + manifest.json.

Usage: blender -b --factory-startup --python export_glb.py

Builds three states deterministically, swaps the procedural Cycles materials for flat
Principled twins (glTF-safe), and writes:
  out/glb/paper-twin-plant.glb          full hall, slab, 4 machines, operator, props (hero state)
  out/glb/paper-twin-plant-cutaway.glb  same plant in exploded / ghosted cutaway state
  out/glb/paper-twin-moulder.glb        Blow Moulder 1 standalone, root at origin
  out/glb/manifest.json                 sizes, sha256, tri/node/material counts, bounds, camera specs
"""
import hashlib
import json
import os
import struct
import sys
import time

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import build  # noqa: E402

GLB_DIR = os.path.join(HERE, 'out', 'glb')


def flatten_materials(log=print):
    """Replace every procedural material by a constant Principled twin named PT_*."""
    pairs = []
    for m in list(bpy.data.materials):
        if 'pt_base' not in m.keys() or m.name.endswith('__orig'):
            continue
        nm = m.name
        base = [float(x) for x in m['pt_base']]
        metal = float(m['pt_metal'])
        rough = float(m['pt_rough'])
        alpha = float(m['pt_alpha'])
        trans = float(m['pt_trans'])
        eff = alpha
        if trans > 0.0 and alpha >= 1.0:
            eff = max(0.30, min(1.0, 1.0 - trans * 0.70))
        fm = bpy.data.materials.new(nm + '__flat')
        fm.use_nodes = True
        b = next(n for n in fm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        b.inputs['Base Color'].default_value = (base[0], base[1], base[2], 1.0)
        b.inputs['Metallic'].default_value = metal
        b.inputs['Roughness'].default_value = rough
        b.inputs['Alpha'].default_value = eff
        if 'pt_emit' in m.keys():
            e = [float(x) for x in m['pt_emit']]
            b.inputs['Emission Color'].default_value = (e[0], e[1], e[2], 1.0)
            b.inputs['Emission Strength'].default_value = float(m['pt_emit_s'])
        if eff < 0.999:
            for attr, val in (('surface_render_method', 'BLENDED'), ('blend_method', 'BLEND')):
                try:
                    setattr(fm, attr, val)
                except Exception:
                    pass
            fm.use_backface_culling = False
        fm.diffuse_color = (base[0], base[1], base[2], eff)
        pairs.append((m, fm, nm))
    for m, fm, nm in pairs:
        m.name = nm + '__src'
        fm.name = nm
    mapping = {m: fm for m, fm, _ in pairs}
    n = 0
    for ob in bpy.data.objects:
        if ob.type != 'MESH':
            continue
        for i, slot in enumerate(ob.material_slots):
            if slot.material in mapping:
                slot.material = mapping[slot.material]
                n += 1
    log(f'[glb] flattened {len(pairs)} materials across {n} slots')


def remove_objects(pred, log=print):
    gone = 0
    for ob in list(bpy.data.objects):
        if pred(ob):
            bpy.data.objects.remove(ob, do_unlink=True)
            gone += 1
    log(f'[glb] removed {gone} objects')
    return gone


def world_bounds(objs):
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for ob in objs:
        for c in ob.bound_box:
            w = ob.matrix_world @ Vector(c)
            mn.x, mn.y, mn.z = min(mn.x, w.x), min(mn.y, w.y), min(mn.z, w.z)
            mx.x, mx.y, mx.z = max(mx.x, w.x), max(mx.y, w.y), max(mx.z, w.z)
    return [round(v, 3) for v in mn], [round(v, 3) for v in mx]


def glb_stats(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, length = struct.unpack_from('<4sII', data, 0)
    assert magic == b'glTF' and ver == 2 and length == len(data), 'bad GLB header'
    clen, ctype = struct.unpack_from('<II', data, 12)
    js = json.loads(data[20:20 + clen].decode('utf-8'))
    tris = 0
    prims = 0
    for mesh in js.get('meshes', []):
        for prim in mesh['primitives']:
            prims += 1
            if 'indices' in prim:
                tris += js['accessors'][prim['indices']]['count'] // 3
            else:
                tris += js['accessors'][prim['attributes']['POSITION']]['count'] // 3
    mats = [m.get('name', '?') for m in js.get('materials', [])]
    sha = hashlib.sha256(data).hexdigest()
    return dict(bytes=len(data), sha256=sha, nodes=len(js.get('nodes', [])), meshes=len(js.get('meshes', [])),
                primitives=prims, triangles=tris, materials=len(mats), materialNames=mats,
                extensionsUsed=js.get('extensionsUsed', []))


def _round_normals(vals, comp, ac):
    out = []
    for i in range(0, len(vals), 3):
        v = [round(vals[i + k], 3) for k in range(3)]
        L = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) ** 0.5
        if L < 1e-6:
            v, L = [0.0, 0.0, 1.0], 1.0
        out += [v[0] / L, v[1] / L, v[2] / L]
    return out


def _sort_tris(vals, comp, ac):
    tris = [tuple(vals[i:i + 3]) for i in range(0, len(vals), 3)]
    return [v for t in sorted(tris) for v in t]


def canonicalize_glb(path):
    """Re-pack the GLB with a canonical buffer layout so repeated exports are byte-identical.

    Blender's glTF exporter is free to share identical index accessors between meshes or
    not, to emit UV-sphere triangles in varying order, and to differ by 1 ulp in a normal.
    Rebuilding every primitive's POSITION / NORMAL / indices into fresh per-primitive
    bufferViews (normals rounded to 3 decimals, triangles sorted) removes all three."""
    with open(path, 'rb') as f:
        data = f.read()
    clen = struct.unpack_from('<I', data, 12)[0]
    js = json.loads(data[20:20 + clen].decode('utf-8'))
    binc = data[20 + clen + 8:]
    new_bin = bytearray()
    new_bvs = []
    new_accs = []

    def add_view(blob, target):
        while len(new_bin) % 4:
            new_bin.append(0)
        new_bvs.append(dict(buffer=0, byteOffset=len(new_bin), byteLength=len(blob), target=target))
        new_bin.extend(blob)
        return len(new_bvs) - 1

    def copy_acc(ai, target, transform=None):
        ac = js['accessors'][ai]
        bv = js['bufferViews'][ac['bufferView']]
        comp = ac['componentType']
        ncomp = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[ac['type']]
        fmt = {5120: 'b', 5121: 'B', 5122: 'h', 5123: 'H', 5125: 'I', 5126: 'f'}[comp]
        o = bv.get('byteOffset', 0) + ac.get('byteOffset', 0)
        cnt = ac['count'] * ncomp
        vals = list(struct.unpack_from('<%d%s' % (cnt, fmt), binc, o))
        if transform is not None:
            vals = transform(vals, comp, ac)
        nac = dict(componentType=comp, count=ac['count'], type=ac['type'])
        if 'normalized' in ac:
            nac['normalized'] = ac['normalized']
        if 'min' in ac:
            nac['min'] = ac['min']
        if 'max' in ac:
            nac['max'] = ac['max']
        nac['bufferView'] = add_view(struct.pack('<%d%s' % (len(vals), fmt), *vals), target)
        new_accs.append(nac)
        return len(new_accs) - 1

    changed = 0
    for mesh in js['meshes']:
        for prim in mesh['primitives']:
            attrs = {}
            for k in prim['attributes']:
                aid = prim['attributes'][k]
                attrs[k] = copy_acc(aid, 34962, _round_normals if k == 'NORMAL' else None)
            prim['attributes'] = attrs
            if 'indices' in prim:
                prim['indices'] = copy_acc(prim['indices'], 34963, _sort_tris)
                changed += 1
    js['accessors'] = new_accs
    js['bufferViews'] = new_bvs
    while len(new_bin) % 4:
        new_bin.append(0)
    js['buffers'] = [dict(byteLength=len(new_bin))]
    jb = json.dumps(js, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    while len(jb) % 4:
        jb += b' '
    total = 12 + 8 + len(jb) + 8 + len(new_bin)
    out = struct.pack('<4sII', b'glTF', 2, total)
    out += struct.pack('<II', len(jb), 0x4E4F534A) + jb
    out += struct.pack('<II', len(new_bin), 0x004E4942) + bytes(new_bin)
    with open(path, 'wb') as f:
        f.write(out)
    return changed


def export_one(name, root_objs_filter=None, log=print):
    bpy.context.view_layer.update()
    path = os.path.join(GLB_DIR, name)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', export_apply=True, export_yup=True,
        export_animations=False, export_cameras=False, export_lights=False,
        export_extras=True, export_materials='EXPORT', export_normals=True,
        use_selection=False)
    canon = canonicalize_glb(path)
    st = glb_stats(path)
    st['canonicalizedIndexBuffers'] = canon
    log(f"[glb] {name}: {st['bytes']} bytes, nodes={st['nodes']} meshes={st['meshes']} tris={st['triangles']} "
        f"materials={st['materials']} canonicalized={canon}")
    return st


def export_plant(shot, name, log=print):
    info = build.build_scene(shot, samples=1, log=log)
    # drop lamp light-cones and the 140 m studio backdrop (kept for Cycles beauty only)
    remove_objects(lambda o: o.name.endswith('_Cone') or o.name == 'PT_StudioFloor', log)
    for ob in info['scene'].objects:
        ob.select_set(False)
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    mn, mx = world_bounds(meshes)
    flatten_materials(log)
    bpy.context.view_layer.update()
    st = export_one(name, log=log)
    st.update(state=shot, boundsBlenderZup=dict(min=mn, max=mx))
    return st


def export_moulder(name, log=print):
    info = build.build_scene('hero', samples=1, log=log)
    keep = set(o.name for o in bpy.data.collections['M1_moulder'].all_objects)
    root = bpy.data.objects['M1_moulder']
    remove_objects(lambda o: o.name not in keep and o.type in ('MESH', 'EMPTY'), log)
    root.location = (0.0, 0.0, 0.0)
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    mn, mx = world_bounds(meshes)
    flatten_materials(log)
    bpy.context.view_layer.update()
    st = export_one(name, log=log)
    st.update(state='standalone', boundsBlenderZup=dict(min=mn, max=mx))
    return st


def png_size(path):
    with open(path, 'rb') as f:
        head = f.read(24)
    w, h = struct.unpack('>II', head[16:24])
    return w, h


def main():
    os.makedirs(GLB_DIR, exist_ok=True)
    t0 = time.time()
    files = []
    files.append(dict(path='paper-twin-plant.glb', **export_plant('hero', 'paper-twin-plant.glb')))
    files.append(dict(path='paper-twin-plant-cutaway.glb',
                      **export_plant('cutaway', 'paper-twin-plant-cutaway.glb')))
    files.append(dict(path='paper-twin-moulder.glb', **export_moulder('paper-twin-moulder.glb')))

    # ---- manifest ----
    renders = []
    for shot, fname, desc, samples in (
            ('hero', 'hero.png', 'Establishing hero shot (theta 0.72, elev 0.44, r 18.8, vFOV 30 deg)', 192),
            ('cutaway', 'hero-cutaway.png', 'Exploded / ghosted cutaway shot (theta 0.78, elev 0.62, r 16.4, vFOV 34 deg)', 192),
            ('bottleneck', 'bottleneck.png', 'Blow Moulder 1 close-up (theta 0.927, elev 0.40, r 7.35, vFOV 30 deg)', 224),
            ('topdown', 'topdown.png', 'Orthographic top-down floor plan (ortho scale 21.6 m, +Y up, grid row 0 at top)', 192)):
        p = os.path.join(HERE, 'out', fname)
        entry = dict(shot=shot, path='../' + fname, caption=desc, samples=samples, exists=os.path.exists(p))
        if os.path.exists(p):
            w, h = png_size(p)
            entry.update(width=w, height=h, bytes=os.path.getsize(p),
                         sha256=hashlib.sha256(open(p, 'rb').read()).hexdigest())
        renders.append(entry)

    manifest = dict(
        project='Paper Twin',
        preset='Sunsari PET & Packaging (pet-plant)',
        generator='Blender %s (Cycles, OPTIX GPU, AgX)' % bpy.app.version_string,
        generatedLocal='2026-12-19',
        units='metres',
        coordinates=dict(
            source='Z up. Slab spans X 0..18, Y 0..18 (1 cell = 1.125 m; grid row 0 at Y = 18). Hall spans -6..24. '
                   'Back walls at X = -6 and Y = 24; open camera side +X / -Y.',
            gltf='Y up (Blender +Z -> glTF +Y, Blender +Y -> glTF -Z). 1 unit = 1 m.'),
        floorplan=dict(cell=1.125, slab=[18.0, 18.0], wallHeight=1.24, trussHeight=5.2, hall=[30.0, 30.0]),
        machines=[
            dict(id=1, name='Blow Moulder 1', zone='Forming', archetype='moulder', bottleneck=True,
                 center=[3.375, 13.5], footprint=[2.25, 2.25], height=2.15, node='M1_moulder'),
            dict(id=2, name='Capsule Press', zone='Compress', archetype='press', center=[3.375, 5.625],
                 footprint=[2.25, 2.25], height=2.15, node='M2_press'),
            dict(id=3, name='Preform QC', zone='QC', archetype='bench', center=[10.125, 13.5],
                 footprint=[2.25, 2.25], height=2.05, node='M3_bench'),
            dict(id=4, name='Label Line', zone='Packing', archetype='rack', center=[10.125, 5.625],
                 footprint=[2.25, 2.25], height=1.72, node='M4_label'),
        ],
        operator=dict(position=[6.15, 10.15], height=1.86, node='PT_Operator'),
        lamps=[dict(position=[6.75, y], height=4.58) for y in build.HALL_Y],
        files=files,
        renders=renders,
        notes=[
            'GLB materials are flat Principled twins (names PT_*) of the procedural Cycles materials; '
            'procedural noise/bump, volumetric lamp cones and text-as-curves are not exported.',
            'Cutaway GLB contains ghosted housings (alpha blend), guards lifted +0.55 m, sub-assemblies +0.18 m, '
            'housings +0.35 m, trusses/purlins/lamps +1.2 m.',
            'paper-twin-moulder.glb has its root node at the origin with the same local axes as the plant '
            '(front = -Y in Blender = +Z in glTF).',
            'Triangle index buffers are sorted and normals rounded to 3 decimals after export, so repeated '
            'export_glb.py runs are byte-identical (SHA-256 above).',
        ],
    )
    mpath = os.path.join(GLB_DIR, 'manifest.json')
    with open(mpath, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)
        f.write('\n')
    print(f'[glb] manifest -> {mpath} ({os.path.getsize(mpath)} bytes) in {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
