"""Follow the bars down the tail and open each foot at the sole."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent/'baryonyx'), str(HERE)]
import bpy
from orbit import fit
from unwrap import unwrap


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    panel = 'in' if x*normal.x < 0 else 'out'
    if y < -1.63:
        return ('face_bill' if y < -1.93 and z < 2.14-.42*(-y-2) else 'face') + side
    if y < -.335 and abs(x) > .35 and z < 1.83:
        return 'arm' + side + panel
    if z < .17:
        return 'foot' + side + ('sole' if normal.z < -.4 else 'top')
    if z < 1.46 and y > .08 and y < 1.13:
        return 'leg' + side + panel
    if y > 2.55:
        return 'tailtip' + side
    if y > 1.08:
        return 'tail' + side
    return ('neck' if y < -.64 else 'body') + side


if __name__ == '__main__':
    mesh = bpy.data.objects['coat'].data
    unwrap(mesh, chart)
    fit(mesh)
    mesh.materials.append(bpy.data.materials.new(HERE.name))
    bpy.ops.export_scene.gltf(filepath=str(HERE/'body.glb'), export_format='GLB', export_yup=True,
                              export_apply=True, export_tangents=True, export_image_format='NONE')
