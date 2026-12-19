"""Open the armour at the plate rims and divide the tail along the spikes."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import seams
import bpy
import numpy as np


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y < -1.232:
        return 'face' + side
    if z < .127:
        return ('fore' if y < 0 else 'hind') + side + ('sole' if normal.z < -.4 else 'top')
    if z < .568 or abs(x) > .395 and z < .976 and y > 0:
        return ('arm' if y < 0 else 'leg') + side + ('in' if x*normal.x < 0 else 'out')
    if y > 1.26:
        return 'tail' + side + ('top' if normal.z > 0 else 'bottom')
    if z > 1.658 or abs(x) > .51 and y < -.218:
        return 'plates' + side + ('in' if x*normal.x < 0 else 'out')
    return 'body' + side


def flatten(mesh, names):
    # The minimum stretch solver can collapse every triangle on a line.
    for method in ('MINIMUM_STRETCH', 'ANGLE_BASED'):
        mesh.uv_layers.new(name='UVMap')
        bpy.context.scene.tool_settings.use_uv_select_sync = True
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.unwrap(method=method, fill_holes=(method == 'MINIMUM_STRETCH'), iterations=24, margin=.001)
        bpy.ops.object.mode_set(mode='OBJECT')
        uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
        a, b, c = uv.transpose(1, 0, 2)
        u, v = b-a, c-a
        limit = .000065*(np.linalg.norm(u, axis=1)+np.linalg.norm(v, axis=1))
        split = np.flatnonzero(u[:, 0]*v[:, 1] <= u[:, 1]*v[:, 0]+limit)
        print('split', len(split))
        if len(split) <= 500:
            break
        mesh.uv_layers.remove(mesh.uv_layers.active)
    else:
        raise ValueError("Too many isolated triangles in the atlas")
    layer = mesh.uv_layers.active.data
    for poly, name in zip(mesh.polygons, names):
        if name.startswith('face'):
            for corner in poly.loop_indices:
                layer[corner].uv *= 1.77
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
                            margin_method='FRACTION', margin=.0024, shape_method='CONVEX')
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.array([l.uv[:] for l in mesh.uv_layers.active.data]).reshape(-1, 3, 2)
    a, b, c = uv.transpose(1, 0, 2)
    u, v = b-a, c-a
    areas = (u[:, 0]*v[:, 1]-u[:, 1]*v[:, 0])*.5
    if (areas <= 0).any() or not np.isfinite(uv).all():
        print(len(areas[areas<=0]), uv[areas<=0][:5])
        raise ValueError('The atlas has a flipped or invalid triangle')
    print('UV coverage', areas.sum(), 'flipped', (areas < 0).sum(), 'vertices', len(np.unique(uv.reshape(-1, 2), axis=0)))


if __name__ == '__main__':
    mesh = bpy.data.objects['coat'].data
    names = seams(mesh, chart)
    flatten(mesh, names)
    mesh.materials.append(bpy.data.materials.new(HERE.name))
    bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                              export_apply=True, export_tangents=True, export_image_format='NONE')
