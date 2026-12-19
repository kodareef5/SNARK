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
    trunk = ramp(-1.85, -.63, z)
    neck = ramp(2.17, 3.53, z)
    head = ramp(9.72, 10.61, z)
    jaw = ramp(10.5, 10.74, z)*ramp(6.105, 6.085, y+.042*(z-10.76))
    tail = ramp(2.52, 3.97, back)
    weights['pelvis'] = (1-trunk)*(1-tail)
    weights['chest'] = trunk*(1-neck)
    for i in range(2, 8):
        edge = -AT[f'neck_{i}'].y
        w = ramp(edge-.79, edge+.79, z)
        weights[f'neck_{i-1}'] = neck*(1-w)
        neck *= w
    weights['neck_7'] = neck*(1-head)
    weights['head'] = head*(1-jaw)
    weights['jaw'] = head*jaw
    for i in range(2, 10):
        edge = AT[f'tail_{i}'].y
        w = ramp(edge-.81, edge+.81, back)
        weights[f'tail_{i-1}'] = tail*(1-w)
        tail *= w
    weights['tail_9'] = tail
    a, b = indices[np.asarray([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    for paw in PAWS:
        fore = paw.startswith('fore')
        lateral = x if paw.endswith('_l') else -x
        foot = ramp(1.01, .29, y)
        bend = ramp(2.6, 1.11, y)
        axle = 2.22 if fore else -2.34
        exposed = ramp(2.01, 1.54, y)*ramp(1.08, .82, abs(z-axle))
        shoulder = ramp(.36, .89, lateral)*ramp(3.84, 2.17, y)*ramp(1.26, .57, abs(z-axle))
        share = np.maximum(exposed, shoulder)*ramp(.15, .41, lateral)
        for row in weights.values():
            row *= 1-share
        weights[paw] = share*foot
        weights[paw.replace('paw', 'lower')] = share*(bend-foot)
        weights[paw.replace('paw', 'upper')] = share*(1-bend)
    # Smooth across the armpit along the surface, keeping flat soles rigid.
    degree = np.bincount(src, minlength=len(points)).clip(1)
    mix = .65*ramp(.31, .84, y)*ramp(10.75, 10.12, z)
    mix *= ramp(10.68, 10.49, z)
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
    body.name = body.data.name = 'bronto_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('bronto') or bpy.data.materials.new('bronto'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    # Round the underside up between the planted legs, leaving room for a standing helmet.
    points = np.array([v.co[:] for v in body.data.vertices])
    x, back, y = points.T
    tuck = ramp(1.46, .52, abs(x))*ramp(2.28, .58, abs(back-.38))
    y += .36*tuck*ramp(.94, 1.52, y)*ramp(3.28, 1.68, y)
    body.data.vertices.foreach_set("co", points.ravel())
    body.data.update()
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
