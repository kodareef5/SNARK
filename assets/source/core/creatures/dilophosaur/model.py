"""Blend the ruff by angle so each scallop rolls back towards the neck."""
from pathlib import Path

import bpy
from mathutils import Matrix
import numpy as np

from frame import ramp
from rig import AT
from theropod_model import build


def skin(mesh):
    points, indices = np.unique([v.co[:] for v in mesh.vertices], axis=0, return_inverse=True)
    sx, back, y = points.T
    x, z = abs(sx), -back
    weights = {name: np.zeros(len(points)) for name in AT}
    indices = indices.ravel()
    a, b = indices[np.array([e.vertices[:] for e in mesh.edges])].T
    src, dst = np.r_[a, b], np.r_[b, a]
    degree = np.bincount(src, minlength=len(points)).clip(1)
    # Propagate along the skin. The crests sit only millimetres in front of the folded rays.
    fan = (x > .151) & (z > .61) & (y > .533)
    hinge = (x > .047) & (x <= .151) & (z > .586) & (z < .849) & (y > .538)
    fan = fan.astype(float)
    for _ in range(38):
        nearby = np.bincount(src, weights=fan[dst], minlength=len(points))/degree
        fan[hinge] = nearby[hinge]
    arm = ramp(.092, .168, x)*ramp(.679, .529, y)*ramp(.285, .369, z)*(1-fan)
    leg = np.maximum(ramp(.032, .114, x)*ramp(.715, .406, y), ramp(.484, .419, y))
    leg *= ramp(.269, .153, abs(z))
    body = 1-arm-leg-fan
    jaw = ramp(.837, .793, y+.29*(z-.837))*ramp(.809, .871, z)
    head = ramp(.667, .799, z)
    neck = ramp(.494, .673, z)
    chest = ramp(.321, .511, z)
    weights['jaw'] = jaw*body
    weights['head'] = (head-jaw)*body
    weights['neck_2'] = (neck-head)*body
    weights['neck_1'] = (chest-neck)*body
    before = ramp(.07, .301, z)
    weights['chest'] = (before-chest)*body
    before = 1-before
    last = 'pelvis'
    for i in range(1, 7):
        name = f'tail_{i}'
        t = AT[name].y
        blend = ramp(t-.139, t+.139, back)
        weights[last] = (before-blend)*body
        before, last = blend, name
    weights[last] = before*body
    angle = np.arctan2(y-.836, np.maximum(.01, x-.066))
    high, low = ramp(.035, .97, angle), ramp(-.035, -.97, angle)
    for s, side in [(1, 'l'), (-1, 'r')]:
        part = sx*s > 0
        weights['frill_high_'+side] = part*fan*high
        weights['frill_mid_'+side] = part*fan*(1-high-low)
        weights['frill_low_'+side] = part*fan*low
        elbow = ramp(.571, .441, y-.47*(z-.403))
        wrist = ramp(.478, .571, z-.23*(y-.451))
        weights['arm_'+side] = part*arm*(1-elbow)
        weights['forearm_'+side] = part*arm*(elbow-wrist)
        weights['hand_'+side] = part*arm*wrist
        knee = ramp(.519, .369, y)
        ankle = ramp(.284, .144, y)
        toes = ramp(.089, .031, y-.31*(z-.006))
        weights['thigh_'+side] = part*leg*(1-knee)
        weights['shank_'+side] = part*leg*(knee-ankle)
        weights['hock_'+side] = part*leg*(ankle-toes)
        weights['toes_'+side] = part*leg*toes
    rows = np.stack(list(weights.values()), axis=1)
    # The thin jaw and the scalloped edge need sharper weights than the hips.
    mix = .55*ramp(.057, .15, y)*ramp(.837, .624, z)
    for _ in range(4):
        mean = np.zeros_like(rows)
        np.add.at(mean, src, rows[dst])
        rows += mix[:, None]*(mean/degree[:, None]-rows)
    rows[rows < .004] = 0
    rows[np.arange(len(rows))[:, None], rows.argsort()[:, :-4]] = 0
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
    body.name = body.data.name = 'dilophosaur_body'
    body.data.materials.clear()
    body.data.materials.append(bpy.data.materials.get('dilophosaur') or bpy.data.materials.new('dilophosaur'))
    arm = build()
    groups = [body.vertex_groups.new(name=name) for name in AT]
    for i, row in enumerate(skin(body.data)):
        for k in np.flatnonzero(row):
            groups[k].add([i], float(row[k]), 'REPLACE')
    body.parent = arm
    body.modifiers.new('skin', 'ARMATURE').object = arm


if __name__ == '__main__':
    make()
