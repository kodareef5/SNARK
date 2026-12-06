"""Reduce the fitted surface and fit the matching flank before seating and unwrapping."""
import argparse
from pathlib import Path

import numpy as np
import pyfqmr
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from trimesh import Trimesh
from trimesh.intersections import slice_faces_plane
from trimesh.ray.ray_pyembree import RayMeshIntersector



def unit(v):
    return v / np.maximum(1e-15, np.linalg.norm(v, axis=-1, keepdims=True))


def weld(points, faces):
    key = np.ascontiguousarray(np.rint(points * 1e6).astype(np.int32)).view('V12').ravel()
    _, keep, inv = np.unique(key, return_index=True, return_inverse=True)
    return points[keep], inv[faces].astype(np.int32)


def compact(points, faces):
    used, inv = np.unique(faces, return_inverse=True)
    return points[used], inv.reshape(-1, 3).astype(np.int32)


def triangles(points, faces):
    t = points[faces]
    return np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])


def simplify(points, faces, count, lock=False):
    s = pyfqmr.Simplify()
    s.setMesh(np.asarray(points, dtype=float), np.asarray(faces, dtype=np.int32))
    s.simplify_mesh(target_count=count, aggressiveness=6, max_iterations=150, preserve_border=lock)
    p, f, _ = s.getMesh()
    return p, f.astype(np.int32)


def adjacency(n, f):
    a, b = f.ravel(), np.roll(f, 1, axis=1).ravel()
    mat = coo_matrix((np.ones(2 * len(a)), (np.r_[a, b], np.r_[b, a])), shape=(n, n)).tocsr()
    mat.data[:] = 1
    return mat


def exterior(points, faces):
    size = np.ptp(points, axis=0).max()
    faces = faces[np.linalg.norm(triangles(points, faces), axis=1) > size ** 2 * 1e-10]
    n, component = connected_components(adjacency(len(points), faces), directed=False)
    label = component[faces[:, 0]]
    keep = np.bincount(label, minlength=n) >= 5
    if keep.sum() > 1:
        # An enclosed shell cannot see the sky from any of its outward-facing samples.
        ray = RayMeshIntersector(Trimesh(points, faces, process=False))
        fn = unit(triangles(points, faces))
        center = points[faces].mean(axis=1) + fn * size * 1e-5
        visible = np.zeros(n, bool)
        for axis in np.r_[np.eye(3), -np.eye(3), unit(np.array([[1, 1, 1], [-1, 1, -1]]))]:
            sample = np.flatnonzero((fn @ axis > .25) & keep[label] & ~visible[label])
            sample = sample[::max(1, len(sample) // 20000)]
            hit = ray.intersects_first(center[sample], np.broadcast_to(axis, (len(sample), 3)))
            visible[label[sample[hit == -1]]] = True
        keep &= visible
    good = faces[keep[label]]
    print(f'Kept {len(good)} exterior faces of {len(faces)}', flush=True)
    return compact(points, good)


def half_surface(p, f, limit):
    p, f, _ = slice_faces_plane(p, f, [1, 0, 0], [0, 0, 0])
    p[np.abs(p[:, 0]) < 1e-6, 0] = 0
    p, f = weld(p, f)
    p, f = simplify(p, f, limit // 2, lock=True)
    _, inv, copies = np.unique(np.sort(f, axis=1), axis=0, return_inverse=True, return_counts=True)
    return compact(p, f[copies[inv] == 1])


def vertex_normals(p, f):
    normals = np.zeros_like(p)
    face = unit(triangles(p, f))
    for i in range(3):
        a = unit(p[f[:, (i + 1) % 3]] - p[f[:, i]])
        b = unit(p[f[:, (i + 2) % 3]] - p[f[:, i]])
        angle = np.arccos(np.clip((a * b).sum(axis=1), -1, 1))
        np.add.at(normals, f[:, i], face * angle[:, None])
    return unit(normals)


def matching(points, normals, tree, target_normals, k=16):
    distance, ids = tree.query(points, k=k)
    agree = (target_normals[ids] * normals[:, None, :]).sum(axis=2)
    cost = distance * (2.05 - np.clip(agree, -1, 1)) + .04 * (1 - np.clip(agree, -1, 1))
    return ids[np.arange(len(points)), np.argmin(cost, axis=1)]


def mirror_surface(p, f, high, hn, tree):
    direction = np.array([-1., 1., 1.])
    r = p * direction
    rn = vertex_normals(p, f) * direction
    neighbors = adjacency(len(r), f)
    neighbors = diags(1 / np.maximum(1, neighbors.sum(axis=1).A1)) @ neighbors
    fade = np.clip(p[:, 0] / .15, 0, 1)[:, None]
    offset = np.zeros_like(p)
    # Low-frequency displacement preserves a panel's profile as it follows its opposite number.
    for _ in range(5):
        ids = matching(r + offset, rn, tree, hn)
        shift = high[ids] - r
        for _ in range(4):
            shift = .5 * shift + .5 * (neighbors @ shift)
        offset += .5 * (shift * fade - offset)
    inside = p[:, 0] > 1e-6
    back = np.arange(len(p))
    back[inside] = len(p) + np.arange(np.count_nonzero(inside))
    return np.vstack((p, (r + offset)[inside])), np.vstack((f, back[f[:, ::-1]]))


def close_pinholes(points, faces):
    edges = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]]), axis=1)
    edges, counts = np.unique(edges, axis=0, return_counts=True)
    rim = edges[counts == 1]
    remap = np.arange(len(points))
    while len(rim):
        group = rim[0]
        while True:
            touching = np.isin(rim, group).any(axis=1)
            all_points = np.unique(rim[touching])
            if len(all_points) == len(group):
                break
            group = all_points
        rim = rim[~touching]
        if np.linalg.norm(np.ptp(points[group], axis=0)) > .008:
            raise ValueError('An opening exceeds eight millimetres and needs an authored closure')
        center = points[group].mean(axis=0)
        remap[group] = group[np.linalg.norm(points[group] - center, axis=1).argmin()]
    faces = remap[faces]
    keep = (faces != np.roll(faces, 1, axis=1)).all(axis=1)
    used, inv = np.unique(faces[keep], return_inverse=True)
    return used, inv.reshape(-1, 3).astype('i4')


def fit_low(source, target, limit):
    with np.load(source) as data:
        hi, hn = data['points'], data['normals']
        p, f = weld(hi, data['tri'])
        p, f = simplify(p, f, limit * 3)
        p, f = exterior(p, f)
        p, f = half_surface(p, f, limit)
        tree = cKDTree(hi)
        p, f = mirror_surface(p, f, hi, hn, tree)
        normals = vertex_normals(p, f)
        ids = matching(p, normals, tree, hn)
        p = p.astype('f4')
        used, f = close_pinholes(p, f)
        p, normals, ids = p[used], normals[used], ids[used]
        print(f'{len(f)} faces, {len(p)} positions before the saddle fit', flush=True)
        np.savez_compressed(target, points=p, tri=f, normals=normals.astype('f4'),
                            weights=data['weights'][ids], joints=data['joints'][ids], bones=data['bones'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('high', type=Path)
    parser.add_argument('low', type=Path)
    parser.add_argument('--triangles', type=int, default=28000)
    args = parser.parse_args()
    fit_low(args.high, args.low, args.triangles)
