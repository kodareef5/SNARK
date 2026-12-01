"""Bind the source topology and its UVs to the native walking and riding skeleton."""
import hashlib
from pathlib import Path
import sys

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from plan import BONES, fit

SOURCE_HASH = 'd9482d776be7dc7dfd2e785beb99f05103a9cfc4060340c0dc9d5f62da6727b6'
NAMES = [name for name, *_ in BONES]


def smooth(value, lo, hi):
    t = np.clip((value - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def chain(value, cuts):
    transitions = [smooth(value, centre - width, centre + width) for centre, width in cuts]
    return [1 - transitions[0], *(a - b for a, b in zip(transitions, transitions[1:])), transitions[-1]]


def bind(points, sources):
    x, h, z = points.T
    skull = sum(weight for name, weight in sources.items() if name.startswith('Head'))
    neck = np.maximum(skull, smooth(z, 2.65, 5.05) * (h > 2.5))
    jaw = sources['Head.002']
    heel = (1 - smooth(z, .3, 1.5)) * (1 - smooth(h, -.1, 1.75))
    fitted = np.array([fit(*p, n, j, f) for p, n, j, f in zip(points, neck, jaw, heel)])
    weights = np.zeros((len(points), len(NAMES)))

    def layer(names, amounts, blend):
        weights[:] *= 1 - blend[:, None]
        for name, amount in zip(names, amounts):
            weights[:, NAMES.index(name)] += amount * blend

    spine = ['tail_5', 'tail_4', 'tail_3', 'tail_2', 'tail_1', 'pelvis', 'chest', 'neck_1', 'neck_2', 'skull']
    cuts = [(-7.29,.6), (-5.48,.6), (-3.77,.7), (-2.21,.7), (-.76,.75),
            (.92,.75), (2.72,.62), (4.02,.48), (5.35,.43)]
    layer(spine, chain(z, cuts), np.ones_like(z))
    for side, sign in [('l', 1), ('r', -1)]:
        for hind in [True, False]:
            prefix = 'Back' if hind else 'Front'
            native = ['toes', 'hock', 'shank', 'thigh'] if hind else ['manus', 'forearm', 'upper_arm']
            cuts = [(-.13,.20), (.78,.30), (2.12,.44)] if hind else [(-.09,.17), (1.29,.34)]
            owner = sum(v for k, v in sources.items() if k.startswith(prefix) and k.endswith(f'.{side.upper()}'))
            fade = 1 - smooth(h, 2.3 if hind else 1.65, 4.85 if hind else 3.95)
            limb_weight = owner * fade * smooth(sign*x, .05, .36)
            # Every part of a planted sole travels with its own leg.
            lower = (z < .35) if hind else (z > 1.5) & (z < 3.75)
            lower = lower * (sign*x > 0) * (1 - smooth(h, 1.28, 1.72))
            limb_weight = np.maximum(limb_weight, lower)
            layer([f'{n}_{side}' for n in native], chain(h, cuts), limb_weight)
    # The skull owns the projecting tube even where it crosses the neck in side view.
    layer(['skull'], [1], skull)
    crest = skull * smooth(h, 4.63, 5.28) * (1 - smooth(z, 5.83, 6.48))
    tip = 1 - smooth(z, 4.97, 5.54)
    layer(['crest_root', 'crest_tip'], [1-tip, tip], crest)
    layer(['jaw'], [1], jaw)
    joints = np.argsort(-weights, axis=1, kind='stable')[:, :4]
    strongest = np.take_along_axis(weights, joints, axis=1)
    return fitted, joints, strongest / strongest.sum(axis=1)[:, None]


def build():
    source = HERE / 'source.glb'
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_HASH:
        raise ValueError('The parasaur source differs from the credited download')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source))
    obj = bpy.data.objects['Mesh']
    obj.find_armature().data.pose_position = 'REST'
    bpy.context.view_layer.update()
    mesh = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    source_points = np.array([(v.co.x, v.co.z, -v.co.y) for v in mesh.vertices])
    # The glTF splits UV islands. Join their geometry before refitting the seam normals.
    points, original, weld = np.unique(source_points.round(5), axis=0, return_index=True, return_inverse=True)
    groups = {g.name: np.zeros(len(points)) for g in obj.vertex_groups}
    for i, index in enumerate(original):
        for g in obj.data.vertices[int(index)].groups:
            groups[obj.vertex_groups[g.group].name][i] = g.weight
    # Align the soles and bill with the rigging stations.
    points[:, 1] -= points[:, 1].min() + .535
    points[:, 2] += 7.322 - points[:, 2].max()
    fitted, joints, weights = bind(points, groups)
    tri = np.array([weld[list(p.vertices)] for p in mesh.polygons], np.int32)
    layer = mesh.uv_layers[0].data
    uv = np.array([[tuple(layer[k].uv) for k in p.loop_indices] for p in mesh.polygons])
    uv = np.rint(65535 * uv) / 65535
    du = uv[:, 1] - uv[:, 0]
    dv = uv[:, 2] - uv[:, 0]
    # The mirrored islands need separate vertices when the exporter builds tangents.
    uv[(du[:, 0] * dv[:, 1] - du[:, 1] * dv[:, 0]) < 0, :, 0] += 2 / 65535
    np.savez_compressed(HERE / 'skin.npz', points=fitted.astype('f4'), tri=tri, uv=uv.astype('f4'),
                        slots=np.zeros(len(tri), np.int16), materials=['parasaur_hide'], bones=NAMES,
                        joints=joints.astype('u1'), weights=weights.astype('f4'))


if __name__ == '__main__':
    build()
