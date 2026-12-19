"""Use the centre of the saddle as the fore-and-aft fulcrum for each swimming stroke."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


def joints():
    yield 'chest', None, (0., 1.36, 1.25)
    yield 'neck', 'chest', (0., 1.368, 2.52)
    yield 'skull', 'neck', (0., 1.42, 3.241)
    yield 'jaw', 'skull', (0., 1.414, 3.56)
    for i in range(13):
        yield f'spine_{i+1}', f'spine_{i}' if i else 'chest', (0., 1.355, -.02-.803*i)
    yield 'flukes', 'spine_13', (0., 1.32, -10.385)
    for s, side in [(1, 'l'), (-1, 'r')]:
        yield 'fluke_'+side, 'flukes', (s*.318, 1.315, -10.821)
        yield 'pectoral_'+side, 'chest', (s*.856, .963, 2.26)
        yield 'fin_'+side, 'pectoral_'+side, (s*1.41, .615, 1.937)
        yield 'tip_'+side, 'fin_'+side, (s*1.826, .296, 1.556)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
TAIL = [name for name in AT if name.startswith('spine_')]


def build():
    data = bpy.data.armatures.new('basilosaurus')
    arm = bpy.data.objects.new('basilosaurus', data)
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
