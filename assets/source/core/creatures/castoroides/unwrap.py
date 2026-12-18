"""Unwrap both sides of the face and separate tops and soles for the webbed feet."""

from pathlib import Path
import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[4]/'var/castoroides'


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y > 1.27:
        return 'paddle' + ('top' if normal.z > 0 else 'under')
    if y < -.86 and z > .66:
        return 'face' + side
    if z < .25 and y < .94 and abs(x) > .05:
        return ('web' if y > -.48 else 'paw') + ('top' if normal.z > 0 else 'under') + side
    return ('rump' if y > -.30 else 'front') + side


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
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=True, margin=.001)
    bpy.ops.object.mode_set(mode='OBJECT')
    layer = mesh.uv_layers.active.data
    for f, name in zip(mesh.polygons, names):
        if name.startswith('face'):
            for i in f.loop_indices:
                layer[i].uv *= 1.52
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
mesh.materials.append(bpy.data.materials.new('castoroides'))
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'body.blend'))
bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                          export_apply=True, export_tangents=True, export_image_format='NONE')
