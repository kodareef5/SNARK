"""Skeleton for a runner with a long plumed tail and folding wings."""
import bpy
from mathutils import Vector


def B(at):
    x, y, z = at
    return Vector((x, -z, y))


def joints():
    yield 'pelvis', None, (0., .346, 0.)
    yield 'chest', 'pelvis', (0., .371, .123)
    yield 'neck', 'chest', (0., .39, .315)
    yield 'head', 'neck', (0., .472, .534)
    yield 'jaw', 'head', (0., .457, .622)
    for i, z in enumerate((-.115, -.339, -.603, -.913)):
        yield f'tail_{i+1}', f'tail_{i}' if i else 'pelvis', (0, .36, z)
    for s, side in [(1, 'l'), (-1, 'r')]:
        yield 'arm_'+side, 'chest', (.085*s, .393, .194)
        yield 'elbow_'+side, 'arm_'+side, (.268*s, .392, .201)
        yield 'wrist_'+side, 'elbow_'+side, (.466*s, .39, .259)
        yield 'tips_'+side, 'wrist_'+side, (.752*s, .39, .19)
        yield 'leg_'+side, 'pelvis', (.063*s, .337, .048)
        yield 'hock_'+side, 'leg_'+side, (.062*s, .19, -.102)
        yield 'toes_'+side, 'hock_'+side, (.07*s, .038, -.059)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}


def build():
    data = bpy.data.armatures.new('archaeopteryx')
    arm = bpy.data.objects.new('archaeopteryx', data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, at in AT.items():
        bone = data.edit_bones.new(name)
        bone.head = at
        bone.tail = at + Vector((0, .077, 0))
        if PARENT[name]:
            bone.parent = data.edit_bones[PARENT[name]]
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm
