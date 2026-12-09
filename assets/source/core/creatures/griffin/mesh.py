"""The griffin's close mesh in place of the kit's: `skin(body)`, which the import calls with the kit's mesh object.

low0.npz (tex/bake.py) holds the close mesh in the kit's own frame and size: points, triangles, a texture coordinate
for each corner and a normal for each point. It is put where the kit's mesh is, at whatever size the import gave that,
and each of its points takes the skin of the nearest place on the kit's surface. So it follows the same vertex groups,
whatever they are called.
"""
from pathlib import Path

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).resolve().parent
# A point's skin is evened with its neighbours' this many times: a filled gap lies between two feathers' bones.
EVEN = 2
MOST = 4


def blender(points):
    """The kit's frame (+Y up, +Z ahead) as Blender has it (+Z up, -Y ahead)."""
    return points[..., [0, 2, 1]] * np.array([1, -1, 1], 'f4')


def read(group, name, width, kind='f4'):
    out = np.empty(len(group) * width, kind)
    group.foreach_get(name, out)
    return out.reshape(-1, width) if width > 1 else out


def kit_skin(body):
    """The kit mesh's points and triangles, and each point's weight on each vertex group."""
    mesh = body.data
    mesh.calc_loop_triangles()
    points = read(mesh.vertices, 'co', 3)
    tri = read(mesh.loop_triangles, 'vertices', 3, 'i4')
    weights = np.zeros((len(points), len(body.vertex_groups)), 'f4')
    for vertex in mesh.vertices:
        for g in vertex.groups:
            weights[vertex.index, g.group] = g.weight
    return points, tri, weights


def nearest_skin(points, kit_points, kit_tri, kit_weights):
    """Each point's skin: that of the nearest place on the kit's surface, from the three corners around it."""
    tree = BVHTree.FromPolygons(kit_points.tolist(), kit_tri.tolist())
    out = np.zeros((len(points), kit_weights.shape[1]), 'f4')
    for i, point in enumerate(points.tolist()):
        at, _, face, _ = tree.find_nearest(point)
        a, b, c = kit_points[kit_tri[face]].astype('f8')
        ab, ac, ap = b - a, c - a, np.array(at) - a
        d00, d01, d11, d20, d21 = ab @ ab, ab @ ac, ac @ ac, ap @ ab, ap @ ac
        det = max(d00 * d11 - d01 * d01, 1e-30)
        v = np.clip((d11 * d20 - d01 * d21) / det, 0, 1)
        w = np.clip((d00 * d21 - d01 * d20) / det, 0, 1 - v)
        out[i] = kit_weights[kit_tri[face]].T @ np.array([1 - v - w, v, w], 'f4')
    return out


def evened(weights, tri, times=EVEN):
    """Each point's skin averaged with its neighbours', so a bone's hold fades across a seam between two."""
    n = len(weights)
    pairs = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
    pairs = np.unique(np.concatenate([pairs, pairs[:, ::-1]]), axis=0)
    count = np.bincount(pairs[:, 0], minlength=n)[:, None]
    for _ in range(times):
        around = np.zeros_like(weights)
        np.add.at(around, pairs[:, 0], weights[pairs[:, 1]])
        weights = .5 * weights + .5 * around / np.maximum(count, 1)
    return weights


def heaviest(weights, most=MOST):
    """The `most` heaviest groups of each point and their weights, which sum to 1."""
    order = np.argsort(-weights, axis=1)[:, :most]
    kept = np.take_along_axis(weights, order, axis=1)
    return order, kept / np.maximum(kept.sum(1, keepdims=True), 1e-12)


def skin(body):
    """Gives `body` the close mesh in place of the kit's. Returns it."""
    with np.load(HERE / 'low0.npz') as low:
        points, tri, uv, normals = blender(low['points']), low['tri'], low['uv'], blender(low['normals'])
        kit_low, kit_high = blender(low['kit_bounds'])
    kit_points, kit_tri, kit_weights = kit_skin(body)
    # The import may have scaled the kit: the close mesh takes the size and place the kit's mesh has now.
    low_corner, high_corner = np.minimum(kit_low, kit_high), np.maximum(kit_low, kit_high)
    scale = float(np.ptp(kit_points, axis=0).max() / (high_corner - low_corner).max())
    shift = kit_points.min(0) - low_corner * scale
    if np.abs(kit_points.max(0) - (high_corner * scale + shift)).max() > 2e-3 * scale:
        raise SystemExit('griffin: the mesh handed to skin() is not the kit\'s at one scale: bake low0.npz from it again')
    points = points * scale + shift
    groups, weights = heaviest(evened(nearest_skin(points, kit_points, kit_tri, kit_weights), tri))

    mesh = bpy.data.meshes.new(body.data.name)
    mesh.from_pydata(points.tolist(), [], tri.tolist())
    mesh.update()
    for material in body.data.materials:
        mesh.materials.append(material)
    mesh.uv_layers.new(name='Surface').data.foreach_set('uv', uv.astype('f4').ravel())
    mesh.polygons.foreach_set('use_smooth', np.ones(len(tri), bool))
    mesh.normals_split_custom_set_from_vertices(normals.tolist())
    # A mesh holds its object's vertex groups, so the new one is given the kit's, by name and in their order.
    names = [g.name for g in body.vertex_groups]
    old = body.data
    body.data = mesh
    bpy.data.meshes.remove(old)
    made = [body.vertex_groups.new(name=name) for name in names]
    for column in range(groups.shape[1]):
        for g in np.unique(groups[:, column]):
            rows = np.flatnonzero((groups[:, column] == g) & (weights[:, column] > 1e-5))
            # A group takes one weight a call: points are added in runs of equal weight.
            for weight in np.unique(weights[rows, column]):
                made[g].add(rows[weights[rows, column] == weight].tolist(), float(weight), 'REPLACE')
    print(f'griffin: skin() put {len(tri)} triangles on {len(points)} points at {scale:.3f} of the kit\'s size')
    return body
