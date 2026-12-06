"""Rebuild the gameplay GLB with the new corner UVs, preserving animation and skin."""

import copy
import json
import struct

import numpy as np


def vertices(src, primitive, uv):
    attr = primitive['attributes']
    ids = src.accessor(primitive['indices']).ravel()
    data = {k: src.accessor(v)[ids] for k, v in attr.items() if k not in ('TEXCOORD_0', 'TANGENT')}
    data['TEXCOORD_0'] = uv.reshape(-1, 2)
    key = np.column_stack(list(data.values()))
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return {k: np.ascontiguousarray(v[first]) for k, v in data.items()}, index.reshape(-1, 3)


def write(path, src, layout):
    old = src.doc
    d = copy.deepcopy(old)
    blob = bytearray()
    d['accessors'], d['bufferViews'] = [], []

    def view(value, target=None):
        blob.extend(bytes(-len(blob) % 4))
        v = {'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(value)}
        if target:
            v['target'] = target
        d['bufferViews'].append(v)
        blob.extend(value)
        return len(d['bufferViews']) - 1

    remap = {}

    def preserve(i):
        if i not in remap:
            a = copy.deepcopy(old['accessors'][i])
            v = old['bufferViews'][a['bufferView']]
            start = v.get('byteOffset', 0)
            a['bufferView'] = view(src.binary[start : start + v['byteLength']])
            remap[i] = len(d['accessors'])
            d['accessors'].append(a)
        return remap[i]

    for sk in d['skins']:
        sk['inverseBindMatrices'] = preserve(sk['inverseBindMatrices'])
    for clip in d['animations']:
        for s in clip['samplers']:
            s['input'], s['output'] = preserve(s['input']), preserve(s['output'])

    def accessor(a, original, target):
        desc = {k: v for k, v in original.items() if k in ('type', 'componentType', 'normalized')}
        desc['bufferView'] = view(a.tobytes(), target)
        desc['count'] = len(a)
        if original.get('type') in ('SCALAR', 'VEC3'):
            desc.update(min=a.min(axis=0).tolist(), max=a.max(axis=0).tolist())
        d['accessors'].append(desc)
        return len(d['accessors']) - 1

    count = 0
    for i, prim in enumerate(d['meshes'][0]['primitives']):
        oldprim = old['meshes'][0]['primitives'][i]
        data, index = vertices(src, oldprim, layout[i])
        prim['attributes'] = {}
        for k, array in data.items():
            original = (
                old['accessors'][oldprim['attributes'][k]]
                if k in oldprim['attributes']
                else {'type': 'VEC2', 'componentType': 5126}
            )
            prim['attributes'][k] = accessor(array, original, 34962)
        prim['indices'] = accessor(
            index.reshape(-1, 1).astype('<u4'), {'componentType': 5125, 'type': 'SCALAR'}, 34963
        )
        count += len(data['POSITION'])
    # Each primitive keeps its numeric role for sealing the mouth. All sample one atlas.
    d['images'] = [{'uri': f'tex/razorback_{role}.png'} for role in ('base', 'packed', 'normal')]
    d['textures'] = [{'source': i} for i in range(3)]
    for mat in d['materials']:
        mat.update(
            pbrMetallicRoughness={'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 1}},
            normalTexture={'index': 2},
        )
    d['buffers'] = [{'byteLength': len(blob)}]
    hdr = json.dumps(d, separators=(',', ':')).encode()
    hdr += b' ' * (-len(hdr) % 4)
    blob.extend(bytes(-len(blob) % 4))
    dest = path.with_suffix('.tmp.glb')
    with dest.open('wb') as f:
        f.write(struct.pack('<4sIIII', b'glTF', 2, 28 + len(hdr) + len(blob), len(hdr), 0x4E4F534A))
        f.write(hdr)
        f.write(struct.pack('<II', len(blob), 0x004E4942))
        f.write(blob)
    dest.replace(path)
    print(f'Game source: {count:,} vertices on all five input primitives', flush=True)
