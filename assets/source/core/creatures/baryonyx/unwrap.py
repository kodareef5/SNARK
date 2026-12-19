"""Open each leg along its sides and give the face a denser patch of the atlas."""

from pathlib import Path
import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent


def seams(mesh, chart):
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


def unwrap(mesh, chart):
    mesh.uv_layers.new(name='UVMap')
    names = seams(mesh, chart)
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=True, margin=.001)
    bpy.ops.object.mode_set(mode='OBJECT')
    # A pinched fold can wrap around a claw. Cut that patch along its strongest change of normal.
    for attempt in range(4):
        uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
        a, b, c = uv.transpose(1, 0, 2)
        u, v = b-a, c-a
        folded = np.flatnonzero(u[:, 0]*v[:, 1] <= u[:, 1]*v[:, 0])
        if not len(folded):
            break
        print('Splitting', len(folded), 'folded triangles', flush=True)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.faces.ensure_lookup_table()
        patch = {bm.faces[i] for i in folded}
        for _ in range(2):
            patch.update({g for f in patch for e in f.edges for g in e.link_faces})
        for f in patch:
            for e in f.edges:
                if any(g not in patch for g in e.link_faces) or e.calc_face_angle() > 1.03-.26*attempt:
                    e.seam = True
        bm.to_mesh(mesh)
        bm.free()
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=True, margin=.001)
        bpy.ops.object.mode_set(mode='OBJECT')
    layer = mesh.uv_layers.active.data
    for f, name in zip(mesh.polygons, names):
        if name.startswith('face'):
            for i in f.loop_indices:
                layer[i].uv *= 1.55
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True,
                            margin_method='FRACTION', margin=.003, shape_method='CONVEX')
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
    a, b, c = uv.transpose(1, 0, 2)
    u, v = b-a, c-a
    areas = (u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0])*.5
    if (areas <= 0).any() or not np.isfinite(uv).all():
        print('UV flips', np.count_nonzero(areas <= 0))
        for j in np.flatnonzero(areas <= 0)[:8]:
            print(names[j], mesh.polygons[j].center[:], areas[j])
        raise ValueError('The atlas has a flipped or invalid triangle')
    print('UV coverage', areas.sum(), 'flipped', (areas < 0).sum(), 'vertices', len(np.unique(uv.reshape(-1, 2), axis=0)))


def export(home, chart):
    obj = bpy.data.objects['coat']
    mesh = obj.data
    unwrap(mesh, chart)
    mesh.materials.append(bpy.data.materials.new(home.name))
    bpy.ops.wm.save_as_mainfile(filepath=str(home.parents[4]/'var'/home.name/'body.blend'))
    bpy.ops.export_scene.gltf(filepath=str(home/'body.glb'), export_format='GLB', export_yup=True,
                              export_apply=True, export_tangents=True, export_image_format='NONE')


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y > 1.9:
        return 'tail' + side
    if y < -2.29:
        return 'face' + side
    if y < -.91 and (abs(x) > .46 or z < 1.54):
        return 'arm' + ('outer' if abs(x) > .618 else 'inner') + side
    if z < 1.32 and y > -.71:
        return 'leg' + ('outer' if abs(x) > .35 else 'inner') + side
    return ('hips' if y > -.37 else 'chest') + side


if __name__ == '__main__':
    export(HERE, chart)
