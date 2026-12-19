"""Each arm has three joints and a separate rest curve."""
import bpy
from mathutils import Vector

from frame import ARMS


def B(at):
    x, y, z = at
    return Vector((x, -z, y))


def joints():
    yield 'shell', None, (-.007, .613, -.117)
    yield 'head', 'shell', (-.007, .504, .492)
    for arm, path in ARMS.items():
        parent = 'head'
        for i, point in enumerate(path[:-1]):
            name = f'{arm[:-2]}_{i+1}_{arm[-1]}'
            yield name, parent, point
            parent = name


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}


def build():
    data = bpy.data.armatures.new('ammonite')
    arm = bpy.data.objects.new('ammonite', data)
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
