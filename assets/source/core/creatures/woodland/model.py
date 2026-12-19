"""Bind the reduced sculpt, welding chart twins for skinning only."""

import bpy
from mathutils import Matrix
import numpy as np

from rig import AT, PAWS, build
from frame import HERE, NAME


def ramp(a, b, v):
    w = np.clip((v-a)/(b-a), 0, 1)
    return w*w*(3-2*w)


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    indices = indices.ravel()
    x, back, y = points.T
    z = -back
    weights = {name: np.zeros(len(points)) for name in AT}
    length = AT['pelvis'].y
    trunk = ramp(-length, -.02, z)
    neck = ramp(-AT['neck'].y*.63, -AT['head'].y*.94, z)
    head = ramp(-AT['neck'].y*1.03, -AT['head'].y+.05, z)
    hinge = -AT['jaw'].y
    # Follow the gap between the lips. The teeth at the tip belong to the upper arcade.
    span, slope = {'direwolf': (.117, .31), 'direbear': (.222, .23), 'dimetrodon': (.089, .19)}[NAME]
    along = z-hinge
    split = y-AT['jaw'].z+slope*along
    jaw = ramp(-.65*span, span, along)*ramp(.25*span, -.22*span, split)
    head = np.maximum(head, jaw)
    neck = np.maximum(neck, head)
    base = AT['tail_1'].y
    tail = ramp(base-.08, base+.09, back)*ramp(.26, .09, abs(x))
    if NAME == 'dimetrodon':
        tail *= ramp(.65, .37, y)
    elif NAME == 'direwolf':
        tail *= ramp(.65, .81, y)
    weights['pelvis'] = (1-trunk)*(1-tail)
    weights['chest'] = trunk*(1-neck)
    weights['neck'] = neck*(1-head)
    weights['head'] = head*(1-jaw)
    weights['jaw'] = head*jaw
    segments = 2 if NAME == 'direbear' else 4
    for i in range(1, segments):
        edge = AT[f'tail_{i+1}'].y
        blend = (edge-AT[f'tail_{i}'].y)*.62
        w = ramp(edge-blend, edge+blend, back)
        weights[f'tail_{i}'] = tail*(1-w)
        tail *= w
    weights[f'tail_{segments}'] = tail
    a, b = indices[np.asarray([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    for paw in PAWS:
        fore = paw.startswith('fore')
        lateral = x if paw.endswith('_l') else -x
        ankle = AT[paw]
        knee = AT[paw.replace('paw', 'lower')]
        hip = AT[paw.replace('paw', 'upper')]
        foot = ramp(ankle.z*1.43, ankle.z*.65, y)
        bend = ramp(knee.z*1.25, knee.z*.65, y)
        width = {'direwolf': .42, 'direbear': .77, 'dimetrodon': .32}[NAME]
        h = hip.z
        if NAME == 'dimetrodon':
            exposed = ramp(.159, .054, y)*ramp(.135, .245, lateral)
            shoulder = ramp(.164, .354, lateral)*ramp(.4, .2, y)
        else:
            exposed = ramp(.61*h, .46*h, y)
            shoulder = ramp(.28, .95, lateral/abs(hip.x))*ramp(h*1.04, h*.54, y)
        share = np.maximum(exposed, shoulder)*ramp(.01, .089, lateral)
        share *= ramp(width*1.16, width*.74, abs(z+hip.y))*ramp(-.01, .12, z if fore else -z)
        for row in weights.values():
            row *= 1-share
        weights[paw] = share*foot
        weights[paw.replace('paw', 'lower')] = share*(bend-foot)
        weights[paw.replace('paw', 'upper')] = share*(1-bend)
    # Smooth across the armpit along the surface, keeping flat soles rigid.
    degree = np.bincount(src, minlength=len(points)).clip(1)
    mix = .62*ramp(.046, .155, y)*ramp(hinge+.12, hinge-.03, z)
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
    bpy.ops.import_scene.gltf(filepath=str(HERE/'body.glb'), merge_vertices=False)
    imported = set(bpy.data.objects)-before
    body, = [o for o in imported if o.type == 'MESH']
    body.data.transform(body.matrix_world)
    body.parent = None
    body.matrix_world = Matrix.Identity(4)
    for other in imported-{body}:
        bpy.data.objects.remove(other, do_unlink=True)
    body.name = body.data.name = NAME+'_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get(NAME) or bpy.data.materials.new(NAME))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
