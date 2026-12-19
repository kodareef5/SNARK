"""Skeleton for a long-tailed flier with wing claws and folding membranes."""
import bpy
from mathutils import Vector


def B(at):
    x, y, z = at
    return Vector((x, -z, y))


def joints():
    yield 'pelvis', None, (0, .184, 0)
    yield 'chest', 'pelvis', (0, .192, .106)
    yield 'neck', 'chest', (0, .19, .216)
    yield 'head', 'neck', (0, .245, .331)
    yield 'jaw', 'head', (0, .212, .344)
    for i, z in enumerate((-.075, -.243, -.446, -.658)):
        yield f'tail_{i+1}', f'tail_{i}' if i else 'pelvis', (0, .191, z)
    for s, side in [(1, 'l'), (-1, 'r')]:
        yield 'arm_'+side, 'chest', (.062*s, .198, .13)
        yield 'elbow_'+side, 'arm_'+side, (.185*s, .197, .13)
        yield 'wrist_'+side, 'elbow_'+side, (.325*s, .21, .171)
        yield 'tips_'+side, 'wrist_'+side, (.567*s, .203, .14)
        yield 'leg_'+side, 'pelvis', (.042*s, .173, -.012)
        yield 'hock_'+side, 'leg_'+side, (.05*s, .09, -.102)
        yield 'toes_'+side, 'hock_'+side, (.061*s, .021, -.147)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}


def build():
    data = bpy.data.armatures.new('dimorph')
    arm = bpy.data.objects.new('dimorph', data)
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
