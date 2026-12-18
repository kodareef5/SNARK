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
    trunk = ramp(-.59, .38, z)
    neck = ramp(.53, 1., z)
    head = ramp(.82, 1.22, z)
    jaw = ramp(1.16, 1.39, z)*ramp(.95, .81, y)*ramp(1.64, 1.51, z)
    tail = ramp(.89, 1.4, back)*ramp(.87, .40, y)
    weights['pelvis'] = (1-trunk)*(1-tail)
    weights['chest'] = trunk*(1-neck)
    weights['neck'] = neck*(1-head)
    weights['head'] = head*(1-jaw)
    weights['jaw'] = head*jaw
    for i, edge in enumerate([1.3, 1.58, 1.89]):
        w = ramp(edge-.18, edge+.18, back)
        weights[f'tail_{i+1}'] = tail*(1-w)
        tail *= w
    weights['tail_4'] = tail
    a, b = indices[np.asarray([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    for paw in PAWS:
        fore = paw.startswith('fore')
        axle = .77 if fore else -.55
        lateral = x if paw.endswith('_l') else -x
        foot = ramp(.25, .105, y) if fore else ramp(.26, .11, y)
        bend = ramp(.59, .29, y)
        if fore:
            limb = ramp(.06, .3, lateral)*ramp(.88, .41, y)*ramp(.52, .22, abs(z-axle))
        else:
            limb = ramp(.15, .45, lateral)*ramp(.97, .38, y)*ramp(.61, .30, abs(z-axle))
        # Below the belly the web and flank almost touch. Trace the web along its edges.
        toes = (lateral > .18) & (y < .09) & (abs(z-axle) < .31)
        while True:
            more = toes.copy()
            more[dst[toes[src]]] = True
            more &= y < .27
            if np.array_equal(more, toes):
                break
            toes = more
        if not fore:
            foot = np.maximum(foot, toes*ramp(-.54, -.22, z))
        share = limb*(1-foot) + toes*foot
        for row in weights.values():
            row *= 1-share
        weights[paw] = share*foot
        weights[paw.replace('paw', 'lower')] = share*(bend-foot)
        weights[paw.replace('paw', 'upper')] = share*(1-bend)
    # Smooth across the armpit along the surface, keeping flat soles rigid.
    degree = np.bincount(src, minlength=len(points)).clip(1)
    mix = .66*ramp(.075, .17, y)
    rows = np.stack(list(weights.values()), axis=1)
    for _ in range(16):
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
    body.name = body.data.name = 'castoroides_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('castoroides') or bpy.data.materials.new('castoroides'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
