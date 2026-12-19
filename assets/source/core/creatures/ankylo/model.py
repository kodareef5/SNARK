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
    trunk = ramp(-1.18, -.74, z)
    neck = ramp(.92, 1.61, z)
    head = ramp(1.61, 2.03, z)
    jaw = ramp(2.11, 2.26, z)*ramp(1.24, 1.168, y+.48*(z-2.26))
    tail = ramp(1.25, 1.61, back)
    weights['pelvis'] = (1-trunk)*(1-tail)
    weights['chest'] = trunk*(1-neck)
    weights['neck'] = neck*(1-head)
    weights['head'] = head*(1-jaw)
    weights['jaw'] = head*jaw
    for i in range(2, 7):
        edge = AT[f'tail_{i}'].y
        w = ramp(edge-.264, edge+.264, back)
        weights[f'tail_{i-1}'] = tail*(1-w)
        tail *= w
    weights['tail_6'] = tail
    a, b = indices[np.asarray([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    for paw in PAWS:
        fore = paw.startswith('fore')
        lateral = x if paw.endswith('_l') else -x
        foot = ramp(.335, .146, y)
        bend = ramp(.859, .376, y)
        axle = 1.01 if fore else -1.05
        exposed = ramp(.60, .48, y)*ramp(.56, .39, abs(z-axle))
        shoulder = ramp(.26, .48, lateral)*ramp(1.24, .73, y)*ramp(.55, .30, abs(z-axle))
        share = np.maximum(exposed, shoulder)*ramp(.12, .24, lateral)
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
    body.name = body.data.name = 'ankylo_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('ankylo') or bpy.data.materials.new('ankylo'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
