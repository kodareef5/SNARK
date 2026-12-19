"""Unwrap the spiral in two halves with separate charts for the arms."""

from pathlib import Path
import sys

import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[4]/'var/ammonite'
sys.path.insert(0, str(HERE))
from frame import ARMS, nearest


def chart(p, normal, arm, distance):
    x, y, z = p
    side = 'L' if x > -.007 else 'R'
    if -y < .46:
        return 'shell'+side
    if distance > .075:
        return 'face'+side
    name = list(ARMS)[arm]
    outward = normal.x if name.startswith(('reach', 'feel', 'scoop')) else normal.y
    return name+('a' if outward > 0 else 'b')


def seams(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    centres = np.array([f.calc_center_median()[:] for f in bm.faces])
    arms, _, distance = nearest(centres[:, (0, 2, 1)]*[1, 1, -1])
    names = {f: chart(p, f.normal, a, d) for f, p, a, d in zip(bm.faces, centres, arms, distance)}
    for _ in range(2):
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
    for attempt in range(3):
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=True, margin=.001)
        bpy.ops.object.mode_set(mode='OBJECT')
        uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
        a, b, c = uv.transpose(1, 0, 2)
        u, v = b-a, c-a
        split = np.flatnonzero(u[:, 0]*v[:, 1] <= u[:, 1]*v[:, 0])
        print('split', len(split))
        if len(split) < 8:
            break
        for f in split:
            for j in mesh.polygons[f].loop_indices:
                mesh.edges[mesh.loops[j].edge_index].use_seam = True
    layer = mesh.uv_layers.active.data
    # Unfold any remaining flipped triangle on its own plane.
    for i, f in enumerate(split):
        poly = mesh.polygons[f]
        p, q, r = [mesh.vertices[k].co for k in poly.vertices]
        u, v = (q-p).normalized(), poly.normal.cross((q-p).normalized())
        for j, d in zip(poly.loop_indices, (p-p, q-p, r-p)):
            layer[j].uv = (3+i+d.dot(u)/7, 3+d.dot(v)/7)
    for f, name in zip(mesh.polygons, names):
        if name.startswith('face'):
            for i in f.loop_indices:
                layer[i].uv *= 1.31
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True,
                            margin_method='FRACTION', margin=.0023, shape_method='CONCAVE')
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
mesh.materials.append(bpy.data.materials.new('ammonite'))
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'body.blend'))
bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                          export_apply=True, export_tangents=True, export_image_format='NONE')
