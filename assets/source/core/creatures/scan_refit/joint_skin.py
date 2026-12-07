"""Fit a recessed mechanism inside each moving leg joint."""

from itertools import permutations

import numpy as np
from scipy.ndimage import gaussian_filter, label
from scipy.spatial import cKDTree

from casting_ends import Interior
from fit import apply, matrices, unit
from low import simplify, vertex_normals
from reduce_surface import merge_short_edges
from shells import swatch


def contour(field):
    # The same cube diagonal on both sides of a cell boundary keeps the joint watertight.
    corners = np.indices((2, 2, 2)).reshape(3, -1).T
    cells = np.stack([field[x:x+field.shape[0]-1, y:y+field.shape[1]-1, z:z+field.shape[2]-1]
                      for x, y, z in corners], axis=-1)
    active = np.argwhere((cells.min(3) < 0) & (cells.max(3) >= 0))
    grid = np.ravel_multi_index((active[:, None] + corners).transpose(2, 0, 1), field.shape)
    scalar = field.ravel()
    edges, triangles = [], []
    for first, second, _ in permutations((1, 2, 4)):
        tetra = grid[:, [0, first, first+second, 7]]
        count = (scalar[tetra] < 0).sum(1)
        for inside_count in (1, 2, 3):
            chosen = tetra[count == inside_count]
            ordered = np.take_along_axis(chosen, np.argsort(scalar[chosen] >= 0, axis=1), axis=1)
            inside, outside = ordered[:, :inside_count], ordered[:, inside_count:]
            crossings = np.stack(np.broadcast_arrays(inside[:, :, None], outside[:, None, :]), axis=3).reshape(len(chosen), inside_count*(4-inside_count), 2)
            for indices in ([[0, 1, 3], [0, 3, 2]] if inside_count == 2 else [[0, 1, 2]]):
                edges.append(crossings[:, indices])
                triangles.append(inside[:, 0])
    edges, faces = np.unique(np.sort(np.concatenate(edges).reshape(-1, 2), axis=1), axis=0, return_inverse=True)
    faces = faces.reshape(-1, 3)
    a, b = edges.T
    xyz = lambda indices: np.column_stack(np.unravel_index(indices, field.shape))
    t = scalar[a] / (scalar[a] - scalar[b])
    points = xyz(a) * (1 - t[:, None]) + xyz(b) * t[:, None]
    p = points[faces]
    inward = np.einsum('ij,ij->i', np.cross(p[:, 1]-p[:, 0], p[:, 2]-p[:, 0]), xyz(np.concatenate(triangles))-p[:, 0]) > 0
    faces[inward] = faces[inward, ::-1]
    return points, faces


def overlaps(spec, surface, normals, tree):
    # Each little backing follows its own side of the scan, including the opening behind the thigh.
    for lap in spec:
        for sign in (1, -1):
            side = np.array([sign, 1, 1])
            centre = np.array(lap['centre']) * side
            outward = unit(np.array(lap['normal']) * side)
            across = unit(np.cross([0, 1, 0], outward))
            along = np.cross(outward, across)
            ring = np.array([[-1,-1], [1,-1], [1,1], [-1,1], [0,0]]) * lap['radii']
            basis = np.stack((across, along))
            plane = centre + ring @ basis
            distance, ids = tree.query(plane, k=240)
            projected = (surface[ids] - plane[:, None]) @ basis.T
            facing = (1 - normals[ids] @ outward).clip(0, 2)
            cost = (projected**2).sum(2) + .02 * distance**2 + .0008 * facing**2
            samples = ids[np.arange(len(ids)), cost.argmin(1)]
            skin = surface[samples]
            points = np.vstack((skin - .004*normals[samples], skin[-1] - .035*normals[samples[-1]]))
            faces = []
            for i in range(4):
                other = (i + 1) % 4
                faces.extend([[4, i, other], [5, other, i]])
            yield points, np.array(faces), samples[-1]


