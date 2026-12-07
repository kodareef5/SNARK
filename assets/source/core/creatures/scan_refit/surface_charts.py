"""Fit the registered flank charts to two independently reduced surfaces."""
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components
from scipy.sparse.linalg import spsolve
from trimesh.triangles import closest_point, points_to_barycentric

from low_atlas import disks, fill_disk, place_tiles, rim
from low_detail import conform
from shells import neighbors


def islands(n, a, b, labels):
    same = labels[a] == labels[b]
    graph = coo_matrix((np.ones(same.sum()), (a[same], b[same])), shape=(n, n))
    return connected_components(graph, directed=False)[1]


def matching(points, source, faces, normals=None, directions=None):
    xyz = source[faces]
    tree = cKDTree(xyz.mean(1))
    picked, bary = [], []
    for start in range(0, len(points), 1024):
        q = points[start:start+1024]
        near = tree.query(q, k=min(20, len(faces)))[1].reshape(len(q), -1)
        targets = np.repeat(q, near.shape[1], axis=0)
        closest = closest_point(xyz[near].reshape(-1, 3, 3), targets).reshape(len(q), -1, 3)
        distance = np.linalg.norm(closest-q[:, None], axis=2)
        if normals is not None:
            facing = np.einsum('ni,nji->nj', directions[start:start+len(q)], normals[near])
            distance += .016*np.maximum(0, .2-facing)
        rows, which = np.arange(len(q)), distance.argmin(1)
        idx = near[rows, which]
        weights = points_to_barycentric(xyz[idx], closest[rows, which])
        weights = np.maximum(0, np.nan_to_num(weights))
        weights /= np.maximum(1.e-12, weights.sum(1, keepdims=True))
        picked.extend(idx)
        bary.extend(weights)
    return np.asarray(picked), np.asarray(bary)


def normal(p, faces):
    tri = p[faces]
    n = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
    return n / np.maximum(1.e-12, np.linalg.norm(n, axis=1, keepdims=True))


def guided(p, faces, loop, hint):
    length = np.linalg.norm(np.diff(p[np.r_[loop, loop[0]]], axis=0), axis=1)
    arc = np.r_[0, np.cumsum(length[:-1])] / length.sum()
    angle = np.linspace(0, 2*np.pi, 513)
    circle = np.column_stack((np.cos(angle), np.sin(angle)))
    box = .5 + .5*np.sign(circle)*np.abs(circle)**.55
    perimeter = np.r_[0, np.cumsum(np.linalg.norm(np.diff(box, axis=0), axis=1))]
    perimeter /= perimeter[-1]

    def border(phase, sign):
        return np.column_stack([np.interp((phase + sign*arc) % 1, perimeter, box[:, i]) for i in range(2)])

    options = (border(phase, sign) for phase in np.arange(64)/64 for sign in (1, -1))
    uv = np.zeros((len(p), 2))
    uv[loop] = min(options, key=lambda b: np.square(b-hint[loop]).sum())
    interior = np.ones(len(p), bool)
    interior[loop] = False
    if interior.any():
        rows, cols, values = [], [], []
        for i in range(3):
            a, b, c = faces[:, i], faces[:, (i+1) % 3], faces[:, (i+2) % 3]
            ab, ac = p[b]-p[a], p[c]-p[a]
            lb, lc = np.linalg.norm(ab, axis=1), np.linalg.norm(ac, axis=1)
            weight = np.linalg.norm(np.cross(ab, ac), axis=1) / np.maximum(1.e-13, lb*lc + (ab*ac).sum(1))
            rows.extend([a, a])
            cols.extend([b, c])
            values.extend([weight/np.maximum(lb, 1.e-12), weight/np.maximum(lc, 1.e-12)])
        w = coo_matrix((np.concatenate(values), (np.concatenate(rows), np.concatenate(cols))), shape=(len(p),)*2).tocsr()
        fill_disk(uv, interior, w)
    return uv[faces]


def unfolded(uv, faces, border):
    ab, ac = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    area = ab[:, 0]*ac[:, 1] - ab[:, 1]*ac[:, 0]
    if area.min() < 0 < area.max():
        return False
    vertices = np.zeros((faces.max() + 1, 2))
    vertices[faces.ravel()] = uv.reshape(-1, 2)
    a = vertices[border]
    b = np.roll(a, -1, axis=0)
    def cross(u, v):
        return u[..., 0] * v[..., 1] - u[..., 1] * v[..., 0]
    first = cross(b-a, a[:, None] - a)
    second = cross(b-a, b[:, None] - a)
    crosses = first * second < -1.e-20
    return not np.any(crosses & crosses.T)


