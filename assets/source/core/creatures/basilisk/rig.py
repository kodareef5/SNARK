"""The game uses metres, with +X left, +Y up and +Z ahead."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


def joints():
    yield 'chest', None, (0, .36, 0)
    for i, (z, y) in enumerate([(.65, .36), (1.08, .36), (1.58, .38), (2.13, .39)]):
        yield f'neck_{i+1}', f'neck_{i}' if i else 'chest', (0, y, z)
    yield 'head', 'neck_4', (0, .41, 2.68)
    yield 'jaw', 'head', (0, .336, 3.082)
    heights = [.36, .36, .35, .34, .32, .305, .26, .247, .217, .20, .178, .171, .157,
               .142, .117, .105, .097, .087, .08, .076, .078]
    for i, y in enumerate(heights):
        yield f'tail_{i+1}', f'tail_{i}' if i else 'chest', (0, y, -.72-.732*i)
    yield 'earth', 'chest', (0, .36, 0)
    yield 'stones', 'chest', (0, .36, 0)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
TAIL = [name for name in AT if name.startswith('tail_')]


def build():
    data = bpy.data.armatures.new('basilisk')
    arm = bpy.data.objects.new('basilisk', data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, at in AT.items():
        bone = data.edit_bones.new(name)
        bone.head = at
        bone.tail = at + Vector((0, .1, 0))
        if PARENT[name]:
            bone.parent = data.edit_bones[PARENT[name]]
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm
