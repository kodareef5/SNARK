"""Measure Mikk tangents on the generator's triangle corners with Blender."""

import sys

import bpy
import numpy as np


def measure(source_path, output_path):
    src = np.load(source_path)
    positions, normals, tri = src['pos'], src['normal'], src['tri']
    mesh = bpy.data.meshes.new('sculpt')
    mesh.vertices.add(len(positions))
    mesh.vertices.foreach_set('co', positions.ravel())
    mesh.loops.add(tri.size)
    mesh.loops.foreach_set('vertex_index', tri.ravel())
    mesh.polygons.add(len(tri))
    mesh.polygons.foreach_set('loop_start', np.arange(0, tri.size, 3, dtype='i4'))
    mesh.polygons.foreach_set('use_smooth', np.ones(len(tri), dtype=bool))
    mesh.update(calc_edges=True)
    mesh.normals_split_custom_set_from_vertices(normals)
    layer = mesh.uv_layers.new(name='Sculpt')
    uv = src['uv'][tri.ravel()]
    uv[:, 1] = 1 - uv[:, 1]
    layer.uv.foreach_set('vector', uv.ravel())
    mesh.calc_tangents(uvmap=layer.name)
    frame = np.empty((tri.size, 3), dtype='f4')
    sign = np.empty(tri.size, dtype='f4')
    mesh.loops.foreach_get('tangent', frame.ravel())
    mesh.loops.foreach_get('bitangent_sign', sign)
    np.save(output_path, np.column_stack((frame, sign)).reshape(-1, 3, 4))


if __name__ == '__main__':
    measure(*sys.argv[-2:])
