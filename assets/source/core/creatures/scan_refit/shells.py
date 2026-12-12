"""Separate plated sections at the bearings and close their recessed ends."""
import argparse
import json
from collections import defaultdict
from pathlib import Path
import sys

import cv2
import numpy as np
from scipy.sparse import coo_matrix, diags
from scipy.ndimage import distance_transform_edt

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from scipy.sparse.csgraph import connected_components
from low import adjacency, unit
from low_atlas import atlas


def neighbors(tri):
    edges = np.sort(np.concatenate([tri[:, [k, (k + 1) % 3]] for k in range(3)]), 1)
    order = np.lexsort(edges.T)
    pair = np.flatnonzero((edges[order][1:] == edges[order][:-1]).all(1))
    a, b = order[pair] % len(tri), order[pair + 1] % len(tri)
    graph = coo_matrix((np.ones(len(a) * 2), (np.r_[a, b], np.r_[b, a])), shape=(len(tri),) * 2).tocsr()
    return a, b, diags(1 / np.maximum(1, graph.sum(axis=1).A1)) @ graph


def sections(low, plan):
    tri, bones = low['tri'], list(low['bones'])
    weights = np.zeros((len(low['points']), len(bones)))
    np.add.at(weights, (np.arange(len(weights))[:, None], low['joints']), low['weights'])
    source = weights[tri].mean(1)
    a, b, graph = neighbors(tri)
    q = source.copy()
    for _ in range(12):
        q = .8 * (graph @ q) + .2 * source
    labels = q.argmax(1)
    for _ in range(3):
        votes = graph @ np.eye(len(bones))[labels]
        labels = (.5 * q + 1.2 * votes).argmax(1)
    carrier = np.arange(len(bones))
    for name, group in plan['castings']['shared'].items():
        carrier[bones.index(name)] = bones.index(group)
    labels = carrier[labels]
    support = plan['castings'].get('pad')
    if support:
        x, y, z = low['points'][tri].mean(1).T
        bearing = (abs(x) < support['width']) & (y > support['above'])
        bearing &= (z > support['z'][0]) & (z < support['z'][1])
        labels[bearing] = bones.index(support['on'])
    for _ in range(3):
        same = labels[a] == labels[b]
        row, col = a[same], b[same]
        regions = coo_matrix((np.ones(2 * len(row)), (np.r_[row, col], np.r_[col, row])), shape=graph.shape)
        _, patch = connected_components(regions, directed=False)
        votes = graph @ np.eye(len(bones))[labels]
        for small in np.flatnonzero(np.bincount(patch) < 12):
            found = patch == small
            score = votes[found].sum(0)
            score[labels[found][0]] = 0
            if score.max() > 0:
                labels[found] = score.argmax()
    return labels, carrier


def loops(rim):
    links = defaultdict(set)
    for u, v in rim:
        links[u].add(v)
    while links:
        u = next(iter(links))
        ring = [u]
        while u in links:
            v = min(links[u])
            links[u].remove(v)
            if not links[u]:
                del links[u]
            u = v
            if u == ring[0]:
                break
            ring.append(u)
        if u != ring[0]:
            raise ValueError('A plate has an open joint rim')
        if len(ring) >= 3:
            yield np.asarray(ring)


def swatch(uv):
    side = 512
    used = np.zeros((side, side), 'u1')
    for face in np.rint(uv * (side - 1)).astype('i4'):
        cv2.fillConvexPoly(used, face, 1)
    free = distance_transform_edt(np.pad(used == 0, 1))[1:-1, 1:-1]
    y, x = np.unravel_index(np.argmax(free), free.shape)
    if free[y, x] < 7:
        raise ValueError('Leave space around the recessed joint swatch')
    return (np.array([x, y]) + .5) / side, min(.012, (free[y, x] - 5) / side)


def close_concave_ends(points, triangles, exterior, groups):
    # A cap over a concave plate needs enough depth to enclose its inner face.
    group = groups[triangles[:, 0]]
    for piece in np.unique(group):
        faces = triangles[group == piece]
        xyz = points[faces].astype('f8')
        xyz -= xyz.mean(axis=(0, 1))
        area = np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]) * .5
        volume = (xyz[:, 0] * area).sum() / 3
        if volume > 0:
            continue
        ends = triangles[exterior:][group[exterior:] == piece]
        for center in np.unique(ends[:, 2]):
            rim = points[ends[ends[:, 2] == center]] - points[center]
            normal = np.cross(rim[:, 0], rim[:, 1]).sum(0) * .5
            depth = .055 + 3 * abs(volume) / max(1.e-8, np.linalg.norm(normal))
            # A dish closes behind its deepest rim, toward the animal's interior.
            direction = unit(normal)
            thickness = np.ptp(xyz @ direction)
            points[center] += direction * max(depth, thickness * .65)


