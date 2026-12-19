"""Bind the wing claws to the wrist and keep the long flight feathers on the hand."""
from pathlib import Path

import bpy
from mathutils import Matrix
import numpy as np

from frame import ramp
from rig import AT, build


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    sx, back, y = points.T
    x, z = abs(sx), -back
    weights = {name: np.zeros(len(points)) for name in AT}
    wing = ramp(.079, .152, x)*ramp(.282, .349, y)
    leg = (1-ramp(.241, .338, y))*ramp(.009, .062, x)*(1-wing)
    body = 1-leg-wing
    jaw = ramp(.492, .445, y+.125*(z-.64))*ramp(.6, .681, z)
    neck = ramp(.26, .381, z)
    head = ramp(.452, .568, z)
    chest = ramp(.01, .179, z)
    weights['jaw'] = jaw*body
    weights['head'] = (head-jaw)*body
    weights['neck'] = (neck-head)*body
    weights['chest'] = (chest-neck)*body
    before = 1-chest
    last = 'pelvis'
    for i in range(1, 5):
        name = f'tail_{i}'
        t = AT[name].y
        blend = ramp(t-.11, t+.11, back)
        weights[last] = (before-blend)*body
        before, last = blend, name
    weights[last] = before*body
    for s, side in [(1, 'l'), (-1, 'r')]:
        feather = wing*(s*sx > 0)
        elbow = ramp(.183, .344, x)
        wrist = ramp(.329, .562, x+.117*(z-.066))
        tips = ramp(.646, .854, x)
        weights['arm_'+side] = (1-elbow)*feather
        weights['elbow_'+side] = (elbow-wrist)*feather
        weights['wrist_'+side] = (wrist-tips)*feather
        weights['tips_'+side] = tips*feather
        limb = leg*(s*sx > 0)
        hock = ramp(.229, .156, y)
        foot = ramp(.104, .059, y)
        weights['leg_'+side] = (1-hock)*limb
        weights['hock_'+side] = (hock-foot)*limb
        weights['toes_'+side] = foot*limb
    rows = np.stack(list(weights.values()), axis=1)
    rows[rows < .004] = 0
    rows[np.arange(len(rows))[:, None], rows.argsort()[:, :-4]] = 0
    return (rows/rows.sum(axis=1, keepdims=True))[indices.ravel()]


def make():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(Path(__file__).with_name('body.glb')), merge_vertices=False)
    imported = set(bpy.data.objects)-before
    body, = [o for o in imported if o.type == 'MESH']
    body.data.transform(body.matrix_world)
    body.parent = None
    body.matrix_world = Matrix.Identity(4)
    for other in imported-{body}:
        bpy.data.objects.remove(other, do_unlink=True)
    body.name = body.data.name = 'archaeopteryx_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('archaeopteryx') or bpy.data.materials.new('archaeopteryx'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
