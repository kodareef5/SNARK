"""Joint centres measured in metres on the framed sculpt."""

import bpy


REST_GAPE = 44.0
BONES = [
    ('root', None, (0.0013, -0.4787, 0.6649), (0.0013, -0.3858, 0.6649)),
    ('spine_1', 'root', (0.0013, -0.7068, 0.7212), (0.0013, -0.3492, 0.7043)),
    ('spine_2', 'spine_1', (0.0013, -0.3492, 0.7043), (0.0013, 0.0224, 0.6452)),
    ('spine_3', 'spine_2', (0.0013, 0.0224, 0.6452), (0.0013, 0.3518, 0.6255)),
    ('spine_4', 'spine_3', (0.0013, 0.3518, 0.6255), (0.0013, 0.5996, 0.6114)),
    ('spine_5', 'spine_4', (0.0013, 0.5996, 0.6114), (0.0013, 0.8502, 0.6255)),
    ('skull', 'spine_1', (0.0013, -0.6589, 0.7128), (0.0013, -1.3403, 0.7635)),
    ('jaw', 'skull', (0.0013, -0.9457, 0.3881), (0.0013, -1.4557, 0.2032)),
    ('throat', 'jaw', (0.0013, -0.7321, 0.2651), (0.0013, -0.9602, 0.2004)),
    ('eye_l', 'skull', (0.1271, -1.0872, 0.8212), (0.1674, -1.1151, 0.8141)),
    ('pectoral_l', 'spine_1', (0.4292, -0.5548, 0.4847), (0.6038, -0.2901, 0.3946)),
    ('pectoral_tip_l', 'pectoral_l', (0.6038, -0.2901, 0.3946), (0.7277, -0.0142, 0.2651)),
    ('pelvic_l', 'spine_2', (0.2209, -0.1803, 0.2595), (0.2969, -0.0311, 0.1243)),
    ('eye_r', 'skull', (-0.1246, -1.0872, 0.8212), (-0.1649, -1.1151, 0.8141)),
    ('pectoral_r', 'spine_1', (-0.4267, -0.5548, 0.4847), (-0.6013, -0.2901, 0.3946)),
    ('pectoral_tip_r', 'pectoral_r', (-0.6013, -0.2901, 0.3946), (-0.7251, -0.0142, 0.2651)),
    ('pelvic_r', 'spine_2', (-0.2183, -0.1803, 0.2595), (-0.2944, -0.0311, 0.1243)),
    ('stalk_1', 'skull', (0.0013, -0.9771, 1.0957), (0.0013, -1.2108, 1.3069)),
    ('stalk_2', 'stalk_1', (0.0013, -1.2108, 1.3069), (0.0013, -1.4248, 1.3519)),
    ('stalk_3', 'stalk_2', (0.0013, -1.4248, 1.3519), (0.0013, -1.6162, 1.2956)),
    ('stalk_4', 'stalk_3', (0.0013, -1.6162, 1.2956), (0.0013, -1.7317, 1.1745)),
    ('stalk_5', 'stalk_4', (0.0013, -1.7317, 1.1745), (0.0013, -1.7654, 1.0225)),
    ('lure', 'stalk_5', (0.0013, -1.7654, 1.0225), (0.0013, -1.7654, 0.8254)),
    ('dorsal', 'spine_4', (0.0013, 0.425, 0.7606), (0.0013, 0.701, 0.9549)),
    ('anal', 'spine_4', (0.0013, 0.4419, 0.5072), (0.0013, 0.6193, 0.3721)),
    ('caudal_upper', 'spine_5', (0.0013, 0.8051, 0.6311), (0.0013, 1.3992, 1.0478)),
    ('caudal_lower', 'spine_5', (0.0013, 0.8023, 0.6114), (0.0013, 1.2669, 0.2764)),
]


def build():
    data = bpy.data.armatures.new('anglerfish')
    arm = bpy.data.objects.new('anglerfish', data)
    bpy.context.collection.objects.link(arm)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, parent, head, tail in BONES:
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = head, tail
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    for bone in arm.pose.bones:
        bone.rotation_mode = 'QUATERNION'
    return arm


if __name__ == '__main__':
    build()
