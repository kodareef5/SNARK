"""Fit a closed skin to the placed sculpt, retaining detail on the snout, face and paws."""

from pathlib import Path
import sys
import bmesh
import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from frame import HERE, OUT, ROOT, NAME, VOXEL, COUNT, place, ramp


def apply(obj, kind, **options):
    mod = obj.modifiers.new(kind, kind)
    for key, value in options.items():
        setattr(mod, key, value)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def shell():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT/f'assets/raw/generated/{NAME}.glb'))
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
    apply(obj, 'REMESH', mode='VOXEL', voxel_size=VOXEL, adaptivity=0)
    apply(obj, 'CORRECTIVE_SMOOTH', iterations=4, use_only_smooth=True)
    apply(obj, 'SMOOTH', factor=.6, iterations=2)
    obj.name = 'coat'
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'shell.blend'))


def reduce():
    obj = bpy.data.objects['coat']
    mesh = obj.data
    p = np.empty(len(mesh.vertices)*3)
    mesh.vertices.foreach_get('co', p)
    x, y, z = p.reshape(-1, 3).T
    keep = .022*ramp(1.08, 1.61, -y) + .023*ramp(.3, .095, z)
    if NAME == 'dimetrodon':
        keep += .033*ramp(.66, .97, -y)+.03*ramp(.72, 1.1, z)
    if NAME == 'direwolf':
        keep += .026*ramp(1.2, 1.47, -y)+.04*ramp(1.42, 1.56, z)
    group = obj.vertex_groups.new(name='detail')
    for i in np.flatnonzero(keep):
        group.add([int(i)], float(keep[i]), 'REPLACE')
    count = sum(len(f.vertices)-2 for f in mesh.polygons)
    apply(obj, 'DECIMATE', ratio=COUNT/count, vertex_group=group.name, invert_vertex_group=True,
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


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y > {'direwolf': .89, 'direbear': 1.65, 'dimetrodon': .8}[NAME]:
        return 'tail' + side
    if y < -{'direwolf': 1.12, 'direbear': 1.41, 'dimetrodon': .68}[NAME]:
        return 'face' + side
    if z < {'direwolf': .61, 'direbear': .86, 'dimetrodon': .242}[NAME]:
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
    for _ in range(6):
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=NAME != 'direbear', margin=.001, iterations=30)
        bpy.ops.object.mode_set(mode='OBJECT')
        uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
        a, b, c = uv.transpose(1, 0, 2)
        u, v = b-a, c-a
        bad = np.flatnonzero(u[:, 0]*v[:, 1] <= u[:, 1]*v[:, 0])
        if len(bad) > 20:
            # Keep a mirrored island whole, preserving both its smooth normals and shared vertices.
            from bpy_extras.mesh_utils import mesh_linked_uv_islands
            flipped = set(map(int, bad))
            for island in mesh_linked_uv_islands(mesh):
                if flipped.issuperset(island):
                    for i in island:
                        for loop in mesh.polygons[i].loop_indices:
                            mesh.uv_layers.active.data[loop].uv.x *= -1
                    flipped.difference_update(island)
            bad = sorted(flipped)
        if not len(bad):
            break
        print('Opening folds', len(bad))
        for i in bad:
            for loop in mesh.polygons[int(i)].loop_indices:
                mesh.edges[mesh.loops[loop].edge_index].use_seam = True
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


if 'coat' not in bpy.data.objects:
    shell()
    reduce()
obj = bpy.data.objects['coat']
mesh = obj.data
unwrap(mesh)
mesh.materials.append(bpy.data.materials.new(NAME))
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'body.blend'))
bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                          export_apply=True, export_tangents=True, export_image_format='NONE')
