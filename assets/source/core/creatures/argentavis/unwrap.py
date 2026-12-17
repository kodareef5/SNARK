"""Unwrap the shell, join the feather cards and write the game body with its tangent frames for the bake.

  blender -b var/argentavis/shell.blend --python unwrap.py

Reads var/argentavis/cards.npz (feathers.py). Writes body.glb beside this file (no rig: model.py adds it) with the
`_FEATHER` attribute, 0 on the shell and a card's number on its corners, and var/argentavis/body.npz with every
corner's position, normal, tangent and UV as the exporter writes them.
"""

import json
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from atlas import BODY  # noqa: E402

ROOT = HERE.parents[4]
OUT = ROOT / 'var/argentavis'
# Texture density by part, over the body's: the head and feet are seen close, the wing's underside from far.
BODY_CUT = .05
DENSITY = [('head', 1.7), ('foot', 1.4), ('leg', 1.2), ('wing_under', .8)]


def chart_of(c, n):
    """The chart a shell face belongs to, by its centre and its smoothed normal. Every chart must lie flat: tubes
    such as the legs are split front from back, the feet top from bottom."""
    side = 'l' if c[0] >= 0 else 'r'
    if c[2] < .22:
        return ('foot_top_' if n[2] >= 0 else 'foot_under_') + side
    if c[2] < .6 and abs(c[0]) > .1:
        return ('leg_front_' if n[1] < 0 else 'leg_back_') + side
    if c[1] < -.98 and c[2] > .7:
        return 'head_' + side
    if abs(c[0]) > .62 and c[2] > .85:
        return ('wing_top_' if n[2] >= 0 else 'wing_under_') + side
    # The cut runs through both the wing's root and the leg's, so neither leaves a hole in the chart.
    return ('chest_' if c[1] < BODY_CUT else 'rump_') + side


def shell_uv(obj):
    """Cut the shell into charts along the body's own lines, unwrap each, and give the head and feet more texels."""
    # Normals of a smoothed copy: the remeshed surface's bumps would scatter faces between charts.
    calm = obj.copy()
    calm.data = obj.data.copy()
    bpy.context.collection.objects.link(calm)
    smooth = calm.modifiers.new('calm', 'SMOOTH')
    smooth.factor, smooth.iterations = 1., 60
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = calm
    calm.select_set(True)
    bpy.ops.object.modifier_apply(modifier=smooth.name)
    normals = [tuple(p.normal) for p in calm.data.polygons]
    bpy.data.objects.remove(calm, do_unlink=True)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    chart = [chart_of(f.calc_center_median(), normals[f.index]) for f in bm.faces]
    # Small scraps of one chart inside another join their neighbours, a few times over.
    for _ in range(6):
        changed = 0
        seen = set()
        for f in bm.faces:
            if f.index in seen:
                continue
            stack, piece = [f], []
            seen.add(f.index)
            while stack:
                g = stack.pop()
                piece.append(g)
                for e in g.edges:
                    for h in e.link_faces:
                        if h.index not in seen and chart[h.index] == chart[f.index]:
                            seen.add(h.index)
                            stack.append(h)
            if len(piece) >= 40:
                continue
            around = [chart[h.index] for g in piece for e in g.edges for h in e.link_faces if chart[h.index] != chart[f.index]]
            if around:
                most = max(set(around), key=around.count)
                for g in piece:
                    chart[g.index] = most
                changed += 1
        if not changed:
            break
    for e in bm.edges:
        faces = e.link_faces
        e.seam = len(faces) == 2 and chart[faces[0].index] != chart[faces[1].index]
    # Boundary loops per chart: a chart that lies flat has exactly one.
    edge_chart = {}
    for e in bm.edges:
        faces = e.link_faces
        if len(faces) == 1 or e.seam:
            for g in faces:
                edge_chart.setdefault(chart[g.index], []).append(e)
    loops = {}
    for name, edges in edge_chart.items():
        parent = {}
        def find(v):
            while parent.setdefault(v, v) != v:
                v = parent[v]
            return v
        for e in edges:
            a, b = find(e.verts[0].index), find(e.verts[1].index)
            parent[a] = b
        loops[name] = len({find(v) for v in parent})
    print('unwrap: boundary loops', loops)
    bm.to_mesh(obj.data)
    bm.free()
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=True, margin=.001)
    bpy.ops.object.mode_set(mode='OBJECT')
    # Texel density by chart, as a scale of each island about its middle.
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv = bm.loops.layers.uv.active
    bm.faces.ensure_lookup_table()
    names = sorted(set(chart))
    spread = {}
    for f in bm.faces:
        u = [l[uv].uv for l in f.loops]
        flat = abs((u[1] - u[0]).cross(u[2] - u[0])) / 2 if len(u) == 3 else 0
        a, b = spread.get(chart[f.index], (0., 0.))
        spread[chart[f.index]] = (a + flat, b + f.calc_area())
    print('unwrap: UV area per m2', {k: round(a / b, 3) for k, (a, b) in spread.items()})
    for name in names:
        k = next((d for prefix, d in DENSITY if name.startswith(prefix)), 1.)
        if k == 1.:
            continue
        loops = [l for f in bm.faces if chart[f.index] == name for l in f.loops]
        mid = np.mean([l[uv].uv for l in loops], axis=0)
        for l in loops:
            l[uv].uv = mid + (np.array(l[uv].uv) - mid) * k
    bm.to_mesh(obj.data)
    bm.free()
    counts = {n: chart.count(n) for n in names}
    print('unwrap: charts', counts)
    return len(names)