def append_joint_skin(low, high, assembly, plan, bind):
    spec = plan['jointLiners']
    names = list(low['bones'])
    heads = np.asarray(bind['heads'])
    world = np.empty_like(high['points'])
    directions = np.empty_like(high['normals'])
    for i in range(0, len(world), 32768):
        sl = slice(i, i + 32768)
        blend = matrices(assembly, high['joints'][sl], high['weights'][sl])
        world[sl] = apply(blend, high['points'][sl])
        directions[sl] = unit(np.linalg.solve(blend[:, :, :3].swapaxes(1, 2), high['normals'][sl, :, None])[..., 0])
    interior = Interior(world, high['tri'], step=.025)
    tree = cKDTree(world)
    pigment, radius = swatch(low['uv'][:int(low['exterior_count'])])
    parts = {k: [low[k]] for k in ('points', 'normals', 'joints', 'weights', 'tri', 'uv')}
    start = len(low['points'])

    def append(points, faces, bones, share):
        nonlocal start
        joints = np.tile(bones, (len(points), 1))
        weights = np.tile(share, (len(points), 1))
        m = matrices(assembly, joints[:1], weights[:1])[0]
        rest = np.linalg.solve(m[:, :3], (points - m[:, 3]).T).T
        normals = unit(vertex_normals(points, faces) @ m[:, :3])
        uv = np.broadcast_to(pigment + [radius*.1, 0], (len(faces), 3, 2))
        for key, value in dict(points=rest, normals=normals, joints=joints, weights=weights,
                               tri=faces + start, uv=uv).items():
            parts[key].append(value)
        start += len(points)

    for section in spec['sections']:
        span = np.asarray(section['radii'])
        step = .035
        for name in section['bones']:
            joint = names.index(name)
            centre = assembly[joint, :, :3] @ heads[joint] + assembly[joint, :, 3]
            centre = centre + assembly[joint, :, :3] @ section.get('offset', [0., 0., 0.])
            origin = centre - span - 3*step
            shape = np.ceil(2*span/step).astype(int) + 7
            grid = origin + step * np.moveaxis(np.indices(shape), 0, -1)
            bound = (np.linalg.norm((grid-centre)/span, axis=3) - 1) * span.min()
            if 'above' in section:
                bound = np.maximum(bound, grid[..., 1] - centre[1] - section['above'])
            field = np.maximum(bound, interior.distance(grid) + spec['inset'])
            field = gaussian_filter(field, 1.15)
            components, _ = label(field < 0)
            main = 1 + np.argmax(np.bincount(components.ravel())[1:])
            field[(components != 0) & (components != main)] = step
            points, faces = contour(field)
            points, faces = simplify(origin + step*points, faces, 3*section['triangles'])
            points, faces = merge_short_edges(points, faces, .001)
            points, faces = simplify(points, faces, section['triangles'])
            points, faces = merge_short_edges(points, faces, .001)
            # QEM can place a corner outside a concave shell. Return it to the mechanism's inset.
            for _ in range(4):
                gap = interior.distance(points) + .025
                near = gap > 0
                if not near.any():
                    break
                q = points[near]
                gradient = np.column_stack([interior.distance(q + axis) - interior.distance(q - axis)
                                            for axis in np.eye(3) * interior.step])
                points[near] -= unit(gradient) * gap[near, None]
            distance, sample = tree.query(points, k=16)
            influence = 1 / np.maximum(.006, distance)**2
            influence /= influence.sum(1, keepdims=True)
            votes = np.bincount(high['joints'][sample].ravel(),
                                weights=(influence[:, :, None] * high['weights'][sample]).ravel(),
                                minlength=len(names))
            bones = np.argsort(-votes, kind='stable')[:4]
            share = votes[bones] / votes[bones].sum()
            # A common blend moves the whole coupling between its castings without folding its surface.
            append(points, faces, bones, share)
    for points, faces, sample in overlaps(spec.get('overlaps', []), world, directions, tree):
        append(points, faces, high['joints'][sample], high['weights'][sample])
    return {**low, **{k: np.concatenate(v).astype(low[k].dtype) for k, v in parts.items()},
            'joint_skin_start': len(low['tri'])}
