"""Write the editable plate surface with its original embedded glTF maps."""

import json
from pathlib import Path
import struct
from tempfile import NamedTemporaryFile

import numpy as np


def write_glb(path, mesh, images):
    """Preserve game-space positions, normal direction, winding and glTF UVs."""
    path = Path(path)
    chunks, views, accessors = [], [], []
    offset = 0

    def view(payload, target=None):
        nonlocal offset
        data = memoryview(payload).cast('B')
        spec = dict(buffer=0, byteOffset=offset, byteLength=len(data))
        if target is not None:
            spec['target'] = target
        views.append(spec)
        padding = bytes(-len(data) % 4)
        chunks.extend((data, padding))
        offset += len(data) + len(padding)
        return len(views) - 1

    def attribute(name, size, bounds=False):
        data = np.ascontiguousarray(mesh[name], dtype='<f4')
        if data.shape != (vertex_count, size):
            raise ValueError(f'Expected {vertex_count} VEC{size} entries for {name}')
        spec = dict(bufferView=view(data, 34962), componentType=5126,
                    count=vertex_count, type=f'VEC{size}')
        if bounds:
            spec.update(min=data.min(0).tolist(), max=data.max(0).tolist())
        accessors.append(spec)
        return len(accessors) - 1

    vertex_count = len(mesh['points'])
    attrs = {'POSITION': attribute('points', 3, bounds=True),
             'NORMAL': attribute('normals', 3), 'TEXCOORD_0': attribute('uv', 2)}
    faces = np.asarray(mesh['tri'])
    if (faces.ndim != 2 or faces.shape[1] != 3 or faces.dtype.kind not in 'iu' or
            not len(faces) or faces.min() < 0 or faces.max() >= vertex_count):
        raise ValueError('Triangle indices must name three existing vertices')
    indices = np.ascontiguousarray(faces, dtype='<u4')
    primitive = dict(attributes=attrs, indices=len(accessors), material=0)
    accessors.append(dict(bufferView=view(indices, 34963), componentType=5125,
                          count=indices.size, type='SCALAR'))

    maps = []
    for role in ('base', 'packed', 'normal'):
        data = images[role]
        if data.startswith(b'\xff\xd8\xff'):
            mime = 'image/jpeg'
        elif data.startswith(b'\x89PNG\r\n\x1a\n'):
            mime = 'image/png'
        else:
            raise ValueError(f'Unrecognized glTF image format for {role}')
        maps.append(dict(name=role, mimeType=mime, bufferView=view(data)))

    doc = dict(asset=dict(version='2.0'), scene=0, scenes=[dict(nodes=[0])],
               nodes=[dict(mesh=0)], meshes=[dict(name='Tek Stegosaurus', primitives=[primitive])],
               materials=[dict(pbrMetallicRoughness=dict(baseColorTexture=dict(index=0),
                                                         metallicRoughnessTexture=dict(index=1)),
                               normalTexture=dict(index=2))],
               textures=[dict(source=i) for i in range(len(maps))], images=maps,
               buffers=[dict(byteLength=offset)], bufferViews=views, accessors=accessors)
    header = json.dumps(doc, separators=(',', ':'), allow_nan=False).encode('utf-8')
    header += b' ' * (-len(header) % 4)
    output = NamedTemporaryFile(dir=path.parent, delete=False)
    temporary = Path(output.name)
    try:
        with output:
            output.write(struct.pack('<4sII', b'glTF', 2, 28 + len(header) + offset))
            output.write(struct.pack('<I4s', len(header), b'JSON'))
            output.write(header)
            output.write(struct.pack('<I4s', offset, b'BIN\0'))
            output.writelines(chunks)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