def pack(shell):
    """Pack the shell's islands into a unit square, then into the atlas's body square."""
    flat = np.empty(len(shell.data.loops) * 2)
    shell.data.uv_layers.active.data.foreach_get('uv', flat)
    print('unwrap: before pack', len(np.unique(flat.reshape(-1, 2).round(5), axis=0)), 'distinct corners')
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = shell
    shell.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(udim_source='CLOSEST_UDIM', rotate=True, rotate_method='ANY', scale=True,
                            margin_method='FRACTION', margin=.004, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    flat = np.empty(len(shell.data.loops) * 2)
    shell.data.uv_layers.active.data.foreach_get('uv', flat)
    uv = flat.reshape(-1, 2)
    print('unwrap: packed', len(np.unique(uv.round(5), axis=0)), 'distinct corners', uv.min(0), uv.max(0))
    u0, v0, u1, v1 = BODY
    uv[:] = [u0, v0] + uv * (u1 - u0)
    shell.data.uv_layers.active.data.foreach_set('uv', uv.ravel())


def write_feathers(c):
    """Each card's bone for model.py: its name, its parent, its root and its tip, the card's farthest corner."""
    out = []
    for k, (name, parent, root) in enumerate(zip(c['names'], c['parents'], c['roots'])):
        corners = c['pos'][c['feather'] == k + 1]
        tip = corners[np.argmax(np.linalg.norm(corners - root, axis=1))]
        out.append({'name': str(name), 'parent': str(parent), 'root': np.round(root, 4).tolist(),
                    'tip': np.round(tip, 4).tolist()})
    (HERE / 'feathers.json').write_text(json.dumps(out, indent=0) + '\n')


def cards_object():
    c = np.load(OUT / 'cards.npz')
    write_feathers(c)
    mesh = bpy.data.meshes.new('cards')
    mesh.from_pydata(c['pos'].tolist(), [], c['tri'].tolist())
    uv = mesh.uv_layers.new(name='UVMap')
    corner_uv = c['uv'][c['tri'].ravel()]
    uv.data.foreach_set('uv', corner_uv.ravel())
    attr = mesh.attributes.new('_FEATHER', 'FLOAT', 'POINT')
    attr.data.foreach_set('value', c['feather'].astype(float))
    for f in mesh.polygons:
        f.use_smooth = True
    obj = bpy.data.objects.new('cards', mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def main():
    shell = bpy.data.objects['shell']
    for layer in list(shell.data.uv_layers):
        shell.data.uv_layers.remove(layer)
    shell.data.uv_layers.new(name='UVMap')
    islands = shell_uv(shell)
    pack(shell)
    attr = shell.data.attributes.new('_FEATHER', 'FLOAT', 'POINT')
    attr.data.foreach_set('value', np.zeros(len(shell.data.vertices)))
    cards = cards_object()
    bpy.ops.object.select_all(action='DESELECT')
    shell.select_set(True)
    cards.select_set(True)
    bpy.context.view_layer.objects.active = shell
    bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    body.name = body.data.name = 'argentavis_body'
    material = bpy.data.materials.new('argentavis')
    body.data.materials.clear()
    body.data.materials.append(material)
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'body.blend'))
    bpy.ops.export_scene.gltf(filepath=str(HERE / 'body.glb'), export_format='GLB', export_yup=True, export_apply=True,
                              export_tangents=True, export_attributes=True, export_materials='EXPORT',
                              export_image_format='NONE', use_selection=False)
    # Read the frames back as the importer gives them, so the bake uses exactly the corners the game will.
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.ops.import_scene.gltf(filepath=str(HERE / 'body.glb'), merge_vertices=False)
    obj = next(o for o in bpy.data.objects if o.type == 'MESH')
    mesh = obj.data
    mesh.calc_tangents()
    n = len(mesh.loops)
    get = lambda attr, k: (lambda a: (mesh.loops.foreach_get(attr, a), a)[1])(np.empty(n * k))
    vid = np.empty(n, np.int64)
    mesh.loops.foreach_get('vertex_index', vid)
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get('co', co)
    uvs = np.empty(n * 2)
    mesh.uv_layers.active.data.foreach_get('uv', uvs)
    feather = np.empty(len(mesh.vertices))
    mesh.attributes['_FEATHER'].data.foreach_get('value', feather)
    np.savez(OUT / 'body.npz', pos=co.reshape(-1, 3)[vid], normal=get('normal', 3).reshape(-1, 3),
             tangent=get('tangent', 3).reshape(-1, 3), sign=get('bitangent_sign', 1), uv=uvs.reshape(-1, 2),
             feather=feather[vid], vertex=vid)
    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    print(f'unwrap: body {tris} triangles, {len(mesh.vertices)} vertices, {islands} shell islands')


main()
