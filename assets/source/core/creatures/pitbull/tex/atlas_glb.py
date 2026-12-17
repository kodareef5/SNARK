"""Store one glTF primitive, with rig hints as custom scalar vertex attributes."""

import json
import struct

import numpy as np


def yup(v):
    return np.ascontiguousarray(v[:, (0, 2, 1)] * np.array([1, 1, -1], 'f4'))


def write(path, atlas):
    tri = atlas['tri'].ravel()
    normals = atlas['normal'].reshape(-1, 3)
    tangents = atlas['tangent'].reshape(-1, 4)
    uv = atlas['uv'].reshape(-1, 2)
    key = np.column_stack([tri, uv, np.round(normals, 6), np.round(tangents, 6)])
    _, first, indices = np.unique(key, axis=0, return_index=True, return_inverse=True)
    original = tri[first]
    views, accessors, blob = [], [], bytearray()

    def add(data, target=34962):
        blob.extend(bytes(-len(blob) % 4))
        data = np.ascontiguousarray(data)
        view = dict(buffer=0, byteOffset=len(blob), byteLength=data.nbytes, target=target)
        views.append(view)
        blob.extend(data.tobytes())
        width = 1 if data.ndim == 1 else data.shape[1]
        accessors.append(dict(bufferView=len(views) - 1, componentType=5126 if data.dtype.kind == 'f' else 5123,
                              count=len(data), type=['SCALAR', 'VEC2', 'VEC3', 'VEC4'][width - 1],
                              min=data.reshape(-1, width).min(axis=0).tolist(),
                              max=data.reshape(-1, width).max(axis=0).tolist()))
        return len(accessors) - 1

    attrs = {'POSITION': add(yup(atlas['pos'][original])), 'NORMAL': add(yup(normals[first])),
             'TEXCOORD_0': add(uv[first]), 'TANGENT': add(np.column_stack([yup(tangents[first, :3]), tangents[first, 3]]))}
    for name in atlas.files:
        if name not in ('pos', 'tri', 'normal', 'tangent', 'role', 'uv', 'edge_flags'):
            attrs['_HINT_' + name.upper()] = add(atlas[name][original])
    if len(first) >= 65536:
        raise ValueError('The close mesh exceeds the 16-bit index range')
    primitive = dict(attributes=attrs, indices=add(indices.ravel().astype('<u2'), 34963), material=0)
    blob.extend(bytes(-len(blob) % 4))
    material = dict(name='pitbull', pbrMetallicRoughness=dict(baseColorTexture=dict(index=0),
                    metallicRoughnessTexture=dict(index=1)), occlusionTexture=dict(index=1), normalTexture=dict(index=2))
    document = dict(asset=dict(version='2.0'), scene=0, scenes=[dict(nodes=[0])], nodes=[dict(name='body', mesh=0)],
                    meshes=[dict(name='body', primitives=[primitive])], materials=[material],
                    images=[dict(uri=f'tex/pitbull_{name}.png') for name in ('base', 'packed', 'normal')],
                    textures=[dict(source=i) for i in range(3)], bufferViews=views, accessors=accessors,
                    buffers=[dict(byteLength=len(blob))])
    hdr = json.dumps(document, separators=(',', ':')).encode()
    hdr += b' ' * (-len(hdr) % 4)
    temp = path.with_suffix('.tmp.glb')
    with temp.open('wb') as dest:
        dest.write(struct.pack('<4sIIII', b'glTF', 2, 28 + len(hdr) + len(blob), len(hdr), 0x4E4F534A))
        dest.write(hdr)
        dest.write(struct.pack('<II', len(blob), 0x004E4942))
        dest.write(blob)
    temp.replace(path)
    return len(first)
