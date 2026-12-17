"""Store the body and its distance levels as unskinned glTF primitives."""

import json
from pathlib import Path
import struct

import numpy as np

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[4] / 'var/anglerfish'
HINTS = ('jaw_hint', 'fangs_upper', 'fangs_lower', 'eye_l', 'eye_r', 'stalk', 'lure',
         'pectoral_l', 'pectoral_r', 'pelvic_l', 'pelvic_r', 'dorsal', 'anal', 'caudal')


def yup(points):
    return points[:, (0, 2, 1)] * np.array([1, 1, -1], 'f4')


def surface_attributes(atlas):
    tri = atlas['tri'].ravel()
    uv = atlas['uv'].reshape(-1, 2)
    normal = atlas['normal'].reshape(-1, 3)
    tangent = atlas['tangent'].reshape(-1, 4)
    key = np.column_stack([tri, uv, np.round(normal, 6), np.round(tangent, 6)])
    _, first, indices = np.unique(key, axis=0, return_index=True, return_inverse=True)
    verts = tri[first]
    attrs = dict(POSITION=yup(atlas['pos'][verts]), TEXCOORD_0=uv[first], NORMAL=yup(normal[first]),
                 TANGENT=np.column_stack((yup(tangent[first, :3]), tangent[first, 3])))
    for name in HINTS:
        attrs['_HINT_' + name.upper()] = atlas[name][verts]
    return attrs, indices.reshape(-1, 3)


def write_mesh(path, attrs, triangles):
    views, accessors, binary = [], [], bytearray()

    def add(data, index=False):
        binary.extend(bytes(-len(binary) % 4))
        data = np.ascontiguousarray(data, dtype='<u2' if index else '<f4')
        views.append(dict(buffer=0, byteOffset=len(binary), byteLength=data.nbytes, target=34963 if index else 34962))
        binary.extend(data.tobytes())
        width = 1 if data.ndim == 1 else data.shape[1]
        values = data.reshape(-1, width)
        accessors.append(dict(bufferView=len(views) - 1, componentType=5123 if index else 5126,
                              count=len(data), type=['SCALAR', 'VEC2', 'VEC3', 'VEC4'][width - 1],
                              min=values.min(0).tolist(), max=values.max(0).tolist()))
        return len(views) - 1

    if np.max(triangles) > 65535 or np.min(triangles) < 0:
        raise ValueError('Triangle indices exceed the supported glTF range')
    material = dict(name='anglerfish', pbrMetallicRoughness=dict(metallicFactor=0.0, roughnessFactor=.45))
    name = path.stem
    doc = dict(asset=dict(version='2.0'), scene=0, scenes=[dict(nodes=[0])], nodes=[dict(name=name, mesh=0)],
               materials=[material], buffers=[], bufferViews=views, accessors=accessors)
    prim = dict(attributes={k: add(v) for k, v in attrs.items()}, indices=add(triangles.ravel(), True), material=0)
    doc['meshes'] = [dict(name=name, primitives=[prim])]
    if 'TEXCOORD_0' in attrs:
        doc['images'] = [dict(uri=f'tex/anglerfish_{t}.png') for t in ('base', 'packed', 'normal')]
        doc['textures'] = [dict(source=i) for i in range(3)]
        material.update(pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicRoughnessTexture=dict(index=1)),
                        occlusionTexture=dict(index=1), normalTexture=dict(index=2))
    binary.extend(bytes(-len(binary) % 4))
    doc['buffers'].append(dict(byteLength=len(binary)))
    header = json.dumps(doc, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    temp = path.with_suffix('.writing')
    with temp.open('wb') as f:
        f.write(struct.pack('<4sIIII', b'glTF', 2, 28 + len(header) + len(binary), len(header), 0x4E4F534A))
        f.write(header)
        f.write(struct.pack('<II', len(binary), 0x004E4942))
        f.write(binary)
    temp.replace(path)
