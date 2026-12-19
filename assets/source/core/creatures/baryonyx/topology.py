"""Fit a closed skin to the placed sculpt, retaining detail on the jaw and claws."""

from pathlib import Path
import sys
import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
sys.path.insert(0, str(HERE))
from frame import ramp


def apply(obj, kind, **options):
    mod = obj.modifiers.new(kind, kind)
    for key, value in options.items():
        setattr(mod, key, value)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def shell(name, place, voxel, settle):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/raw/generated'/(name+'.glb')))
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
    apply(obj, 'REMESH', mode='VOXEL', voxel_size=voxel, adaptivity=0)
    apply(obj, 'CORRECTIVE_SMOOTH', iterations=settle, use_only_smooth=True)
    apply(obj, 'SMOOTH', factor=.6, iterations=2)
    obj.name = 'coat'


def reduce(out, detail, budget):
    obj = bpy.data.objects['coat']
    mesh = obj.data
    p = np.empty(len(mesh.vertices)*3)
    mesh.vertices.foreach_get('co', p)
    x, y, z = p.reshape(-1, 3).T
    keep = detail(abs(x), z, -y)
    group = obj.vertex_groups.new(name='detail')
    for i in np.flatnonzero(keep):
        group.add([int(i)], float(keep[i]), 'REPLACE')
    count = sum(len(f.vertices)-2 for f in mesh.polygons)
    apply(obj, 'DECIMATE', ratio=budget/count, vertex_group=group.name, invert_vertex_group=True,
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
    for left in (True, False):
        foot = (p[:, 0] > 0) == left
        dz = p[foot, 2].min()
        p[foot, 2] -= dz*ramp(.25, .08, p[foot, 2])
    mesh.vertices.foreach_set('co', p.ravel())
    tri = np.array([f.vertices[:] for f in mesh.polygons])
    print(len(p), len(tri), p.min(0), p.max(0))
    np.savez(out/'shell.npz', pos=p, tri=tri)
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'low.blend'))


def build(home, place, detail, budget, voxel, settle):
    out = ROOT/'var'/home.name
    out.mkdir(parents=True, exist_ok=True)
    if 'coat' not in bpy.data.objects:
        shell(home.name, place, voxel, settle)
        bpy.ops.wm.save_as_mainfile(filepath=str(out/'shell.blend'))
    reduce(out, detail, budget)


def detail(x, y, z):
    face = .043*ramp(2.35, 2.72, z)
    hand = .028*ramp(.4, .56, x)*ramp(1.4, 1.87, z)
    return face + hand + .02*ramp(.45, .12, y) + .008*ramp(-.45, -1.3, z)


if __name__ == '__main__':
    from frame import place
    build(HERE, place, detail, 11580, .013, 3)
