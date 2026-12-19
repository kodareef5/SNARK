"""Bind the reduced sculpt, welding chart twins for skinning only."""
from pathlib import Path

import bpy
from mathutils import Matrix
import numpy as np

from frame import ramp
from rig import AT, TAIL, build


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    indices = indices.ravel()
    x, back, y = points.T
    z = -back
    weights = {name: np.zeros(len(points)) for name in AT}
    for chain, axis in [(['neck', 'skull'], z), (TAIL+['flukes'], back)]:
        last = 'chest'
        for name in chain:
            center = AT[name].y if name in TAIL or name == 'flukes' else -AT[name].y
            half = .42 if name in TAIL else .353
            before = ramp(center-half, center+half, axis)
            weights[last] -= before
            weights[name] += before
            last = name
    weights['chest'] += 1
    weights['jaw'] = ramp(1.529, 1.343, y+.024*(z-4))*ramp(3.287, 4.076, z)
    weights['skull'] -= weights['jaw']
    for s, side in [(1, 'l'), (-1, 'r')]:
        fluke = ramp(.086, .62, s*x)*ramp(10.46, 10.88, back)
        weights['fluke_'+side] = fluke
        weights['flukes'] -= fluke
        fin = ramp(.79, 1.075, s*x)*ramp(1.228, 1.007, y)*(z > .56)
        bend = ramp(1.135, 1.622, s*x)
        tip = ramp(1.617, 1.981, s*x)
        weights['pectoral_'+side] = fin*(1-bend)
        weights['fin_'+side] = fin*(bend-tip)
        weights['tip_'+side] = fin*tip
        for name in ('chest', 'neck', 'skull'):
            weights[name] *= 1-fin
    rows = np.stack(list(weights.values()), axis=1)
    rows[rows < .003] = 0
    return (rows/rows.sum(axis=1, keepdims=True))[indices]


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
    body.name = body.data.name = 'basilosaurus_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('basilosaurus') or bpy.data.materials.new('basilosaurus'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
