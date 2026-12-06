"""Read the game mesh's Mikk tangent frame after Blender applies the mouth repairs."""

import sys
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import model
import rig

bpy.ops.wm.read_factory_settings(use_empty=True)
rig.build()
model.build()
mesh = bpy.data.objects['carbonemys_body'].data
mesh.calc_tangents(uvmap='Surface')


def column(group, name, width, dtype='f4'):
    out = np.empty(len(group) * width, dtype=dtype)
    group.foreach_get(name, out)
    return out.reshape(-1, width)


def gltf(vectors):
    return vectors[:, (0, 2, 1)] * np.array([1, 1, -1], dtype='f4')


corner = column(mesh.loops, 'vertex_index', 1, 'i4').ravel()
pos = gltf(column(mesh.vertices, 'co', 3)[corner]) / rig.METRES
uv = column(mesh.uv_layers.active.data, 'uv', 2)
uv[:, 1] = 1 - uv[:, 1]
normal = gltf(column(mesh.corner_normals, 'vector', 3))
tangent = gltf(column(mesh.loops, 'tangent', 3))
sign = column(mesh.loops, 'bitangent_sign', 1)
np.savez(sys.argv[-1], pos=pos, uv=uv, normal=normal, tangent=tangent, sign=sign)
