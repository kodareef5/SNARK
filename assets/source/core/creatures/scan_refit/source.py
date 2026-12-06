"""Read one uncompressed HY 3D surface and its embedded glTF maps."""
import json
import struct
from pathlib import Path

import numpy as np


def read_glb(path):
    with Path(path).open('rb') as stream:
        magic, version, _ = struct.unpack('<4sII', stream.read(12))
        size, kind = struct.unpack('<II', stream.read(8))
        if (magic, version, kind) != (b'glTF', 2, 0x4e4f534a):
            raise ValueError('Expected a glTF 2 binary file')
        doc = json.loads(stream.read(size))
        size, kind = struct.unpack('<II', stream.read(8))
        if kind != 0x004e4942:
            raise ValueError('Expected an embedded binary buffer')
        blob = stream.read(size)

    def view(index):
        desc = doc['bufferViews'][index]
        start = desc.get('byteOffset', 0)
        if 'byteStride' in desc:
            raise ValueError('Interleaved scan buffers are unsupported')
        return memoryview(blob)[start:start + desc['byteLength']]

    def array(index):
        desc = doc['accessors'][index]
        width = {'VEC2': 2, 'VEC3': 3, 'SCALAR': 1}[desc['type']]
        dtype = {5123: '<u2', 5125: '<u4', 5126: '<f4'}[desc['componentType']]
        return np.frombuffer(view(desc['bufferView']), dtype, desc['count'] * width,
                             desc.get('byteOffset', 0)).reshape(-1, width)

    mesh, = doc['meshes']
    prim, = mesh['primitives']
    attrs = prim['attributes']
    material = doc['materials'][prim['material']]
    pbr = material['pbrMetallicRoughness']
    images = {}
    for role, texture in [('base', pbr['baseColorTexture']), ('packed', pbr['metallicRoughnessTexture']),
                          ('normal', material['normalTexture'])]:
        source = doc['textures'][texture['index']]['source']
        images[role] = bytes(view(doc['images'][source]['bufferView']))
    return dict(points=array(attrs['POSITION']), normals=array(attrs['NORMAL']), uv=array(attrs['TEXCOORD_0']),
                tri=array(prim['indices']).reshape(-1, 3).astype('i4'), images=images)
