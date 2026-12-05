"""The Anky's walking chassis and articulated counterweight, in engine metres."""
import bpy
from mathutils import Vector


def blender_point(point):
    x, y, z = point
    return Vector((x, -z, y))


bones = [
    ('hull', None, (0, 1.18, -.34), (0, 1.18, .58)),
    ('neck', 'hull', (0, 1.08, 1.10), (0, 1.03, 1.65)),
    ('head', 'neck', (0, 1.03, 1.65), (0, .97, 2.39)),
    ('jaw', 'head', (0, .93, 1.77), (0, .85, 2.42)),
]
tail = [(0, 1.15, -1.16), (0, 1.01, -1.69), (0, .92, -2.24),
        (0, .88, -2.81), (0, .88, -3.38), (0, .88, -4.14)]
for i, (start, end) in enumerate(zip(tail, tail[1:])):
    bones.append((f'tail_{i+1}', 'hull' if not i else f'tail_{i}', start, end))

legs = {}
for side, sign in [('l', 1), ('r', -1)]:
    for limb, z, knee in [('front', .94, -.22), ('back', -.94, .24)]:
        key = limb + '_' + side
        chain = [(sign*.79, 1.13, z), (sign*.99, .64, z+knee),
                 (sign*.93, .185, z+.03), (sign*.93, .12, z+.29)]
        legs[key] = chain
        parent = 'hull'
        for name, start, end in zip(('upper', 'shin', 'foot'), chain, chain[1:]):
            name = key + '_' + name
            bones.append((name, parent, start, end))
            parent = name


def build():
    rig = bpy.data.armatures.new('tek_anky')
    obj = bpy.data.objects.new('tek_anky', rig)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, parent, start, end in bones:
        bone = rig.edit_bones.new(name)
        bone.head, bone.tail = blender_point(start), blender_point(end)
        if parent:
            bone.parent = rig.edit_bones[parent]
        bone.align_roll(Vector((1, 0, 0)).cross((bone.tail-bone.head).normalized()))
    bpy.ops.object.mode_set(mode='OBJECT')


if __name__ == '__main__':
    build()