def patches(points, faces, survey, registered, unique_head):
    end = int(registered['exterior_count'])
    old_faces, old_uv = registered['tri'][:end], registered['uv'][:end]
    old = registered['points']
    du, dv = old_uv[:, 1] - old_uv[:, 0], old_uv[:, 2] - old_uv[:, 0]
    sign = du[:, 0] * dv[:, 1] > du[:, 1] * dv[:, 0]
    key = np.c_[np.repeat(sign, 3), np.rint(old_uv.reshape(-1, 2)*65535).astype(int)]
    _, corner = np.unique(key, axis=0, return_inverse=True)
    a, b, _ = neighbors(corner.reshape(-1, 3))
    source_labels = islands(end, a, b, np.zeros(end, int))

    near, _ = matching(survey[faces].mean(1), old, old_faces, normal(old, old_faces), normal(survey, faces))
    labels = source_labels[near]
    a, b, graph = neighbors(faces)
    identity = np.eye(source_labels.max() + 1)
    for _ in range(3):
        votes = graph @ identity[labels]
        labels = np.where(votes.max(1) > .65, votes.argmax(1), labels)
    for _ in range(5):
        part = islands(len(faces), a, b, labels)
        votes = graph @ identity[labels]
        for small in np.flatnonzero(np.bincount(part) < 12):
            ids = np.flatnonzero(part == small)
            score = votes[ids].sum(0)
            score[labels[ids[0]]] = 0
            if score.max() > 0:
                labels[ids] = score.argmax()

    part = islands(len(faces), a, b, labels)
    for section in np.unique(part):
        ids = np.flatnonzero(part == section)
        orig = np.flatnonzero(source_labels == labels[ids[0]])
        source_uv = old_uv[orig]
        lo, hi = source_uv.min(axis=(0, 1)), source_uv.max(axis=(0, 1))
        extent = np.maximum(1.e-8, hi-lo)
        side = int(np.median(orig) >= end//2)
        key = tuple(np.rint(np.r_[lo, hi]*65535).astype(int))
        _, local = np.unique(faces[ids], return_inverse=True)
        groups = ([g for g, _, _ in disks(points, faces, ids, 2)]
                  if rim(local.reshape(-1, 3)) is None else [ids])
        for group in groups:
            verts, local = np.unique(faces[group], return_inverse=True)
            local = local.reshape(-1, 3)
            border = rim(local)
            idx, bary = matching(survey[verts], old, old_faces[orig])
            hint = (np.einsum('ni,nij->nj', bary, source_uv[idx]) - lo) / extent
            region = points[verts]
            patch = guided(region, local, border, hint)
            # The crests and crystal are asymmetric even after removing the scan's head turn.
            head = np.any((region[:, 2] > unique_head['forward']) & (region[:, 1] > unique_head['above']))
            size = extent
            if head:
                frame = patch * extent
                relaxed = conform(region, local, frame)
                relaxed -= relaxed.min(axis=(0, 1))
                for _ in range(18):
                    if unfolded(relaxed, local, border):
                        break
                    relaxed = .5 * (relaxed + frame)
                else:
                    relaxed = frame
                span = np.maximum(1.e-10, np.ptp(relaxed, axis=(0, 1)))
                patch = (relaxed - relaxed.min(axis=(0, 1))) / span
                size = span * np.sqrt(np.prod(extent) / np.prod(span))
            yield dict(faces=group, uv=patch, size=size, key=key, head=head, side=side, original=len(orig))


def charts(points, faces, survey, registered, unique_head):
    groups = {}
    for patch in patches(points, faces, survey, registered, unique_head):
        groups.setdefault(patch['key'], [[], []])[patch['side']].append(patch)
    flank = np.zeros(len(faces), 'u1')
    tiles = []
    for key in sorted(groups):
        left, right = [sorted(half, key=lambda p: -len(p['faces'])) for half in groups[key]]
        if any(p['head'] for p in left+right):
            pairs = [[patch] for patch in left+right]
        else:
            pairs = [[half[i] for half in (left, right) if i < len(half)] for i in range(max(len(left), len(right)))]
        for pair in pairs:
            first = pair[0]
            fraction = len(first['faces']) / first['original']
            size = first['size'] * np.sqrt(np.clip(fraction, .01, 2))
            for patch in pair:
                flank[patch['faces']] = patch['side']
            tiles.append((np.concatenate([p['faces'] for p in pair]), size, np.concatenate([p['uv'] for p in pair])))
    uv = np.zeros((*faces.shape, 2), 'f4')
    area = np.linalg.norm(np.cross(points[faces[:, 1]]-points[faces[:, 0]],
                                   points[faces[:, 2]]-points[faces[:, 0]]), axis=1)
    while broken := place_tiles(tiles, uv):
        for index in sorted(broken, reverse=True):
            ids, extent, _ = tiles.pop(index)
            if len(ids) == 1:
                tiles.append((ids, np.maximum(extent, .002), np.array([[[0., 0.], [1., 0.], [0., 1.]]])))
                continue
            for side in np.unique(flank[ids]):
                subset = ids[flank[ids] == side]
                for group, size, local in disks(points, faces, subset, 2):
                    share = area[group].sum()/max(1.e-16, area[subset].sum())
                    if np.prod(size) < 1.e-16:
                        size = np.maximum(.002, extent * np.sqrt(max(share, .001)))
                    else:
                        size *= np.sqrt(np.prod(extent)*share/np.prod(size))
                    tiles.append((group, size, local))

    def texture_area(atlas):
        ab, ac = atlas[:, 1]-atlas[:, 0], atlas[:, 2]-atlas[:, 0]
        return np.abs(ab[:, 0]*ac[:, 1] - ab[:, 1]*ac[:, 0]).sum()

    best = texture_area(uv)
    for axis in (0, 1):
        rotated = []
        for ids, size, coords in tiles:
            if size[axis] > size[1-axis]:
                coords = np.stack((coords[..., 1], 1-coords[..., 0]), axis=2)
                size = size[::-1]
            rotated.append((ids, size, coords))
        candidate = np.zeros_like(uv)
        if not place_tiles(rotated, candidate):
            area_used = texture_area(candidate)
            if area_used > best:
                best, uv = area_used, candidate
    return uv, flank
