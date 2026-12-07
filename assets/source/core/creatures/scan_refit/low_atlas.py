"""Cut geodesic disks at ridges and lay each disk inside a rounded rectangle."""
import numpy as np
from rectpack import newPacker
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.sparse.linalg import spsolve


def connectivity(p, tri):
    edges = np.sort(np.concatenate((tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]])), axis=1)
    order = np.lexsort(edges.T)
    pair = np.flatnonzero((edges[order][1:] == edges[order][:-1]).all(axis=1))
    a, b = order[pair] % len(tri), order[pair + 1] % len(tri)
    normals = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    normals /= np.maximum(1e-15, np.linalg.norm(normals, axis=1, keepdims=True))
    center = p[tri].mean(axis=1)
    length = np.linalg.norm(center[a] - center[b], axis=1)
    cost = length * (1.14 - np.clip((normals[a] * normals[b]).sum(axis=1), -1, 1))
    return coo_matrix((np.r_[cost, cost], (np.r_[a, b], np.r_[b, a])), shape=(len(tri), len(tri))).tocsr()


def partition(graph, count):
    distance = np.full(graph.shape[0], np.inf)
    labels = np.zeros(len(distance), int)
    for label in range(count):
        spread = dijkstra(graph, indices=np.argmax(distance))
        take = spread < distance
        if not take.any():
            break
        labels[take] = label
        distance = np.minimum(distance, spread)
    return [np.flatnonzero(labels == label) for label in np.unique(labels)]


def rim(faces):
    edges = np.sort(np.concatenate((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]])), axis=1)
    edges, counts = np.unique(edges, axis=0, return_counts=True)
    if len(np.unique(faces)) - len(edges) + len(faces) != 1 or np.max(counts) > 2:
        return None
    border = edges[counts == 1]
    adjacent = {}
    for a, b in border:
        adjacent.setdefault(a, []).append(b)
        adjacent.setdefault(b, []).append(a)
    if len(border) < 3 or any(len(row) != 2 for row in adjacent.values()):
        return None
    loop = list(border[0])
    for _ in range(len(border) - 1):
        a, b = adjacent[loop[-1]]
        nxt = b if a == loop[-2] else a
        if nxt == loop[0]:
            return np.asarray(loop) if len(loop) == len(border) else None
        loop.append(nxt)
    return None


def fill_disk(uv, interior, w):
    laplace = diags(np.asarray(w.sum(axis=1)).ravel()) - w
    indices = laplace[interior][:, interior]
    fixed = w[interior][:, ~interior] @ uv[~interior]
    import warnings
    from scipy.sparse.linalg import MatrixRankWarning
    with warnings.catch_warnings():
        warnings.simplefilter('ignore', MatrixRankWarning)
        uv[interior] = spsolve(indices, fixed)
    if not np.isfinite(uv[interior]).all():
        # Uniform positive edge weights also parameterize a disk with a coincident spatial corner.
        graph = w.copy()
        graph.data[:] = 1.
        laplace = diags(np.asarray(graph.sum(axis=1)).ravel()) - graph
        uv[interior] = spsolve(laplace[interior][:, interior], graph[interior][:, ~interior] @ uv[~interior])


def flatten(p, faces, loop):
    xyz = p[faces]
    area = np.linalg.norm(np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]), axis=1).sum() / 2
    _, sv, basis = np.linalg.svd(p - p.mean(axis=0), full_matrices=False)
    aspect = np.clip(sv[0] / max(1e-12, sv[1]), 1, 5)
    size = np.sqrt(area * np.array([aspect, 1 / aspect]))
    loop = np.roll(loop, -np.argmax(p[loop] @ basis[0]))
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p[np.r_[loop, loop[0]]], axis=0), axis=1))]
    angle = np.linspace(0, 2 * np.pi, 1025)
    circle = np.c_[np.cos(angle), np.sin(angle)]
    frame = .5 + .5 * np.sign(circle) * np.abs(circle) ** .63
    path = np.r_[0, np.cumsum(np.linalg.norm(np.diff(frame * size, axis=0), axis=1))]
    uv = np.zeros((len(p), 2))
    uv[loop] = np.column_stack([np.interp(arc[:-1] / arc[-1] * path[-1], path, frame[:, i]) for i in range(2)])
    fixed = np.zeros(len(p), bool)
    fixed[loop] = True
    if not fixed.all():
        rows, cols, coeff = [], [], []
        for i in range(3):
            a, b, c = faces[:, i], faces[:, (i + 1) % 3], faces[:, (i + 2) % 3]
            ab, ac = p[b] - p[a], p[c] - p[a]
            lab, lac = np.linalg.norm(ab, axis=1), np.linalg.norm(ac, axis=1)
            tan_half = np.linalg.norm(np.cross(ab, ac), axis=1) / np.maximum(1e-15, lab * lac + (ab * ac).sum(axis=1))
            rows.extend((a, a))
            cols.extend((b, c))
            coeff.extend((tan_half / np.maximum(lab, 1e-15), tan_half / np.maximum(lac, 1e-15)))
        w = coo_matrix((np.concatenate(coeff), (np.concatenate(rows), np.concatenate(cols))), shape=(len(p), len(p))).tocsr()
        fill_disk(uv, ~fixed, w)
    return size, uv[faces]


