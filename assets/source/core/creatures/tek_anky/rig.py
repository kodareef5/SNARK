"""The game uses metres, with +X left, +Y up and +Z ahead."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


def joints():
    yield 'pelvis', None, (0, 1.87, 0)
    yield 'chest', 'pelvis', (0, 2.10, .12)
    yield 'neck', 'chest', (0, 2.07, 1.75)
    yield 'head', 'neck', (0, 2.06, 2.73)
    yield 'jaw', 'head', (0, 1.91, 3.22)
    for side, sign in [('l', 1), ('r', -1)]:
        yield 'gun_'+side, 'chest', (sign*1.105, 2.446, 1.51)
    for i, (y, z) in enumerate([(2.03, -2.56), (1.94, -3.15), (1.91, -3.85),
                                (1.88, -4.56), (1.87, -5.21), (1.90, -5.98)]):
        yield f'tail_{i+1}', 'pelvis' if not i else f'tail_{i}', (0, y, z)
    for front, pair in [(True, 'fore'), (False, 'hind')]:
        for side, sign in [('l', 1), ('r', -1)]:
            upper, lower, paw = [f'{pair}_{part}_{side}' for part in ('upper', 'lower', 'paw')]
            pivot = 1.57 if front else -1.58
            yield upper, 'chest' if front else 'pelvis', (sign*.92, 1.64, pivot)
            yield lower, upper, (sign*1.20, .905, pivot+(-.285 if front else .275))
            yield paw, lower, (sign*.985, .293, pivot)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
PAWS = [name for name in AT if '_paw_' in name]


def build():
    data = bpy.data.armatures.new('tek_anky')
    arm = bpy.data.objects.new('tek_anky', data)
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
