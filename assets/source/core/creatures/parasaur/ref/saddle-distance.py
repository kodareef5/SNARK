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
    faces = np.array([p.vertices[:] for p in mesh.polygons])
    uv = mesh.uv_layers.active.data
    swatches = [int(np.mean([uv[i].uv.x for i in p.loop_indices]) * 4) for p in mesh.polygons]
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
        swatch = int(np.bincount(np.asarray(swatches)[mask]).argmax())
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
    # Pad, seat, two cantles, two cinches, then each side's leather, stirrup, two buckles and grip.
    budgets = [
        [42, 40, 12, 12, 44, 44] + [8, 12, 0, 0, 16] * 2,
        [24, 24, 6, 6, 34, 34] + [0, 8, 0, 0, 14] * 2,
        [16, 16, 0, 0, 22, 22] + [0, 6, 0, 0, 10] * 2,
        [10, 10, 0, 0, 18, 18] + [0, 4, 0, 0, 8] * 2,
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
