"""Read the gameplay GLB and place its joints in metres at their authored pivots."""
from functools import lru_cache
from pathlib import Path
import json
import struct

import bpy
import numpy as np
from mathutils import Vector

METRES = 4.04
AXIAL = {'Shell': 'shell', 'Neck.Base': 'neck_1', 'Neck.Mid': 'neck_2',
         'Skull': 'skull', 'Jaw': 'jaw', 'Tail.Base': 'tail_1',
         'Tail.Mid': 'tail_2', 'Tail.Tip': 'tail_3', 'Socket.Liners': 'socket_liners'}


def B(point):
    return Vector((point[0], -point[2], point[1]))


def bone_name(source):
    if source in AXIAL:
        return AXIAL[source]
    limb, side, joint = source.lower().split('.')
    return f'{limb}_{joint}_{side}'


class Source:
    def __init__(self, path=None):
        data = Path(path or Path(__file__).with_name('source.glb')).read_bytes()
        end = 20 + struct.unpack_from('<I', data, 12)[0]
        self.doc = json.loads(data[20:end])
        self.buffer = memoryview(data)[end + 8:]
        self.nodes = self.doc['nodes']
        self.parents = {child: i for i, node in enumerate(self.nodes)
                        for child in node.get('children', [])}

    def values(self, index):
        acc = self.doc['accessors'][index]
        view = self.doc['bufferViews'][acc['bufferView']]
        dtype = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[acc['componentType']]
        size = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[acc['type']]
        values = np.frombuffer(self.buffer, dtype, acc['count'] * size,
                               view.get('byteOffset', 0) + acc.get('byteOffset', 0)).reshape(-1, size)
        if acc.get('normalized'):
            return values.astype(np.float32) / np.iinfo(dtype).max
        return values


@lru_cache(maxsize=1)
def source():
    return Source()


def build():
    src = source()
    data = bpy.data.armatures.new('carbonemys')
    arm = bpy.data.objects.new('carbonemys', data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    joints = src.doc['skins'][0]['joints']
    heads = {}
    for index in joints:
        node = src.nodes[index]
        parent = src.parents.get(index)
        heads[index] = heads.get(parent, Vector()) + B(node['translation']) * METRES
    for index in joints:
        node = src.nodes[index]
        if node['name'] == 'Root':
            continue
        bone = data.edit_bones.new(bone_name(node['name']))
        bone.head = heads[index]
        children = node.get('children', [])
        direction = heads[children[0]] - bone.head if children else Vector((0, -.075, 0))
        bone.tail = bone.head + direction
        parent = src.nodes[src.parents[index]]['name']
        if parent != 'Root':
            bone.parent = data.edit_bones[bone_name(parent)]
    bpy.ops.object.mode_set(mode='OBJECT')


if __name__ == '__main__':
    build()
