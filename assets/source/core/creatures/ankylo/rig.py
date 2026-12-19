"""The game uses metres, with +X left, +Y up and +Z ahead."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


def joints():
    yield 'pelvis', None, (0, 1.24, 0)
    yield 'chest', 'pelvis', (0, 1.34, .12)
    yield 'neck', 'chest', (0, 1.29, 1.22)
    yield 'head', 'neck', (0, 1.26, 1.84)
    yield 'jaw', 'head', (0, 1.19, 2.15)
    for i, (y, z) in enumerate([(1.22, -1.39), (1.19, -1.78), (1.16, -2.2),
                                (1.13, -2.62), (1.11, -3.04), (1.11, -3.45)]):
        yield f'tail_{i+1}', 'pelvis' if not i else f'tail_{i}', (0, y, z)
    for front, pair in [(True, 'fore'), (False, 'hind')]:
        for side, sign in [('l', 1), ('r', -1)]:
            upper, lower, paw = [f'{pair}_{part}_{side}' for part in ('upper', 'lower', 'paw')]
            yield upper, 'chest' if front else 'pelvis', (
                (sign*.56, 1.21, 1.04) if front else (sign*.61, 1.22, -1.07))
            yield lower, upper, (sign*.59, .618, .823) if front else (sign*.65, .606, -.861)
            yield paw, lower, (sign*.59, .18, 1.01) if front else (sign*.59, .19, -1.08)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
PAWS = [name for name in AT if '_paw_' in name]


def build():
    data = bpy.data.armatures.new('ankylo')
    arm = bpy.data.objects.new('ankylo', data)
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
