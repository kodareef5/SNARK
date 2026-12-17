"""Reduce the welded sculpt in the measured game frame."""

import sys
from pathlib import Path

import bpy
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
OUT = ROOT / 'var/anglerfish'
sys.path[:0] = [str(HERE), str(HERE.parent / 'pitbull')]
from frame import place
import retopo

retopo.place = place

retopo.RAW = ROOT / 'assets/raw/generated/anglerfish.glb'
bpy.ops.wm.read_factory_settings(use_empty=True)
obj = retopo.sculpt()
retopo.activate(obj)
retopo.apply(obj, 'DECIMATE', ratio=30000 / len(obj.data.polygons))
obj.name = 'anglerfish'
mesh = obj.data
mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
mesh.calc_loop_triangles()
points = np.array([v.co[:] for v in mesh.vertices])
faces = np.array([t.vertices[:] for t in mesh.loop_triangles])
if abs(points[:, 1].max() - 1.5) > .005:
    raise ValueError('Proxy tail missed the measured station')
np.savez(OUT / 'proxy.npz', pos=points, tri=faces)
bpy.ops.export_scene.gltf(filepath=str(OUT / 'proxy.glb'), use_selection=True,
                          export_materials='NONE', export_texcoords=False)