def cast(low, plan, painted=None):
    tri, xyz = low['tri'], low['points']
    if painted is None:
        uv = atlas(xyz.astype('f8'), tri, *plan['castings']['charts'], detail=plan['castings'].get('detail'))
        swatch_uv, radius = swatch(uv)
    else:
        uv = low['uv']
        swatch_uv, radius = painted
    labels, carrier = sections(low, plan)
    points, normals, joints = [], [], []
    outside = np.empty_like(tri)
    caps, cap_uv = [], []
    primary = low['joints'][np.arange(len(xyz)), low['weights'].argmax(1)]
    for bone in np.unique(labels):
        which = np.flatnonzero(labels == bone)
        verts, inv = np.unique(tri[which], return_inverse=True)
        faces = inv.reshape(-1, 3)
        body = xyz[verts].copy()
        directed = np.concatenate([faces[:, [k, (k + 1) % 3]] for k in range(3)])
        _, first, count = np.unique(np.sort(directed, 1), axis=0, return_counts=True, return_index=True)
        rim = directed[first[count == 1]]
        # Draw each cut just inside its own casting so the two ends overlap under flexion.
        pull = np.zeros_like(body)
        centre = body[faces].mean(1)
        for k in range(3):
            np.add.at(pull, faces[:, k], centre - body[faces[:, k]])
        edge = np.unique(rim)
        body[edge] += .07 * pull[edge] / np.bincount(faces.ravel())[edge, None]
        base = len(points)
        outside[which] = base + faces
        points.extend(body)
        normals.extend(low['normals'][verts])
        owners = np.full(len(body), bone)
        # The independently named horns and frill have identical native motion to their shaft.
        for name in plan['castings']['keepOnShared']:
            j = list(low['bones']).index(name)
            owners[(carrier[j] == bone) & (primary[verts] == j)] = j
        joints.extend(owners)
        for ring in loops(rim):
            loop = body[ring]
            center = loop.mean(0)
            r = loop - center
            normal = unit(np.cross(np.roll(r, -1, 0), r).sum(0))
            depth = min(.13, .24 * np.median(np.linalg.norm(r, axis=1)))
            tip = len(points)
            points.append(center + normal * depth)
            normals.append(normal)
            joints.append(bone)
            caps.extend(np.column_stack((base + np.roll(ring, -1), base + ring, np.full(len(ring), tip))))
            angle = np.arange(len(ring)) * (2 * np.pi / len(ring))
            wheel = np.stack((np.cos(angle), np.sin(angle)), axis=1)
            cap_uv.extend(swatch_uv + radius * np.stack((np.roll(wheel, -1, axis=0), wheel, np.zeros_like(wheel)), 1))

    skin = np.zeros((len(points), 4), 'u1')
    skin[:, 0] = joints
    weight = np.zeros(skin.shape, 'f4')
    weight[:, 0] = 1
    result = dict(points=np.array(points, 'f4'), normals=np.array(normals, 'f4'), tri=np.vstack((outside, caps)).astype('i4'),
                  uv=np.concatenate((uv, cap_uv)).astype('f4'), bones=low['bones'], weights=weight, joints=skin,
                  exterior_count=len(outside))
    _, groups = connected_components(adjacency(len(points), result['tri']), directed=False)
    close_concave_ends(result['points'], result['tri'], len(outside), groups)
    centres = result['points'][outside].mean(1)
    for insert in plan['castings'].get('inserts', []):
        face = np.argmin(np.linalg.norm(centres - insert['at'], axis=1))
        piece = groups[outside[face, 0]]
        result['joints'][groups == piece, 0] = list(low['bones']).index(insert['on'])
    wedges = np.c_[result['tri'].ravel(), np.rint(result['uv'].reshape(-1, 2) * 65535)]
    print(f'{len(outside)} exterior and {len(caps)} recessed faces; {len(points)} positions; '
          f'{len(np.unique(wedges, axis=0)) / len(points):.3f} UV vertices per position')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--output', type=Path, help='destination of the closed survey surface')
    args = parser.parse_args()
    folder = HERE.parent / args.species
    path = args.output or folder / 'low0.npz'
    with np.load(args.scratch / 'low.npz') as data:
        if 'exterior_count' in data:
            raise ValueError('Run shells on the continuous seated surface from low.py and seat.py')
        result = cast(dict(data), json.loads((folder / 'landmarks.json').read_text()))
    temp = path.with_suffix('.cast.npz')
    np.savez_compressed(temp, **result)
    temp.replace(path)


if __name__ == '__main__':
    main()
