"""Bind the reduced sculpt, welding chart twins for skinning only."""
from pathlib import Path

import bpy
from mathutils import Matrix
import numpy as np

from rig import AT, PAWS, build


def ramp(a, b, v):
    w = np.clip((v-a)/(b-a), 0, 1)
    return w*w*(3-2*w)


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    indices = indices.ravel()
    x, back, y = points.T
    z = -back
    weights = {name: np.zeros(len(points)) for name in AT}
    trunk = ramp(-.81, -.06, z)
    neck = ramp(.77, 1.58, z)
    head = ramp(1.36, 1.92, z)
    # Separate the lower tusks and tongue along the open mouth.
    jaw = ramp(1.91, 2.12, z)*ramp(1.589, 1.47, y+.17*(z-2.04))
    tail = ramp(1.24, 1.33, back)*ramp(1.95, 1.70, y)
    weights['pelvis'] = (1-trunk)*(1-tail)
    weights['chest'] = trunk*(1-neck)
    weights['neck'] = neck*(1-head)
    weights['head'] = head*(1-jaw)
    weights['jaw'] = head*jaw
    for i, edge in enumerate([1.62, 1.36, 1.16]):
        w = ramp(edge+.145, edge-.145, y)
        weights[f'tail_{i+1}'] = tail*(1-w)
        tail *= w
    weights['tail_4'] = tail
    a, b = indices[np.asarray([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    for paw in PAWS:
        fore = paw.startswith('fore')
        lateral = x if paw.endswith('_l') else -x
        foot = ramp(.356, .159, y)
        bend = ramp(1.04, .55, y) if fore else ramp(1.14, .64, y)
        axle = .9 if fore else -.855
        exposed = ramp(1.04, .94, y)*ramp(.65, .4, abs(z-axle))
        shoulder = ramp(.125, .34, lateral)*ramp(1.69, 1.03, y)*ramp(.63, .31, abs(z-axle))
        share = np.maximum(exposed, shoulder)*ramp(.035, .122, lateral)*(1-weights['tail_4'])
        for row in weights.values():
            row *= 1-share
        weights[paw] = share*foot
        weights[paw.replace('paw', 'lower')] = share*(bend-foot)
        weights[paw.replace('paw', 'upper')] = share*(1-bend)
    # Smooth across the armpit along the surface, keeping flat soles rigid.
    degree = np.bincount(src, minlength=len(points)).clip(1)
    mix = .65*ramp(.1, .21, y)*ramp(2.24, 1.9, z)
    rows = np.stack(list(weights.values()), axis=1)
    for _ in range(7):
        mean = np.zeros_like(rows)
        np.add.at(mean, src, rows[dst])
        rows += mix[:, None]*(mean/degree[:, None]-rows)
    rows[np.arange(len(points))[:, None], np.argsort(-rows, axis=1)[:, 4:]] = 0
    rows[rows < .012] = 0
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
    body.name = body.data.name = 'daeodon_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('daeodon') or bpy.data.materials.new('daeodon'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
