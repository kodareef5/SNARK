"""Fit the four far saddle meshes to the original fitted parts. Run in Blender."""
import json
from pathlib import Path
import sys

import bpy
import numpy as np

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import model
import rig
import saddle


def parts(mesh):
    positions = np.array([(v.co.x, v.co.z, -v.co.y) for v in mesh.vertices])
    weights = np.array([next((g.weight for g in v.groups if g.group == 1), 0) for v in mesh.vertices])
    mesh.calc_loop_triangles()
    faces = np.array([t.vertices[:] for t in mesh.loop_triangles])
    # Underlay, skirt, cinches, fork and grips, then fender, stud, tread and arch.
    swatches = [0, 1, 2, 2, 2, 3, 3] + [1, 3, 3, 3]*2
    edges = [[] for _ in positions]
    for edge in mesh.edges:
        a, b = edge.vertices
        edges[a].append(b)
        edges[b].append(a)
    pieces = []
    visited = set()
    for i in range(len(positions)):
        if i in visited:
            continue
        vertices, stack = [], [i]
        visited.add(i)
        while stack:
            v = stack.pop()
            vertices.append(v)
            for neighbor in edges[v]:
                if neighbor not in visited:
                    visited.add(neighbor)
                    stack.append(neighbor)
        ids = np.array(sorted(vertices))
        mask = np.isin(faces[:, 0], ids)
        swatch = swatches[len(pieces)]
        pieces.append((positions[ids], np.searchsorted(ids, faces[mask]), weights[ids], swatch))
    return pieces, positions.min(0) + .0005, positions.max(0) - .0005


def fit(part, budget, lower, upper):
    points, triangles, weights, swatch = part
    mesh = bpy.data.meshes.new('Saddle piece')
    mesh.from_pydata(points, [], triangles.tolist())
    mesh.update()
    obj = bpy.data.objects.new('Saddle piece', mesh)
    bpy.context.collection.objects.link(obj)
    groups = [obj.vertex_groups.new(name=n) for n in ('pelvis', 'chest')]
    for i, chest in enumerate(weights):
        groups[0].add([i], 1 - chest, 'REPLACE')
        groups[1].add([i], chest, 'REPLACE')
    modifier = obj.modifiers.new('Fit piece', 'DECIMATE')
    modifier.use_collapse_triangulate = True
    modifier.ratio = (budget + .1) / len(triangles)
    fitted = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    xyz = np.round(np.clip([v.co[:] for v in fitted.vertices], lower, upper), 5)
    # Keep the low point of each cinch when a collapse skips the belly.
    if points[:, 1].min() < 1.5:
        lowest = xyz[:, 1].argmin()
        xyz[lowest, 1] = points[:, 1].min()
        xyz[lowest, 2] = points[:, 2].mean()
    faces = np.array([p.vertices[:] for p in fitted.polygons])
    bones = [max(v.groups, key=lambda g: g.weight).group for v in fitted.vertices]
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    # The smallest closed irons can reverse when a collapse crosses their centre.
    a, b, c = (xyz - xyz.mean(0))[faces].transpose(1, 0, 2)
    if np.einsum('ij,ij->', a, np.cross(b, c)) < 0:
        faces = faces[:, [0, 2, 1]]
    return [[*point, bone, swatch] for point, bone in zip(xyz.tolist(), bones)], faces


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig.build()
    model.build()
    saddle.build()
    pieces, lower, upper = parts(bpy.data.objects['saddle'].data)
    budgets = [
        [40, 48, 50, 50, 10, 16, 16] + [10, 0, 12, 0] * 2,
        [20, 32, 32, 32, 6, 10, 10] + [8, 0, 8, 0] * 2,
        [12, 20, 22, 22, 0, 8, 8] + [0, 0, 8, 0] * 2,
        [0, 24, 18, 18, 0, 6, 6] + [0, 0, 4, 0] * 2,
    ]
    levels = []
    for targets in budgets:
        vertices, indices = [], []
        for part, budget in zip(pieces, targets, strict=True):
            if budget:
                points, faces = fit(part, budget, lower, upper)
                indices.extend((faces.ravel() + len(vertices)).tolist())
                vertices.extend(points)
        levels.append({'vertices': vertices, 'indices': indices})
    (HERE / 'ref' / 'saddle-distance.json').write_text(json.dumps(levels, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
