"""The game uses metres, with +X left, +Y up and +Z ahead."""
import bpy
from mathutils import Vector


def B(point):
    x, y, z = point
    return Vector((x, -z, y))


from frame import NAME

# Each row locates the spine, tail roots and three joints on each side.
LAYOUT = {
    'direwolf': (
        [(1.02,-.61),(1.1,.02),(1.28,.67),(1.27,1.16),(1.14,1.31)],
        [(1.1,-.84),(.99,-1.08),(.96,-1.38),(.94,-1.69)],
        [(.218,1.04,.64),(.212,.54,.456),(.176,.134,.664)],
        [(.236,1.04,-.62),(.258,.565,-.435),(.306,.131,-.79)]),
    'direbear': (
        [(1.48,-.97),(1.62,-.05),(1.87,.95),(1.81,1.46),(1.605,1.66)],
        [(1.56,-1.54),(1.54,-1.697)],
        [(.56,1.54,.94),(.656,.796,.538),(.617,.219,.958)],
        [(.473,1.44,-.98),(.478,.8,-.704),(.436,.213,-1.189)]),
    'dimetrodon': (
        [(.314,-.458),(.342,.012),(.385,.45),(.47,.733),(.45,.715)],
        [(.29,-.68),(.255,-.99),(.211,-1.36),(.181,-1.742)],
        [(.213,.32,.325),(.367,.205,.19),(.308,.07,.468)],
        [(.231,.32,-.48),(.444,.198,-.354),(.408,.075,-.535)]),
}


def joints():
    spine, tail, fore, hind = LAYOUT[NAME]
    parent = None
    for name, (y, z) in zip(['pelvis', 'chest', 'neck', 'head', 'jaw'], spine):
        yield name, parent, (0, y, z)
        parent = name
    for i, (y, z) in enumerate(tail):
        yield f'tail_{i+1}', 'pelvis' if not i else f'tail_{i}', (0, y, z)
    for pair, centres in [('fore', fore), ('hind', hind)]:
        for side, sign in [('l', 1), ('r', -1)]:
            parent = 'chest' if pair == 'fore' else 'pelvis'
            for part, (x, y, z) in zip(['upper', 'lower', 'paw'], centres):
                name = f'{pair}_{part}_{side}'
                yield name, parent, (sign*x, y, z)
                parent = name


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
PAWS = [name for name in AT if '_paw_' in name]


def build():
    data = bpy.data.armatures.new(NAME)
    arm = bpy.data.objects.new(NAME, data)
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
