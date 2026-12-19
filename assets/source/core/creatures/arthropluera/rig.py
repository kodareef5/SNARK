"""The game uses metres, with +X left, +Y up and +Z ahead."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


PLATES = ['head', 'nape', 'neck', 'withers', 'shoulder', 'mantle', 'chest',
          'rib1', 'rib2', 'rib3', 'rib4', 'rib5', 'rib6', 'rib7', 'rib8', 'rib9', 'tail']
ROOT = PLATES.index('chest')
SIDES = [('l', 1), ('r', -1)]


def center(i):
    return 2.431-.305*i-.073*max(0,i-15)


def joints():
    yield 'chest', None, (0, .36, center(ROOT))
    for step, stop in [(-1,-1), (1,len(PLATES))]:
        for i in range(ROOT+step, stop, step):
            yield PLATES[i], PLATES[i-step], (0, .36, center(i))
    for side, sign in SIDES:
        yield 'jaw_'+side, 'head', (sign*.083,.206,2.61)
        yield 'antenna_'+side, 'head', (sign*.13,.375,2.66)
        yield 'pedicel_'+side, 'antenna_'+side, (sign*.231,.53,2.804)
        yield 'flagellum_'+side, 'pedicel_'+side, (sign*.327,.68,2.92)
        yield 'tip_'+side, 'flagellum_'+side, (sign*.408,.835,3.02)
        for i, parent in enumerate(PLATES):
            yield f'foot_{i}_{side}', parent, (sign*.478,.031,center(i)-.04)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}


def build():
    data = bpy.data.armatures.new('arthropluera')
    arm = bpy.data.objects.new('arthropluera', data)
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
