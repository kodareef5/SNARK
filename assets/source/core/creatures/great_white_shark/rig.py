"""Build one symmetrical root for the original shark's head, caudal and fin chains."""
import bpy
from plan import BONES, blender


def build():
    data = bpy.data.armatures.new('great_white_shark')
    obj = bpy.data.objects.new('great_white_shark', data)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, parent, head, tail in BONES:
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = blender(head), blender(tail)
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    for b in obj.pose.bones:
        b.rotation_mode = 'QUATERNION'
    return obj


if __name__ == '__main__':
    build()
