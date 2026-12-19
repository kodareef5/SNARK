"""Open each leg along its sides and give the face a denser patch of the atlas."""

from pathlib import Path
import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[4]/'var/tek_anky'


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y > 2.76:
        return 'tail' + side
    if y < -1.54 and abs(x) > .84 and z > 2.17:
        if y < -3.55: return "tip"+side
        return 'barrel'+side+('top' if z>2.445 else 'bottom')
    if y < -.20 and abs(x)>.79 and z>2.15:
        return "casing"+side+("top" if z>2.45 else "bottom")
    if y < -2.2:
        return 'face' + side
    if z > 2.26 and abs(x)<.54 and -.92<y<.35: return "cockpit"+side+("back" if y>-.32 else "front")
    if z < 1.32:
        return ('hind' if y > 0 else 'fore') + ('outside' if normal.x*x > 0 else 'inside') + side
    return ('rump' if y > .23 else 'neck') + side


def seams(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    names = {f: chart(f.calc_center_median(), f.normal) for f in bm.faces}
    for _ in range(5):
        for f in bm.faces:
            near = [names[g] for e in f.edges for g in e.link_faces if g != f]
            for name in near:
                if near.count(name) >= 2:
                    names[f] = name
    for e in bm.edges:
        e.seam = len(set(names[f] for f in e.link_faces)) > 1
    bm.to_mesh(mesh)
    bm.free()
    return list(names.values())


def unwrap(mesh):
    mesh.uv_layers.new(name='UVMap')
    names = seams(mesh)
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    for attempt in range(5):
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=True, margin=.001)
        bpy.ops.object.mode_set(mode='OBJECT')
        uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
        a, b, c = uv.transpose(1, 0, 2)
        u, v = b-a, c-a
        bad = np.flatnonzero(u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0] <= 1e-11)
        print('Unfold',attempt,len(bad))
        if not len(bad):
            break
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.faces.ensure_lookup_table()
        patch = {bm.faces[i] for i in bad}
        patch.update({g for f in patch for e in f.edges for g in e.link_faces})
        def axis(f):
            k = int(np.argmax(np.abs(f.normal)))
            return k, f.normal[k] > 0
        for f in patch:
            for e in f.edges:
                if attempt > 0 or any(g not in patch or axis(f) != axis(g) for g in e.link_faces):
                    e.seam = True
        bm.to_mesh(mesh)
        bm.free()
    layer = mesh.uv_layers.active.data
    for f, name in zip(mesh.polygons, names):
        if name.startswith('face'):
            for i in f.loop_indices:
                layer[i].uv *= 1.26
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True,
                            margin_method='FRACTION', margin=.003, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
    a, b, c = uv.transpose(1, 0, 2)
    u, v = b-a, c-a
    areas = (u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0])*.5
    if (areas <= 0).any() or not np.isfinite(uv).all():
        raise ValueError('The atlas has a flipped or invalid triangle')
    print('UV coverage', areas.sum(), 'flipped', (areas < 0).sum(), 'vertices', len(np.unique(uv.reshape(-1, 2), axis=0)))


obj = bpy.data.objects['coat']
mesh = obj.data
unwrap(mesh)
mesh.materials.append(bpy.data.materials.new('tek_anky'))
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'body.blend'))
bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                          export_apply=True, export_tangents=True, export_image_format='NONE')
