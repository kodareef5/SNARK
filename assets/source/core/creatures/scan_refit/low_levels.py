"""Compare the outlines of chart-preserving authored levels and the game's reducer."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

import cv2
import numpy as np
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from trimesh.triangles import closest_point, points_to_barycentric

sys.path.insert(0, str(Path(__file__).resolve().parent))
from low import adjacency, simplify, unit
from low_atlas import cross_uv


def wedges(data):
    f, t = data['tri'], data['uv']
    corner, inv = np.unique(np.c_[f.ravel(), t.reshape(-1, 2)], axis=0, return_inverse=True)
    ids = corner[:, 0].astype(int)
    return dict(points=data['points'][ids], tri=inv.reshape(-1, 3).astype('u4'), uv=corner[:, 1:].astype('f4'),
                normals=data['normals'][ids], joints=data['joints'][ids], weights=data['weights'][ids])


def authored(source, target):
    p, f = source['points'], source['tri']
    parts, label = connected_components(adjacency(len(p), f), directed=False)
    groups = []
    for k in range(parts):
        faces = f[label[f[:, 0]] == k]
        ids, inv = np.unique(faces, return_inverse=True)
        groups.append((ids, inv.reshape(-1, 3)))

    def reduce(fraction):
        return [simplify(p[ids], faces, max(1, int(len(faces) * fraction)), lock=True)
                if len(faces) > 4 else (p[ids], faces) for ids, faces in groups]

    least = reduce(0)
    floor = sum(len(faces) for _, faces in least)
    lo, hi = 0, 1
    made = least
    for _ in range(7 if floor < target else 0):
        mid = (lo + hi) / 2
        candidate = reduce(mid)
        if sum(len(faces) for _, faces in candidate) <= target:
            lo, made = mid, candidate
        else:
            hi = mid
    output = {k: [] for k in ['points', 'tri', 'uv', 'normals', 'joints', 'weights']}
    offset = 0
    folds = 0
    for (ids, faces), (new, tri) in zip(groups, made):
        old = p[ids]
        ref = cKDTree(old[faces].mean(axis=1))
        _, near = ref.query(new, k=min(len(faces), 12))
        near = near.reshape(len(new), -1)
        candidates = faces[near.ravel()]
        nearest = closest_point(old[candidates], np.repeat(new, near.shape[1], axis=0)).reshape(len(new), -1, 3)
        choice = np.linalg.norm(nearest - new[:, None], axis=2).argmin(axis=1)
        take = np.arange(len(new))
        orig = ids[faces[near[take, choice]]]
        bary = points_to_barycentric(p[orig], nearest[take, choice])
        bary = np.maximum(0, np.nan_to_num(bary))
        bary /= np.maximum(1e-12, bary.sum(axis=1, keepdims=True))
        uv = np.einsum('vi,vij->vj', bary, source['uv'][orig])
        normals = unit(np.einsum('vi,vij->vj', bary, source['normals'][orig]))
        # A retained boundary point keeps the exact UV and skin from the previous level.
        distance, neighbor = cKDTree(old).query(new)
        same = distance < 1e-7
        uv[same] = source['uv'][ids[neighbor[same]]]
        normals[same] = source['normals'][ids[neighbor[same]]]
        oa, ob = source['uv'][ids[faces[:, 1]]] - source['uv'][ids[faces[:, 0]]], source['uv'][ids[faces[:, 2]]] - source['uv'][ids[faces[:, 0]]]
        ua, ub = uv[tri[:, 1]] - uv[tri[:, 0]], uv[tri[:, 2]] - uv[tri[:, 0]]
        folds += np.sum(cross_uv(ua, ub) * np.sign(np.median(cross_uv(oa, ob))) <= 0)
        for key, value in [('points', new), ('tri', tri + offset), ('uv', uv), ('normals', normals),
                           ('joints', source['joints'][ids[neighbor]]), ('weights', source['weights'][ids[neighbor]])]:
            output[key].append(value)
        offset += len(new)
    return {key: np.concatenate(rows) for key, rows in output.items()}, int(folds), floor


def silhouettes(lod, center, radius, side=640):
    xyz = lod['points'] - center
    masks = []
    for yaw, tilt in ((90, 0), (50, 10), (0, 5), (-45, 15), (170, 10), (0, 85)):
        y, t = np.radians([yaw, tilt])
        right = [np.cos(y), 0, -np.sin(y)]
        up = [-np.sin(y) * np.sin(t), np.cos(t), -np.cos(y) * np.sin(t)]
        xy = np.c_[xyz @ right, xyz @ up] * (side * .47 / radius) + side / 2
        pts = np.rint(xy * 16).astype('i4')
        mask = np.zeros((side, side), 'u1')
        for tri in pts[lod['tri']]:
            cv2.fillConvexPoly(mask, tri, 1, shift=4)
        masks.append(mask)
    return np.asarray(masks)


def write_surface(lod, work, prefix=''):
    fields = [('positions', 'points', 'f4'), ('indices', 'tri', 'u4'), ('normals', 'normals', 'f4'),
              ('joints', 'joints', 'u1'), ('weights', 'weights', 'f4')]
    for field, key, dtype in fields:
        lod[key].astype(dtype).tofile(work / (prefix + field + '.bin'))
    uv = lod['uv'].astype('f4')
    uv[:, 1] = 1 - uv[:, 1]
    uv.tofile(work / (prefix + 'uvs.bin'))


def engine(fine, bones, preserve, limits, work):
    work.mkdir(parents=True, exist_ok=True)
    write_surface(fine, work)
    (work / 'preserve.json').write_text(json.dumps([bones.index(name) for name in preserve]))
    subprocess.run(['bun', str(Path(__file__).with_name('low_engine.ts')), str(work), *map(str, limits)], check=True)
    result = []
    for i in range(1, 1 + len(limits)):
        def read(key, dtype, width):
            return np.fromfile(work / f'engine{i}-{key}.bin', dtype=dtype).reshape(-1, width)
        uv = read('uvs', 'f4', 2)
        uv[:, 1] = 1 - uv[:, 1]
        result.append(dict(points=read('positions', 'f4', 3), tri=read('indices', 'u4', 3),
                           normals=read('normals', 'f4', 3), joints=read('joints', 'u1', 4),
                           weights=read('weights', 'f4', 4), uv=uv))
    return result


def review(file, work, limits, preserve):
    with np.load(file) as data:
        fine = wedges(data)
        bones = data['bones'].tolist()
    center = (fine['points'].max(axis=0) + fine['points'].min(axis=0)) / 2
    radius = np.linalg.norm(fine['points'] - center, axis=1).max()
    reference = silhouettes(fine, center, radius)
    candidates = engine(fine, bones, preserve, limits, work)
    labels = []
    for i, (target, game) in enumerate(zip(limits, candidates), 1):
        labels.append(f'engine{i}')

        def measure(lod):
            views = silhouettes(lod, center, radius)
            delta = (views != reference).sum(axis=(1, 2))
            total = (views | reference).sum(axis=(1, 2))
            return np.round(100 * delta / total, 3).tolist()
        print(f'L{i} engine {len(game["tri"])} faces, silhouette error % {measure(game)}', flush=True)
        ours, bad, floor = authored(fine, target)
        if floor > target:
            print(f'L{i} authored chart borders alone require {floor} faces (budget {target})', flush=True)
        print(f'L{i} authored {len(ours["tri"])} faces, silhouette error % {measure(ours)}, {bad} UV folds', flush=True)
        labels.append(f'authored{i}')
        write_surface(ours, work, f'authored{i}-')
        np.savez_compressed(work / f'authored{i}.npz', points=ours['points'].astype('f4'), tri=ours['tri'].astype('i4'),
                            normals=ours['normals'].astype('f4'), uv=ours['uv'][ours['tri']].astype('f4'),
                            weights=ours['weights'], joints=ours['joints'], bones=bones)

    subprocess.run(['bun', str(Path(__file__).with_name('low_engine.ts')), str(work), '--measure', *labels], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('low', type=Path)
    parser.add_argument('scratch', type=Path)
    parser.add_argument('--limits', type=int, nargs='+', required=True)
    parser.add_argument('--preserve', nargs='*', default=[])
    args = parser.parse_args()
    review(args.low, args.scratch, args.limits, args.preserve)
