"""Read Blender's Mikk tangent frame for each low-mesh corner."""

from pathlib import Path
import sys

import bpy
import numpy as np


def frames(path, destination):
    source = np.load(path)
    points, tri, uv = source['points'], source['tri'], source['uv']
    mesh = bpy.data.meshes.new('bake_target')
    mesh.from_pydata(points.tolist(), [], tri.tolist(), shade_flat=False)
    layer = mesh.uv_layers.new(name='Surface')
    layer.data.foreach_set('uv', uv.astype('f4').ravel())
    normals = mesh.attributes.new('custom_normal', 'FLOAT_VECTOR', 'POINT')
    normals.data.foreach_set('vector', source['normals'].astype('f4').ravel())
    mesh.update()
    mesh.calc_tangents(uvmap='Surface')

    def read(group, name, width):
        out = np.empty(len(group) * width, 'f4')
        group.foreach_get(name, out)
        return out.reshape(-1, 3, width)

    np.savez(destination, normals=read(mesh.corner_normals, 'vector', 3),
             tangents=read(mesh.loops, 'tangent', 3), sign=read(mesh.loops, 'bitangent_sign', 1))


if __name__ == '__main__':
    frames(*map(Path, sys.argv[-2:]))
