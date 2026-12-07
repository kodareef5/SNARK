"""Lay the close skin out as connected geodesic patches with convex UV boundaries."""

import numpy as np
from rectpack import newPacker
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.sparse.linalg import spsolve

from atlas_layout import SIZE, MARGIN, MOUTH_HEIGHT, seal_uv


def edges(tri):
    return np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), axis=1)


def graph(pos, tri):
    cent = pos[tri].mean(axis=1)
    norm = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]])
    norm /= np.maximum(1e-15, np.linalg.norm(norm, axis=1, keepdims=True))
    edge = edges(tri)
    sort = np.lexsort(edge.T)
    adjacent = np.flatnonzero(np.all(edge[sort][1:] == edge[sort][:-1], axis=1))
    a, b = sort[adjacent] % len(tri), sort[adjacent + 1] % len(tri)
    weight = np.linalg.norm(cent[a] - cent[b], axis=1) * (
        1.01 - 0.65 * np.einsum('ij,ij->i', norm[a], norm[b])
    )
    return coo_matrix((np.r_[weight, weight], (np.r_[a, b], np.r_[b, a])), shape=(len(tri), len(tri))).tocsr()


def regions(adj, target):
    far = np.full(adj.shape[0], np.inf)
    labels = np.zeros(adj.shape[0], dtype=int)
    for i in range(target):
        seed = np.argmax(far)
        d = dijkstra(adj, indices=seed)
        labels[d < far] = i
        far = np.minimum(far, d)
    return [np.flatnonzero(labels == i) for i in range(target)]


def boundary(tri):
    es, count = np.unique(edges(tri), axis=0, return_counts=True)
    boundary = es[count == 1]
    if len(boundary) < 3 or len(np.unique(tri)) - len(es) + len(tri) != 1:
        return None
    neighbors = {}
    for a, b in boundary:
        neighbors.setdefault(a, []).append(b)
        neighbors.setdefault(b, []).append(a)
    if any(len(v) != 2 for v in neighbors.values()):
        return None
    loop = [boundary[0, 0], boundary[0, 1]]
    while len(loop) <= len(boundary):
        a, b = neighbors[loop[-1]]
        k = a if a != loop[-2] else b
        if k == loop[0]:
            return np.array(loop) if len(loop) == len(boundary) else None
        loop.append(k)
    return None


def parameterize(pos, tri, loop):
    xyz = pos[tri]
    area = np.linalg.norm(np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]), axis=1).sum() / 2
    _, singular, axes = np.linalg.svd(pos - pos.mean(0), full_matrices=False)
    aspect = np.clip(singular[0] / max(1e-9, singular[1]), 1, 3)
    rect = np.sqrt(area * np.array([aspect, 1 / aspect]))
    # Align the long direction and give each edge its proportional share of the perimeter.
    loop = np.roll(loop, -np.argmax(pos[loop] @ axes[0]))
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pos[np.r_[loop, loop[0]]], axis=0), axis=1))]
    angle = np.linspace(0, 2 * np.pi, 1025)
    circle = np.column_stack([np.cos(angle), np.sin(angle)])
    rim = 0.5 + 0.5 * np.sign(circle) * np.abs(circle) ** 0.67
    perimeter = np.r_[0, np.cumsum(np.linalg.norm(np.diff(rim * rect, axis=0), axis=1))]
    q = arc[:-1] / arc[-1] * perimeter[-1]
    uv = np.zeros((len(pos), 2))
    uv[loop] = np.column_stack([np.interp(q, perimeter, rim[:, i]) for i in range(2)])
    fixed = np.zeros(len(pos), bool)
    fixed[loop] = True
    if not np.all(fixed):
        # Positive mean-value weights keep the interior inside its convex rim.
        rows, columns, values = [], [], []
        for i in range(3):
            a, b, c = tri[:, i], tri[:, (i + 1) % 3], tri[:, (i + 2) % 3]
            ab, ac = pos[b] - pos[a], pos[c] - pos[a]
            lab, lac = np.linalg.norm(ab, axis=1), np.linalg.norm(ac, axis=1)
            cot = np.linalg.norm(np.cross(ab, ac), axis=1) / np.maximum(
                1e-16, lab * lac + np.einsum('ij,ij->i', ab, ac)
            )
            rows.extend([a, a])
            columns.extend([b, c])
            values.extend([cot / lab, cot / lac])
        W = coo_matrix(
            (np.concatenate(values), (np.concatenate(rows), np.concatenate(columns))),
            shape=(len(pos), len(pos)),
        ).tocsr()
        system = diags(np.asarray(W.sum(axis=1)).ravel()) - W
        uv[~fixed] = spsolve(system[~fixed][:, ~fixed], W[~fixed][:, fixed] @ uv[fixed])
    return rect, uv[tri]


