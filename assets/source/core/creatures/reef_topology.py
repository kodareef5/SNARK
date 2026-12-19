"""Run in Blender with -- species to reduce and unwrap each sculpt."""
from pathlib import Path
import sys
import bmesh
import bpy
import numpy as np

NAME = sys.argv[-1]
HERE = Path(__file__).resolve().parent/NAME
ROOT = HERE.parents[4]
sys.path.insert(0, str(HERE))
import frame


def apply(obj, kind, **options):
    mod = obj.modifiers.new(kind, kind)
    for key, value in options.items():
        setattr(mod, key, value)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def reduce():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT/f'assets/raw/generated/{NAME}.glb'))
    obj, = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    bpy.context.view_layer.objects.active = obj
    mesh = obj.data
    p = np.empty(len(mesh.vertices)*3)
    mesh.vertices.foreach_get('co', p)
    x, y, z = frame.place(p.reshape(-1, 3)[:, (0, 2, 1)] * [1, 1, -1]).T
    mesh.vertices.foreach_set('co', np.stack([x, -z, y], 1).ravel())
    for layer in list(mesh.uv_layers):
        mesh.uv_layers.remove(layer)
    mesh.materials.clear()
    if NAME == 'coelacanth':
        apply(obj, 'REMESH', mode='VOXEL', voxel_size=.002, adaptivity=0)
        apply(obj, 'CORRECTIVE_SMOOTH', iterations=2, use_only_smooth=True)
        count = 3690
    else:
        # A voxel grid would eat through the tapered thread tips.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.00001)
        bm.to_mesh(mesh)
        bm.free()
        apply(obj, 'SMOOTH', factor=.32, iterations=1)
        count = getattr(frame, 'TARGET', 5490)
    total = sum(len(f.vertices)-2 for f in obj.data.polygons)
    apply(obj, 'DECIMATE', ratio=count/total, use_collapse_triangulate=True)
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
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    print(len(bm.faces), 'faces', min(v.co.z for v in bm.verts), 'lowest')
    if any(not e.is_manifold for e in bm.edges):
        raise ValueError('The reduced skin has an open or branched edge')
    names = {}
    for f in bm.faces:
        f.smooth = True
        x, y, z = f.calc_center_median()
        names[f] = frame.chart((x, z, -y), f.normal)
    for _ in range(2 if NAME == 'coelacanth' else 0):
        for f in bm.faces:
            near = [names[g] for e in f.edges for g in e.link_faces if g != f]
            for name in near:
                if near.count(name) >= 2:
                    names[f] = name
    for e in bm.edges:
        e.seam = len(set(names[f] for f in e.link_faces)) > 1
    bm.to_mesh(mesh)
    bm.free()
    return mesh

def unwrap(mesh):
    mesh.uv_layers.new(name='UVMap')
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    if NAME == 'cnidaria':
        bpy.ops.uv.unwrap(method='ANGLE_BASED', fill_holes=True, margin=.001)
    else:
        bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=False, iterations=24, margin=.001)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
    a, b, c = uv.transpose(1, 0, 2)
    u, v = b-a, c-a
    split = np.flatnonzero(u[:, 0]*v[:, 1] <= u[:, 1]*v[:, 0]+1e-8)
    print('split', len(split))
    layer = mesh.uv_layers.active.data
    # Unfold any remaining flipped triangle on its own plane.
    for i, f in enumerate(split):
        poly = mesh.polygons[f]
        p, q, r = [mesh.vertices[k].co for k in poly.vertices]
        u, v = (q-p).normalized(), poly.normal.cross((q-p).normalized())
        for j, d in zip(poly.loop_indices, (p-p, q-p, r-p)):
            layer[j].uv = (2+.09*(i%20)+d.dot(u), 2+.09*(i//20)+d.dot(v))
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True,
                            margin_method='FRACTION', margin=.0029, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
    a, b, c = uv.transpose(1, 0, 2)
    u, v = b-a, c-a
    areas = (u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0])*.5
    if (areas <= 0).any() or not np.isfinite(uv).all():
        print(len(areas[areas<=0]), uv[areas<=0][:5])
        raise ValueError('The atlas has a flipped or invalid triangle')
    print('UV coverage', areas.sum(), 'flipped', (areas < 0).sum(), 'vertices', len(np.unique(uv.reshape(-1, 2), axis=0)))


mesh = reduce()
unwrap(mesh)
mesh.materials.append(bpy.data.materials.new(NAME))
bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                          export_apply=True, export_tangents=True, export_image_format='NONE')
