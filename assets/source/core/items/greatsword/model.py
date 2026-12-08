"""The greatsword as one Blender object, "greatsword", from low0.npz (shape.py), in its one material "greatsword".

The game's frame is the held one: the grip's middle at the origin, the blade along +Z, the notched spine +Y, metres.
"""
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent


def blender(points):
    return points[..., [0, 2, 1]] * np.array([1, -1, 1], 'f4')


def build():
    with np.load(HERE / 'low0.npz') as low:
        points, tri, uv, normals = low['points'], low['tri'], low['uv'], low['normals']
    mesh = bpy.data.meshes.new('greatsword')
    mesh.from_pydata(blender(points).tolist(), [], tri.tolist())
    mesh.update()
    obj = bpy.data.objects.new('greatsword', mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(bpy.data.materials.get('greatsword') or bpy.data.materials.new('greatsword'))
    mesh.uv_layers.new(name='Surface').data.foreach_set('uv', uv.astype('f4').ravel())
    mesh.polygons.foreach_set('use_smooth', np.ones(len(tri), bool))
    mesh.normals_split_custom_set(blender(normals).reshape(-1, 3).tolist())
    return obj


build()
