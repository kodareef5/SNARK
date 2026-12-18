"""The Argentavis's skeleton: the body's bones from anatomy.py and one bone for each flight feather (feathers.json).

Every bone's roll puts its local z as near the world's up as its direction allows, so a pose written as a turn in the
body's frame (clips.py) means the same on every bone.
"""

import json
from pathlib import Path

import bpy
from mathutils import Vector

from anatomy import bones

HERE = Path(__file__).resolve().parent
RIG = 'argentavis'
FEATHERS = json.loads((HERE / 'feathers.json').read_text())


def all_bones():
    """Every bone, parents first: (name, parent, head, tail)."""
    out = list(bones())
    out += [(f['name'], f['parent'], tuple(f['root']), tuple(f['tip'])) for f in FEATHERS]
    return out


def build():
    data = bpy.data.armatures.new(RIG)
    arm = bpy.data.objects.new(RIG, data)
    bpy.context.collection.objects.link(arm)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, parent, head, tail in all_bones():
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = head, tail
        direction = (Vector(tail) - Vector(head)).normalized()
        up = Vector((0, 0, 1)) if abs(direction.z) < .9 else Vector((0, -1, 0))
        bone.align_roll(up - direction * up.dot(direction))
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    for bone in arm.pose.bones:
        bone.rotation_mode = 'QUATERNION'
    return arm
