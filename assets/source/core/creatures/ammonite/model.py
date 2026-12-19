"""Blend the soft mantle at the shell lip and skin each arm along its own curve."""
from pathlib import Path

import bpy
from mathutils import Matrix
import numpy as np

from frame import ARMS, nearest, ramp
from rig import AT, build


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    p = points[:, (0, 2, 1)]*[1, 1, -1]
    x, y, z = p.T
    soft = ramp(.474, .612, z-.49*(y-.522)**2)
    arm, t, distance = nearest(p)
    blend = ramp(-.13, .63, t)*ramp(.118, .059, distance)*soft
    bend = ramp(.34, 1.67, t)
    tip = ramp(1.32, 2.61, t)
    weights = [1-soft, soft-blend]
    for i in range(len(ARMS)):
        active = blend*(arm == i)
        weights.extend([active*(1-bend), active*(bend-tip), active*tip])
    rows = np.stack(weights, axis=1)
    # Diffuse across the web between roots without crossing the water between arms.
    a, b = indices.ravel()[np.array([e.vertices[:] for e in mesh.edges])].T
    ends = np.concatenate([a, b])
    count = np.bincount(ends)[:, None]
    for _ in range(2):
        other = np.zeros_like(rows)
        np.add.at(other, ends, rows[np.concatenate([b, a])])
        rows = .58*rows+.42*other/count
    rows[z <= .474] = [1]+[0]*(len(AT)-1)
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
    body.name = body.data.name = 'ammonite_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('ammonite') or bpy.data.materials.new('ammonite'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
