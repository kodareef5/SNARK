"""Reduce the fitted scan to the shipped mesh: low_parasaur.py SCRATCH [--triangles N].

The left half is reduced; the right half is its mirror and shares the flank charts. Writes low0.npz beside this
file from SCRATCH/high.npz.
"""
import argparse
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
from low import compact, exterior, half_surface, matching, mirror_surface, simplify, vertex_normals, weld
from low_atlas import disks, place_tiles
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def drop_crumbs(p, f, smallest=50):
    """Remove loose specks the reducer leaves where the seat fin folds flat."""
    edges = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    _, label = connected_components(coo_matrix((np.ones(len(edges)), (edges[:, 0], edges[:, 1])), shape=(len(p),) * 2),
                                     directed=False)
    faces = np.bincount(label[f[:, 0]], minlength=label.max() + 1)
    keep = faces[label[f[:, 0]]] >= smallest
    print(f'Dropped {np.count_nonzero(~keep)} faces in {np.count_nonzero((faces > 0) & (faces < smallest))} specks', flush=True)
    return compact(p, f[keep])


def blades(p, f, high, tree, smallest=12):
    """Left-half faces on a dorsal fin, without the stray faces at a fin's foot."""
    half = len(f) // 2
    fin = high['blade'][tree.query(p[f[:half]].mean(axis=1))[1]] >= 0
    ids = np.flatnonzero(fin)
    edges = np.sort(np.concatenate([f[ids][:, [0, 1]], f[ids][:, [1, 2]], f[ids][:, [2, 0]]]), axis=1)
    order = np.lexsort(edges.T)
    pair = np.flatnonzero((edges[order][1:] == edges[order][:-1]).all(axis=1))
    a, b = order[pair] % len(ids), order[pair + 1] % len(ids)
    graph = coo_matrix((np.ones(len(a)), (a, b)), shape=(len(ids), len(ids)))
    _, label = connected_components(graph, directed=False)
    fin[ids[np.bincount(label)[label] < smallest]] = False
    return fin


def atlas(p, f, fin, side_charts, ridge_charts):
    """The shared atlas, with each fin's face cut free of the back and shared with its mirror like a flank."""
    half = len(f) // 2
    mid = p[f[:half], 0].max(axis=1) < .17
    mid |= (p[f[:half], 0] < 1e-6).any(axis=1)
    sides, ridge, fins = np.flatnonzero(~mid & ~fin), np.flatnonzero(mid & ~fin), np.flatnonzero(fin)
    tiles = [*disks(p, f, sides, side_charts), *disks(p, f, np.r_[ridge, ridge + half], ridge_charts),
             *disks(p, f, fins, 1)]
    uv = np.empty((*f.shape, 2), np.float32)
    while bad := place_tiles(tiles, uv):
        for idx in sorted(bad, reverse=True):
            ids, _, _ = tiles.pop(idx)
            children = list(disks(p, f, ids, 2))
            if len(children) <= 1:
                raise ValueError('A quantized chart could not be split')
            tiles.extend(children)
    uv[half + sides] = uv[sides, ::-1]
    uv[half + fins] = uv[fins, ::-1]
    area = uv[np.r_[sides, ridge, ridge + half, fins]]
    a, b = area[:, 1] - area[:, 0], area[:, 2] - area[:, 0]
    print(f'{len(tiles)} charts cover {np.abs(a[:, 0] * b[:, 1] - b[:, 0] * a[:, 1]).sum() / 2:.2%} of the atlas', flush=True)
    return uv


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scratch', type=Path)
    parser.add_argument('--triangles', type=int, default=22000)
    parser.add_argument('--charts', type=int, nargs=2, default=(40, 8), help='flank and ridge charts')
    args = parser.parse_args()
    with np.load(args.scratch / 'high.npz') as data:
        high = {k: data[k] for k in ('points', 'normals', 'tri', 'joints', 'weights', 'bones', 'blade')}
    limit = args.triangles
    p, f = weld(high['points'], high['tri'])
    p, f = simplify(p, f, limit * 3)
    p, f = exterior(p, f)
    p, f = drop_crumbs(*half_surface(p, f, limit))
    left = len(f)
    tree = cKDTree(high['points'])
    p, f = mirror_surface(p, f, high['points'], high['normals'], tree)
    normals = vertex_normals(p, f)
    uv = atlas(p.astype('f8'), f, blades(p, f, high, tree), *args.charts)
    ids = matching(p, normals, tree, high['normals'])
    flank = np.r_[np.zeros(left, 'u1'), np.ones(len(f) - left, 'u1')]
    np.savez_compressed(HERE / 'low0.npz', points=p.astype('f4'), normals=normals.astype('f4'), tri=f.astype('i4'),
                        uv=uv.astype('f4'), bones=high['bones'], joints=high['joints'][ids],
                        weights=high['weights'][ids], flank=flank, exterior_count=len(f))
    wedges = np.c_[f.ravel(), np.rint(uv.reshape(-1, 2) * 65535)]
    print(f'{len(f)} triangles, {len(p)} positions, {len(np.unique(wedges, axis=0)) / len(p):.3f} UV vertices per position',
          flush=True)


if __name__ == '__main__':
    main()
