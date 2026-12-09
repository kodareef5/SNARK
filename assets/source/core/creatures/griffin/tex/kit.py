"""Read the kit: the rigged model welded to one vertex a point, and the scan it was made from."""
import json
import struct
from pathlib import Path

import numpy as np

TYPES = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class Glb:
    def __init__(self, path):
        raw = Path(path).read_bytes()
        size = struct.unpack_from('<I', raw, 12)[0]
        self.doc = json.loads(raw[20:20 + size])
        self.blob = memoryview(raw)[20 + size + 8:]

    def accessor(self, index):
        a = self.doc['accessors'][index]
        view = self.doc['bufferViews'][a['bufferView']]
        dtype = np.dtype(TYPES[a['componentType']])
        width = WIDTH[a['type']]
        start = view.get('byteOffset', 0) + a.get('byteOffset', 0)
        stride = view.get('byteStride', width * dtype.itemsize)
        return np.array(np.ndarray((a['count'], width), dtype, self.blob, start, (stride, dtype.itemsize)))

    def image(self, texture):
        source = self.doc['images'][self.doc['textures'][texture['index']]['source']]
        view = self.doc['bufferViews'][source['bufferView']]
        start = view.get('byteOffset', 0)
        return bytes(self.blob[start:start + view['byteLength']])

    def images(self):
        material = self.doc['materials'][self.doc['meshes'][0]['primitives'][0]['material']]
        pbr = material['pbrMetallicRoughness']
        return {'base': self.image(pbr['baseColorTexture']), 'packed': self.image(pbr['metallicRoughnessTexture']),
                'normal': self.image(material['normalTexture'])}


def read_kit(path):
    """The rigged model with the copies its texture seams made welded: one vertex a point."""
    glb = Glb(path)
    prim, = glb.doc['meshes'][0]['primitives']
    attrs = prim['attributes']
    points = glb.accessor(attrs['POSITION'])
    tri = glb.accessor(prim['indices']).reshape(-1, 3).astype('i4')
    key = np.ascontiguousarray(points).view('V12').ravel()
    _, first, inverse = np.unique(key, return_index=True, return_inverse=True)
    tri = inverse[tri].astype('i4')
    if (tri[:, 0] == tri[:, 1]).any() or (tri[:, 1] == tri[:, 2]).any() or (tri[:, 0] == tri[:, 2]).any():
        raise ValueError('A kit triangle has two corners at one point')
    joints = glb.accessor(attrs['JOINTS_0'])
    weights = glb.accessor(attrs['WEIGHTS_0']).astype('f4')
    # A point's copies carry one skin: the kit doubles vertices for the texture alone.
    if np.abs(weights - weights[first][inverse]).max() > 1e-6 or (joints != joints[first][inverse]).any():
        raise ValueError('Copies of one kit point are skinned differently')
    names = [glb.doc['nodes'][j]['name'] for j in glb.doc['skins'][0]['joints']]
    return dict(points=points[first], tri=tri, joints=joints[first].astype('u1'), weights=weights[first], bones=names,
                rest=rest_joints(glb), source_vertices=len(points))


def rest_joints(glb):
    """Where each of the skin's joints is at rest, in the model's frame."""
    nodes = glb.doc['nodes']
    parent = {child: i for i, node in enumerate(nodes) for child in node.get('children', [])}
    world = {}

    def matrix(i):
        if i not in world:
            node = nodes[i]
            if 'matrix' in node:
                local = np.array(node['matrix'], 'f8').reshape(4, 4).T
            else:
                x, y, z, w = node.get('rotation', [0, 0, 0, 1])
                turn = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                                 [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                                 [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
                local = np.eye(4)
                local[:3, :3] = turn * np.array(node.get('scale', [1, 1, 1]), 'f8')
                local[:3, 3] = node.get('translation', [0, 0, 0])
            world[i] = (matrix(parent[i]) if i in parent else np.eye(4)) @ local
        return world[i]

    return np.array([matrix(j)[:3, 3] for j in glb.doc['skins'][0]['joints']], 'f4')


def read_scan(path):
    """The scan's surface, a vertex for each corner layout it came with, and its three pictures."""
    glb = Glb(path)
    prim, = glb.doc['meshes'][0]['primitives']
    attrs = prim['attributes']
    return dict(points=glb.accessor(attrs['POSITION']), normals=glb.accessor(attrs['NORMAL']),
                uv=glb.accessor(attrs['TEXCOORD_0']), tri=glb.accessor(prim['indices']).reshape(-1, 3).astype('i4'),
                images=glb.images())


def heaviest(kit):
    """Each point's heaviest bone."""
    return kit['joints'][np.arange(len(kit['joints'])), kit['weights'].argmax(1)]


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-20)


def face_normals(points, tri):
    t = points[tri]
    return np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])


def vertex_normals(points, tri):
    """Smooth normals weighted by each corner's angle, as Blender weights them."""
    face = unit(face_normals(points, tri).astype('f8'))
    out = np.zeros(points.shape, 'f8')
    for k in range(3):
        a = unit(points[tri[:, (k + 1) % 3]] - points[tri[:, k]].astype('f8'))
        b = unit(points[tri[:, (k + 2) % 3]] - points[tri[:, k]].astype('f8'))
        angle = np.arccos(np.clip((a * b).sum(1), -1, 1))
        np.add.at(out, tri[:, k], face * angle[:, None])
    return unit(out).astype('f4')
