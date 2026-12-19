"""Fit a closed skin to the placed sculpt, retaining detail on the hand grips and the bar."""

from pathlib import Path
import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
OUT = ROOT/'var/tek_chainsaw'
OUT.mkdir(parents=True, exist_ok=True)


def apply(obj, kind, **options):
    mod = obj.modifiers.new(kind, kind)
    for key, value in options.items():
        setattr(mod, key, value)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def shell():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/raw/generated/tek_chainsaw.glb'))
    obj = next(o for o in bpy.context.scene.objects if o.type == 'MESH')
    bpy.context.view_layer.objects.active = obj
    mesh = obj.data
    p = np.empty(len(mesh.vertices)*3)
    mesh.vertices.foreach_get('co', p)
    x, back, y = p.reshape(-1, 3).T
    # Plane the cast teeth off the bar to make room for the travelling cutters.
    radius = np.hypot(np.maximum(0, back-.605), y-.132)
    bar = back > .081
    factor = np.minimum(1, .057/np.maximum(radius[bar], .001))
    y[bar] = .132+(y[bar]-.132)*factor
    back[bar] = np.minimum(back[bar], .605)+np.maximum(0, back[bar]-.605)*factor
    mesh.vertices.foreach_set('co', p)
    for layer in list(mesh.uv_layers):
        mesh.uv_layers.remove(layer)
    mesh.materials.clear()
    apply(obj, 'REMESH', mode='VOXEL', voxel_size=.0024, adaptivity=0)
    apply(obj, 'CORRECTIVE_SMOOTH', iterations=3, use_only_smooth=True)
    apply(obj, 'SMOOTH', factor=.6, iterations=2)
    obj.name = 'coat'
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'shell.blend'))


def reduce():
    obj = bpy.data.objects['coat']
    mesh = obj.data
    p = np.empty(len(mesh.vertices)*3)
    mesh.vertices.foreach_get('co', p)
    x, y, z = p.reshape(-1, 3).T
    keep = .017*(y < -.31) + .012*(z > .289) + .009*(y > .55)
    group = obj.vertex_groups.new(name='detail')
    for i in np.flatnonzero(keep):
        group.add([int(i)], float(keep[i]), 'REPLACE')
    count = sum(len(f.vertices)-2 for f in mesh.polygons)
    apply(obj, 'DECIMATE', ratio=6340/count, vertex_group=group.name, invert_vertex_group=True,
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
    tri = np.array([f.vertices[:] for f in mesh.polygons])
    print(len(p), len(tri), p.min(0), p.max(0))
    np.savez(OUT/'shell.npz', pos=p, tri=tri)
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'low.blend'))


if __name__ == '__main__':
    if 'coat' not in bpy.data.objects:
        shell()
    reduce()
