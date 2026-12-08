"""The game's tangent frame at each corner of low0.npz, as Blender's Mikk gives it: blender -b --python frames.py -- OUT.npz.

The exporter computes the same frames from the same object, so the normal map is baked in them.
"""
from pathlib import Path
import runpy
import sys

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent


def game(vectors):
    return vectors[..., [0, 2, 1]] * np.array([1, 1, -1], 'f4')


def read(group, name, width):
    out = np.empty(len(group) * width, 'f4')
    group.foreach_get(name, out)
    return out.reshape(-1, 3, width)


runpy.run_path(str(HERE / 'model.py'))
mesh = bpy.data.objects['greatsword'].data
mesh.calc_tangents(uvmap='Surface')
np.savez(sys.argv[sys.argv.index('--') + 1], normals=game(read(mesh.corner_normals, 'vector', 3)),
         tangents=game(read(mesh.loops, 'tangent', 3)), sign=read(mesh.loops, 'bitangent_sign', 1)[..., 0])
