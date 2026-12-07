"""Blender: bone-heat weights for a reduced scan on bones laid along the scan's own joints.

heat_weights.py -- IN.npz OUT.npz. IN holds points, tri, names, parent, heads and tails in metres, Y up.
"""
import sys

import bpy
import numpy as np


def blender(p):
    return np.ascontiguousarray(p[..., [0, 2, 1]] * np.array([1, -1, 1], 'f4'))


def main():
    source, target = sys.argv[sys.argv.index('--') + 1:][:2]
    data = np.load(source)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    points, tri = blender(data['points']), data['tri']
    mesh = bpy.data.meshes.new('scan')
    mesh.from_pydata(points.tolist(), [], tri.tolist())
    mesh.update()
    body = bpy.data.objects.new('scan', mesh)
    bpy.context.collection.objects.link(body)
    arm = bpy.data.armatures.new('rig')
    rig = bpy.data.objects.new('rig', arm)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    names = [str(n) for n in data['names']]
    heads, tails = blender(data['heads']), blender(data['tails'])
    for name, parent, head, tail in zip(names, data['parent'], heads, tails):
        bone = arm.edit_bones.new(name)
        bone.head, bone.tail = head.tolist(), tail.tolist()
        if parent >= 0:
            bone.parent = arm.edit_bones[names[parent]]
    bpy.ops.object.mode_set(mode='OBJECT')
    for bone in arm.bones:
        bone.use_deform = str(bone.name) in set(str(n) for n in data['deform'])
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    weights = np.zeros((len(points), len(names)), 'f4')
    index = {g.index: names.index(g.name) for g in body.vertex_groups}
    for v in mesh.vertices:
        for g in v.groups:
            weights[v.index, index[g.group]] = g.weight
    np.savez(target, weights=weights)
    print(f'{(weights.sum(1) > 0).mean():.2%} of the reduced scan weighted', flush=True)


if __name__ == '__main__':
    main()
