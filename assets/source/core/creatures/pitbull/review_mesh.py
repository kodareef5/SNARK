"""Check the native mesh before fitting its rig and record the measured geometry."""

from collections import Counter
import json
from pathlib import Path

import bpy
import bmesh
import numpy as np

OUT = Path(__file__).resolve().parents[5] / 'var/pitbull'
body = bpy.data.objects['body']
mesh = body.data
mesh.calc_loop_triangles()
tri = np.array([f.vertices[:] for f in mesh.loop_triangles])
pos = np.array([v.co[:] for v in mesh.vertices])
bm = bmesh.new()
bm.from_mesh(mesh)
edges = sum(not e.is_manifold for e in bm.edges)
flips = sum(not e.is_contiguous for e in bm.edges if e.is_manifold)
bm.free()
p = pos[tri]
area2 = np.linalg.norm(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0]),axis=1)
long_side2 = np.max(np.sum((p-np.roll(p,1,axis=1))**2,axis=2),axis=1)
aspect = long_side2 / np.maximum(area2,1e-14)
roles = Counter(mesh.materials[mesh.polygons[f.polygon_index].material_index].name for f in mesh.loop_triangles)
hints = {g.name: sum(any(w.group==g.index and w.weight>0 for w in v.groups)
                      for v in mesh.vertices) for g in body.vertex_groups}
required = {'jaw_hint','tongue_hint','eye_l','eye_r','ear_l','ear_r','collar','pack'}
stats = dict(triangles=len(tri), vertices=len(pos), nonmanifold_edges=edges, inconsistent_edges=flips,
             triangles_over_8=int(np.count_nonzero(aspect>8)), worst_aspect=float(aspect.max()),
             native_face_sizes=dict(Counter(len(f.vertices) for f in mesh.polygons)),
             triangles_by_surface=roles, weighted_vertices=hints)
print(stats)
if edges or flips or np.any(aspect>8) or not all(hints.get(name) for name in required):
    raise ValueError('The fitted skin failed its geometry check')
(OUT / 'geometry.json').write_text(json.dumps(stats,indent=2)+'\n')
