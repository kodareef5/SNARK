"""The kit's surface with the gaps under its overlapping feathers filled: blender -b --python tex/envelope.py -- KIT.glb OUT.npz

The kit is one skin with hundreds of feathers lying over one another. The gap under each is a pocket that would need a
texture seam of its own, and nobody sees into it. A ball of RADIUS rolled over the outside cannot enter a gap narrower
than itself: what it cannot reach is filled, up to the gap's mouth. Every edge and tip that points outward stays where
it was. The fill would also stretch a web between two feathers that lie side by side. A web is as thin as the
feathers, so the fill is worn back by THIN and grown again: what is thinner than twice THIN does not come back, and
the flight feathers stay apart. The kit's own surface is then joined to it, so nothing of the kit is lost.

Blender is used for its OpenVDB and its collapse reducer, which brings the millions of voxel faces to COARSE.
"""
from pathlib import Path
import sys

import bpy
import numpy as np
import openvdb as vdb

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kit import read_kit  # noqa: E402

RADIUS = .025
THIN = .015
VOXEL = .005
COARSE = 1000000


def level_set(points, triangles, quads, band):
    return vdb.FloatGrid.createLevelSetFromPolygons(points, triangles=triangles, quads=quads,
                                                    transform=vdb.createLinearTransform(VOXEL), halfWidth=band)


def as_triangles(triangles, quads):
    return np.concatenate([triangles.astype('i4'), quads[:, [0, 1, 2]].astype('i4'), quads[:, [0, 2, 3]].astype('i4')])


def offset(shell, by, band):
    """The surface `by` outside a shell of points, triangles and quads (inside it where negative)."""
    points, triangles, quads = shell
    grid = level_set(points.astype('f8'), triangles.astype('u4') if len(triangles) else None,
                     quads if quads is not None and len(quads) else None, band)
    return grid.convertToPolygons(isovalue=by)


def filled(points, tri):
    """The kit's surface joined with what a ball of RADIUS cannot reach, less its thin webs: points and triangles."""
    band = (RADIUS + THIN) / VOXEL + 3
    grown = offset((points, tri, None), RADIUS, band)
    worn = offset(grown, -(RADIUS + THIN), band)
    del grown
    fill = offset(worn, THIN, band)
    del worn
    plugs = as_triangles(fill[1], fill[2])
    print(f'envelope: the fill has {len(plugs)} voxel triangles', flush=True)
    # The two shells cross each other. A level set of both is signed from outside, so its surface is their union.
    both = level_set(np.concatenate([points.astype('f8'), fill[0].astype('f8')]),
                     np.concatenate([tri.astype('u4'), (plugs + len(points)).astype('u4')]), None, 3)
    p, t, q = both.convertToPolygons(isovalue=0, adaptivity=.02)
    # OpenVDB's faces look inward.
    return p.astype('f4'), as_triangles(t, q)[:, ::-1]


def reduced(points, tri, count):
    mesh = bpy.data.meshes.new('envelope')
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set('co', points.astype('f4').ravel())
    mesh.loops.add(tri.size)
    mesh.loops.foreach_set('vertex_index', tri.astype('i4').ravel())
    mesh.polygons.add(len(tri))
    mesh.polygons.foreach_set('loop_start', np.arange(0, tri.size, 3, dtype='i4'))
    mesh.polygons.foreach_set('loop_total', np.full(len(tri), 3, 'i4'))
    mesh.update()
    obj = bpy.data.objects.new('envelope', mesh)
    bpy.context.collection.objects.link(obj)
    modifier = obj.modifiers.new('reduce', 'DECIMATE')
    modifier.decimate_type = 'COLLAPSE'
    modifier.ratio = count / len(tri)
    modifier.use_collapse_triangulate = True
    made = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    co = np.empty(len(made.vertices) * 3, 'f4')
    made.vertices.foreach_get('co', co)
    made.calc_loop_triangles()
    faces = np.empty(len(made.loop_triangles) * 3, 'i4')
    made.loop_triangles.foreach_get('vertices', faces)
    return co.reshape(-1, 3), faces.reshape(-1, 3)


if __name__ == '__main__':
    source, target, *more = sys.argv[sys.argv.index('--') + 1:]
    if more:
        RADIUS, THIN = float(more[0]), float(more[1])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    kit = read_kit(source)
    points, tri = filled(kit['points'], kit['tri'])
    print(f'envelope: {len(tri)} voxel triangles', flush=True)
    points, tri = reduced(points, tri, COARSE)
    np.savez_compressed(target, points=points, tri=tri)
    print(f'envelope: {len(tri)} triangles on {len(points)} points', flush=True)