def patches(pos, tri, count):
    adj = graph(pos, tri)
    ncomp, comp = connected_components(adj, directed=False)
    todo = []
    for c in range(ncomp):
        ids = np.flatnonzero(comp == c)
        n = max(1, round(count * len(ids) / len(tri)))
        topo = adj[ids][:, ids]
        todo.extend(ids[part] for part in regions(topo, n))
    while todo:
        ids = todo.pop()
        verts, reindex = np.unique(tri[ids], return_inverse=True)
        local = reindex.reshape(-1, 3)
        outer = boundary(local)
        if outer is None:
            subgraph = adj[ids][:, ids]
            first = np.argmax(dijkstra(subgraph, indices=0))
            second = np.argmax(dijkstra(subgraph, indices=first))
            take = dijkstra(subgraph, indices=first) < dijkstra(subgraph, indices=second)
            todo.extend((ids[take], ids[~take]))
            continue
        rect, coords = parameterize(pos[verts], local, outer)
        yield ids, rect, coords


def cross2(a, b):
    return a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]


def snap_chart(uv):
    # Keep thin rim triangles facing the same way after the game encodes 16-bit UVs.
    points, faces = np.unique(uv.reshape(-1, 2), axis=0, return_inverse=True)
    faces = faces.reshape(-1, 3)
    grid = np.rint(points * 65535).astype(np.int64)
    sense = np.sign(cross2(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]))

    def score(triangles, direction):
        v = grid[triangles]
        return cross2(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]) * direction

    targets = np.flatnonzero(score(faces, sense) < 1)
    for f in targets:
        if score(faces[f : f + 1], sense[f]) >= 1:
            continue
        best = None
        for v in faces[f]:
            affected = np.flatnonzero((faces == v).any(axis=1))
            before = grid[v].copy()
            saved = np.count_nonzero(score(faces[affected], sense[affected]) > 0)
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)):
                for amount in (1, 2, 4, 8):
                    at = before + np.array([dx, dy]) * amount
                    grid[v] = at
                    values = score(faces[affected], sense[affected])
                    merit = (
                        np.count_nonzero(values > 0) - saved,
                        min(1, values.min()),
                        -np.linalg.norm(at - before),
                    )
                    if best is None or merit > best[0]:
                        best = merit, v, at
            grid[v] = before
        grid[best[1]] = best[2]
    if (score(faces, sense) <= 0).any():
        raise ValueError('a snapped UV triangle collapsed')
    return np.asarray(grid[faces] / 65535, dtype=np.float32)


def layout(src):
    tiles, counts = [], []
    primitives = src.doc['meshes'][0]['primitives']
    output = []
    for i, prim in enumerate(primitives):
        faces = src.accessor(prim['indices']).reshape(-1, 3)
        material = prim['material']
        coords = np.empty((*faces.shape, 2), np.float32)
        output.append(coords)
        if material in (1, 3):
            coords[:] = seal_uv(material)
            continue
        xyz = src.accessor(prim['attributes']['POSITION'])
        pos, merged = np.unique(np.round(xyz, 7), axis=0, return_inverse=True)
        for ids, rect, uv in patches(pos.astype(float), merged[faces], 125 if material == 0 else 14):
            tiles.append((i, ids, rect * (0.42 if material == 2 else 1), uv))
            counts.append(len(ids))
    total = sum(np.prod(t[2]) for t in tiles)
    estimate = SIZE / np.sqrt(total)
    allocation = None
    lo, hi = 0.60 * estimate, estimate
    for _ in range(12):
        density = (lo + hi) / 2
        pack = newPacker(rotation=False)
        pack.add_bin(SIZE, SIZE - MOUTH_HEIGHT - 2 * MARGIN)
        for i, tile in enumerate(tiles):
            w, h = np.maximum(3, np.ceil(tile[2] * density).astype(int))
            pack.add_rect(w + 2 * MARGIN, h + 2 * MARGIN, rid=i)
        pack.pack()
        placed = pack.rect_list()
        if len(placed) == len(tiles):
            lo, allocation = density, placed
        else:
            hi = density
    if allocation is None:
        raise ValueError('UV packing failed')
    for _, x, y, w, h, i in allocation:
        k, ids, _, uv = tiles[i]
        output[k][ids] = snap_chart(((x + MARGIN, y + MARGIN) + uv * (w - 2 * MARGIN, h - 2 * MARGIN)) / SIZE)
    area = sum(np.abs(cross2(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0])).sum() / 2 for uv in output)
    if area < 0.70:
        raise ValueError(f'The atlas covers {area:.2%} of the texture; it must cover at least 70%')
    print(
        f'{len(tiles)} charts, {sum(n < 20 for n in counts)} under 20 triangles, {area:.2%} UV area',
        flush=True,
    )
    return output
