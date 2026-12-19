"""The game uses metres, with +X left, +Y up and +Z ahead."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


NECK = [(3.87, 2.94), (4.2, 4), (4.51, 5), (4.84, 6), (5.13, 7), (5.5, 8), (5.83, 9.07)]
TAIL = [(3.76, -3.19), (3.76, -4.27), (3.71, -5.31), (3.62, -6.37), (3.59, -7.4),
        (3.55, -8.45), (3.54, -9.51), (3.51, -10.57), (3.41, -11.63)]


def joints():
    yield 'pelvis', None, (0, 3.62, -1.92)
    yield 'deck', 'pelvis', (0, 6.25, 0)
    yield 'chest', 'pelvis', (0, 3.42, .22)
    for i, (y, z) in enumerate(NECK):
        yield f'neck_{i+1}', 'chest' if not i else f'neck_{i}', (0, y, z)
    yield 'head', 'neck_7', (0, 6.11, 10.24)
    yield 'jaw', 'head', (0, 6.135, 10.4)
    for i, (y, z) in enumerate(TAIL):
        yield f'tail_{i+1}', 'pelvis' if not i else f'tail_{i}', (0, y, z)
    for front, pair in [(True, 'fore'), (False, 'hind')]:
        for side, sign in [('l', 1), ('r', -1)]:
            upper, lower, paw = [f'{pair}_{part}_{side}' for part in ('upper', 'lower', 'paw')]
            yield upper, 'chest' if front else 'pelvis', (
                (sign*.84, 3.48, 2.18) if front else (sign*1.22, 3.68, -2.31))
            yield lower, upper, (sign*.9, 1.91, 1.76) if front else (sign*1.33, 2.02, -1.91)
            yield paw, lower, (sign*.86, .53, 2.21) if front else (sign*1.31, .62, -2.56)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
PAWS = [name for name in AT if '_paw_' in name]


def build():
    data = bpy.data.armatures.new('bronto')
    arm = bpy.data.objects.new('bronto', data)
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
