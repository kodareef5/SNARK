"""Open the walking legs along their inner edges and the hands along the palms."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import unwrap
import bpy
import numpy as np


def chart(p, normal):
    x, back, y = p
    z, r = -back, abs(x)
    side = 'L' if x > 0 else 'R'
    if (z > .88 and r < 1.52 and r > .86 and y < 3.86) or z > 3.1 or (z > 1.34 and r < .75*z+.51 and r > .89) or (z > 2 and r < 2.54):
        part = 'finger' if z > 5.11 else 'hand' if z > 4 else 'arm'
        if z > 5.81 and y < 1.75:
            part = "hook"
        return part+side+('top' if normal.z > 0 else 'bottom')
    if r > 1.24 or y < 3.14:
        if -.68 < z < .56 and y < 3.62:
            inner = r < 3.14-.17*y
            return ("low" if inner else "high")+side+("front" if normal.y < 0 else "back")
        part = 'back' if z < -.7 else 'front' if z > .58 else 'mid'
        return part+side+('front' if normal.y < 0 else 'back')
    if z > .86 and r < .91:
        return 'face'+side
    return 'shell'+side+('top' if normal.z > 0 else 'belly')


def export():
    mesh = bpy.data.objects['coat'].data
    unwrap(mesh, chart)
    # Split pinched triangles before 16-bit storage can reverse the tangent frame.
    for _ in range(4):
        layer = mesh.uv_layers.active.data
        uv = np.array([loop.uv[:] for loop in layer]).reshape(-1, 3, 2)
        a, b, c = np.rint(uv*65535).transpose(1, 0, 2)
        area = (b-a)[:, 0]*(c-a)[:, 1]-(c-a)[:, 0]*(b-a)[:, 1]
        bad = np.flatnonzero(area < 50)
        if not len(bad):
            break
        print('Opening', len(bad), 'tight folds', flush=True)
        for i, index in enumerate(bad):
            face = mesh.polygons[index]
            p, q, r = [mesh.vertices[j].co for j in face.vertices]
            u = (q-p).normalized()
            v = face.normal.cross(u)
            for j, d in zip(face.loop_indices, (p-p, q-p, r-p)):
                layer[j].uv = (2+.1*(i%16)+.08*d.dot(u), 2+.1*(i//16)+.08*d.dot(v))
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True, margin_method='FRACTION',
                                margin=.00235, shape_method='CONCAVE')
        bpy.ops.object.mode_set(mode='OBJECT')
    else:
        raise ValueError('Atlas contains a folded triangle')
    print('Final atlas coverage', area.sum()/(2*65535**2))
    mesh.materials.append(bpy.data.materials.new(HERE.name))
    bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                              export_apply=True, export_tangents=True, export_image_format='NONE')


if __name__ == '__main__':
    export()
