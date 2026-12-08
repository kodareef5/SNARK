"""Blender's collapse decimation of one surface: blender -b --python decimate.py -- IN.npz OUT.npz TRIANGLES.

It keeps a cut surface manifold and its outline close, which pyfqmr did not on the half sword.
"""
import sys

import bpy
import numpy as np

source, target, count = sys.argv[sys.argv.index('--') + 1:][:3]
data = np.load(source)
points, tri = data['points'], data['tri']
bpy.ops.wm.read_factory_settings(use_empty=True)
mesh = bpy.data.meshes.new('surface')
mesh.vertices.add(len(points))
mesh.vertices.foreach_set('co', points.astype('f4').ravel())
mesh.loops.add(tri.size)
mesh.loops.foreach_set('vertex_index', tri.astype('i4').ravel())
mesh.polygons.add(len(tri))
mesh.polygons.foreach_set('loop_start', np.arange(0, tri.size, 3, dtype='i4'))
mesh.polygons.foreach_set('loop_total', np.full(len(tri), 3, 'i4'))
mesh.update()
obj = bpy.data.objects.new('surface', mesh)
bpy.context.collection.objects.link(obj)
modifier = obj.modifiers.new('decimate', 'DECIMATE')
modifier.decimate_type = 'COLLAPSE'
modifier.ratio = int(count) / len(tri)
modifier.use_collapse_triangulate = True
made = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
co = np.empty(len(made.vertices) * 3, 'f4')
made.vertices.foreach_get('co', co)
made.calc_loop_triangles()
faces = np.empty(len(made.loop_triangles) * 3, 'i4')
made.loop_triangles.foreach_get('vertices', faces)
np.savez(target, points=co.reshape(-1, 3), tri=faces.reshape(-1, 3))
print(f'decimate: {len(tri)} to {len(faces) // 3} triangles')