def disks(p, tri, ids, count):
    graph = connectivity(p, tri[ids])
    parts, label = connected_components(graph, directed=False)
    todo = []
    for k in range(parts):
        subset = np.flatnonzero(label == k)
        n = max(1, round(count * len(subset) / len(ids)))
        todo.extend(subset[group] for group in partition(graph[subset][:, subset], n))
    while todo:
        group = todo.pop()
        verts, inv = np.unique(tri[ids[group]], return_inverse=True)
        faces = inv.reshape(-1, 3)
        loop = rim(faces)
        if loop is not None:
            size, uv = flatten(p[verts], faces, loop)
            yield ids[group], size, uv
            continue
        for child in partition(graph[group][:, group], 2):
            if len(child) >= len(group):
                raise ValueError(f'Degenerate chart {faces[:15]}, {len(group)} faces')
            todo.append(group[child])


def cross_uv(a, b):
    return a[..., 0] * b[..., 1] - b[..., 0] * a[..., 1]


def snap(uv):
    # A closed fan needs positive area at the pack's 16-bit UV precision.
    if not np.isfinite(uv).all():
        return None
    points, inv = np.unique(uv.reshape(-1, 2), axis=0, return_inverse=True)
    tri = inv.reshape(-1, 3)
    grid = np.rint(points * 65535).astype(np.int64)
    sign = np.sign(cross_uv(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]))

    def area(ids):
        t = grid[tri[ids]]
        return cross_uv(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]) * sign[ids]

    for _ in range(4):
        bad = np.flatnonzero(area(np.arange(len(tri))) <= 0)
        if not len(bad):
            return (grid[tri] / 65535).astype(np.float32)
        for face in bad:
            best = None
            for v in tri[face]:
                ids = np.flatnonzero((tri == v).any(axis=1))
                home = grid[v].copy()
                before = np.count_nonzero(area(ids) > 0)
                for step in (1, 2, 4, 8, 16):
                    for shift in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)):
                        at = home + np.array(shift) * step
                        grid[v] = at
                        areas = area(ids)
                        score = (np.count_nonzero(areas > 0) - before, min(1., areas.min()), -step)
                        if best is None or score > best[0]:
                            best = score, v, at
                grid[v] = home
            grid[best[1]] = best[2]
    return None


def place_tiles(tiles, uv):
    size, pad = 2048, 3
    total = sum(np.prod(t[1]) for t in tiles)
    lo, hi = .2 * size / np.sqrt(total), size / np.sqrt(total)
    best = None
    for _ in range(12):
        density = (lo + hi) / 2
        pack = newPacker(rotation=False)
        pack.add_bin(size, size)
        for idx, (_, rect, _) in enumerate(tiles):
            w, h = np.maximum(3, np.ceil(rect * density).astype(int))
            pack.add_rect(w + pad * 2, h + pad * 2, rid=idx)
        pack.pack()
        boxes = pack.rect_list()
        if len(boxes) == len(tiles):
            lo, best = density, boxes
        else:
            hi = density
    if best is None:
        raise ValueError('The atlas has too many charts')
    bad = []
    for _, x, y, w, h, idx in best:
        ids, _, local = tiles[idx]
        grid = snap((np.array([x + pad, y + pad]) + local * [w - pad * 2, h - pad * 2]) / size)
        if grid is None:
            bad.append(idx)
        else:
            uv[ids] = grid
    return bad


def atlas(p, f, side_charts=68, ridge_charts=15, detail=None):
    half = len(f) // 2
    mid = p[f[:half], 0].max(axis=1) < .17
    mid |= (p[f[:half], 0] < 1e-6).any(axis=1)
    sides = np.flatnonzero(~mid)
    ridge = np.flatnonzero(mid)
    tiles = list(disks(p, f, sides, side_charts)) + list(disks(p, f, np.r_[ridge, ridge + half], ridge_charts))
    uv = np.empty((*f.shape, 2), np.float32)
    while bad := place_tiles(tiles, uv):
        for idx in sorted(bad, reverse=True):
            ids, _, _ = tiles.pop(idx)
            children = list(disks(p, f, ids, 2))
            if len(children) <= 1:
                raise ValueError('A quantized chart could not be split')
            tiles.extend(children)
    if detail:
        from low_detail import detail_tiles, split_stretched
        tiles = detail_tiles(p, f, tiles, detail)
        if place_tiles(tiles, uv):
            raise ValueError('The detail charts lost a triangle at the pack precision')
        if 'panes' in detail:
            tiles = split_stretched(p, f, uv, tiles, detail['panes'])
            if place_tiles(tiles, uv):
                raise ValueError('A pane chart lost a triangle at the pack precision')
    uv[half + sides] = uv[sides, ::-1]
    area = uv[np.r_[sides, ridge, ridge + half]]
    a, b = area[:, 1] - area[:, 0], area[:, 2] - area[:, 0]
    coverage = np.abs(a[:, 0] * b[:, 1] - b[:, 0] * a[:, 1]).sum() / 2
    print(f'{len(tiles)} charts cover {coverage:.2%} of the atlas', flush=True)
    return uv
