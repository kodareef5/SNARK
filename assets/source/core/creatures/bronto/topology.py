"""Fit a closed skin to the placed sculpt, retaining detail on the face and feet."""

from pathlib import Path
import sys
import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
OUT = ROOT/'var/bronto'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(HERE))
from frame import place, ramp


def apply(obj, kind, **options):
    mod = obj.modifiers.new(kind, kind)
    for key, value in options.items():
        setattr(mod, key, value)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def shell():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/raw/generated/bronto.glb'))
    obj = next(o for o in bpy.context.scene.objects if o.type == 'MESH')
    bpy.context.view_layer.objects.active = obj
    mesh = obj.data
    p = np.empty(len(mesh.vertices)*3)
    mesh.vertices.foreach_get('co', p)
    x, y, z = place(p.reshape(-1, 3)[:, (0, 2, 1)] * [1, 1, -1]).T
    mesh.vertices.foreach_set('co', np.stack([x, -z, y], 1).ravel())
    for layer in list(mesh.uv_layers):
        mesh.uv_layers.remove(layer)
    mesh.materials.clear()
    apply(obj, 'REMESH', mode='VOXEL', voxel_size=.031, adaptivity=0)
    apply(obj, 'CORRECTIVE_SMOOTH', iterations=4, use_only_smooth=True)
    apply(obj, 'SMOOTH', factor=.6, iterations=2)
    obj.name = 'coat'
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'shell.blend'))


def mouth(bm):
    # The sculpt joins the roof to the tongue. Close each lip separately.
    def gap(v):
        return v.co.z - 6.092 - .042*(v.co.y+10.76)
    bridge = [f for f in bm.faces if f.calc_center_median().y < -10.92
              and min(map(gap, f.verts)) < .009 and max(map(gap, f.verts)) > -.009]
    bmesh.ops.delete(bm, geom=bridge, context='FACES')
    for v in bm.verts:
        x, back, y = v.co
        if back < -10.76:
            distance = -back-10.76
            if gap(v) < 0:
                v.co.z = min(y, 6.138-.37*distance)
            else:
                v.co.z = max(y, 6.14-.056*distance)


def reduce():
    obj = bpy.data.objects['coat']
    mesh = obj.data
    p = np.empty(len(mesh.vertices)*3)
    mesh.vertices.foreach_get('co', p)
    x, y, z = p.reshape(-1, 3).T
    keep = .037*ramp(9.7, 10.4, -y) + .019*ramp(1., .3, z)
    keep += .016*ramp(8, 11, y)
    group = obj.vertex_groups.new(name='detail')
    for i in np.flatnonzero(keep):
        group.add([int(i)], float(keep[i]), 'REPLACE')
    count = sum(len(f.vertices)-2 for f in mesh.polygons)
    apply(obj, 'DECIMATE', ratio=14970/count, vertex_group=group.name, invert_vertex_group=True,
          use_collapse_triangulate=True)
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    main = set()
    queue = [max(bm.faces, key=lambda f: f.calc_area())]
    while queue:
        f = queue.pop()
        if f not in main:
            main.add(f)
            queue.extend(h for e in f.edges for h in e.link_faces)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f not in main], context='FACES')
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.0001)
    mouth(bm)
    rim = [e for e in bm.edges if e.is_boundary]
    bmesh.ops.holes_fill(bm, edges=rim, sides=0)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    for f in bm.faces:
        f.smooth = True
    if any(not e.is_manifold for e in bm.edges):
        raise ValueError('The reduced skin has an open or branched edge')
    bm.to_mesh(mesh)
    bm.free()
    p = np.array([v.co[:] for v in mesh.vertices])
    for front in (True, False):
        for left in (True, False):
            feet = ((p[:, 1] < 0) == front) & ((p[:, 0] > 0) == left)
            dz = p[feet, 2].min()
            p[feet, 2] -= dz*ramp(.25, .08, p[feet, 2])
    mesh.vertices.foreach_set('co', p.ravel())
    tri = np.array([f.vertices[:] for f in mesh.polygons])
    print(len(p), len(tri), p.min(0), p.max(0))
    np.savez(OUT/'shell.npz', pos=p, tri=tri)
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'low.blend'))


if __name__ == '__main__':
    if 'coat' not in bpy.data.objects:
        shell()
    reduce()
