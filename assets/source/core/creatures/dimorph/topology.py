"""Retain the thin trailing edges of the wings and the open bite."""

from pathlib import Path
import sys
import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import ROOT, apply, shell, reduce


def detail(x, y, z):
    head = .035*ramp(.32, .435, z)
    finger = .042*ramp(.165, .224, y)*ramp(.18, .32, x)
    return head + finger + .036*ramp(.1, .05, y) + .009*ramp(.49, .62, x)


def mend():
    # A narrow gap runs just behind each outer wing spar in the sculpt.
    coat = bpy.data.objects['coat']
    for sign in (1, -1):
        bpy.ops.mesh.primitive_uv_sphere_add(location=(sign*.597, -.133, .2016))
        patch = bpy.context.object
        patch.scale = (.124, .012, .0046)
        patch.rotation_euler = Vector((1, 0, 0)).rotation_difference(Vector((1, sign*.233, -sign*.05))).to_euler()
    coat.select_set(True)
    bpy.context.view_layer.objects.active = coat
    for obj in bpy.context.scene.objects:
        obj.select_set(obj.type == 'MESH')
    bpy.ops.object.join()
    apply(coat, 'REMESH', mode='VOXEL', voxel_size=.0024, adaptivity=0)
    apply(coat, 'SMOOTH', factor=.4, iterations=1)


if __name__ == '__main__':
    out = ROOT/'var'/HERE.name
    out.mkdir(parents=True, exist_ok=True)
    shell(HERE.name, place, .0024, 2)
    mend()
    reduce(out, detail, 4180)
