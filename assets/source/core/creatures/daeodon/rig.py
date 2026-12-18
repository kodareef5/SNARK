"""The game uses metres, with +X left, +Y up and +Z ahead."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


def joints():
    yield 'pelvis', None, (0, 1.54, -.82)
    yield 'chest', 'pelvis', (0, 1.62, .12)
    yield 'neck', 'chest', (0, 1.82, 1.14)
    yield 'head', 'neck', (0, 1.84, 1.75)
    yield 'jaw', 'head', (0, 1.565, 2.012)
    for i, (y, z) in enumerate([(1.82, -1.21), (1.62, -1.342), (1.36, -1.37), (1.16, -1.43)]):
        yield f'tail_{i+1}', 'pelvis' if not i else f'tail_{i}', (0, y, z)
    for front, pair in [(True, 'fore'), (False, 'hind')]:
        for side, sign in [('l', 1), ('r', -1)]:
            upper, lower, paw = [f'{pair}_{part}_{side}' for part in ('upper', 'lower', 'paw')]
            yield upper, 'chest' if front else 'pelvis', (
                (sign*.354, 1.47, 1.01) if front else (sign*.286, 1.48, -.92))
            yield lower, upper, (sign*.358, .78, .665) if front else (sign*.286, .855, -.53)
            yield paw, lower, (sign*.354, .193, .91) if front else (sign*.286, .19, -1.04)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
PAWS = [name for name in AT if '_paw_' in name]


def build():
    data = bpy.data.armatures.new('daeodon')
    arm = bpy.data.objects.new('daeodon', data)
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
