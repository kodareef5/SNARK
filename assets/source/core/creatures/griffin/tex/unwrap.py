"""Lay the close mesh out in one atlas.

Charts are grown by merging neighbours along their longest shared rims while the result still flattens well, so the
seams are few and short. Each chart is turned so the animal's up is the picture's up: feather rows run straight along
the texels, as they stand in the rest pose. Charts are packed by shape on 4-pixel blocks, in quarter turns only.
"""
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation
from scipy.signal import fftconvolve
from scipy.sparse import bmat, coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.sparse.linalg import spsolve

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scan_refit'))
from low_atlas import connectivity, partition  # noqa: E402

# A chart's texels for its surface may stray this far from the atlas's, in octaves: on average, and at its worst 2%.
MEAN_STRAY = .65
WORST_STRAY = 2.2
# Faces in each of the regions the merging starts from.
START_FACES = 90
# The least a triangle's two edges may span in the picture, as their cross product: 0.84 of a texel at 2048.
SLIVER = 4e-7


def edges(f):
    return np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])


def loops(f):
    """The border's closed loops, each through a point once: a point the border passes twice splits its loop."""
    e = edges(f)
    _, inv, count = np.unique(np.sort(e, axis=1), axis=0, return_inverse=True, return_counts=True)
    out_edges = {}
    for a, b in e[count[inv] == 1].tolist():
        out_edges.setdefault(a, []).append(b)
    out = []
    while out_edges:
        walk, v = [], next(iter(out_edges))
        while v in out_edges:
            walk.append(v)
            nxt = out_edges[v].pop()
            if not out_edges[v]:
                del out_edges[v]
            v = nxt
        stack, seen = [], {}
        for v in walk:
            if v in seen:
                k = seen[v]
                out.append(stack[k:])
                for u in stack[k:]:
                    del seen[u]
                stack = stack[:k]
            seen[v] = len(stack)
            stack.append(v)
        if stack:
            out.append(stack)
    return out


def genus(f):
    used = np.unique(f)
    links = np.unique(np.sort(edges(f), axis=1), axis=0)
    graph = coo_matrix((np.ones(len(links)), (links[:, 0], links[:, 1])), shape=(f.max() + 1,) * 2)
    _, label = connected_components(graph, directed=False)
    return (2 * len(np.unique(label[used])) - len(loops(f)) - (len(used) - len(links) + len(f))) // 2


def lscm(p, faces):
    """Least-squares conformal coordinates of a surface with no tunnels, two far points pinned. Units are the surface's."""
    a, b, c = p[faces[:, 0]], p[faces[:, 1]], p[faces[:, 2]]
    e1, e2 = b - a, c - a
    x2 = np.maximum(np.linalg.norm(e1, axis=1), 1e-12)
    ex = e1 / x2[:, None]
    x3 = (e2 * ex).sum(1)
    y3 = np.linalg.norm(e2 - x3[:, None] * ex, axis=1)
    root = np.sqrt(np.maximum(x2 * y3, 1e-18))
    wr = np.column_stack([x3 - x2, -x3, x2]) / root[:, None]
    wi = np.column_stack([y3, -y3, np.zeros_like(y3)]) / root[:, None]
    n, m = len(p), len(faces)
    rows = np.repeat(np.arange(m), 3)
    cols = faces.ravel()
    mr = coo_matrix((wr.ravel(), (rows, cols)), shape=(m, n)).tocsr()
    mi = coo_matrix((wi.ravel(), (rows, cols)), shape=(m, n)).tocsr()
    big = bmat([[mr, -mi], [mi, mr]]).tocsc()
    first = np.argmax(np.linalg.norm(p - p.mean(0), axis=1))
    second = np.argmax(np.linalg.norm(p - p[first], axis=1))
    fixed = np.zeros(2 * n, bool)
    values = np.zeros(2 * n)
    for k, u in ((first, 0.), (second, np.linalg.norm(p[second] - p[first]))):
        fixed[k], fixed[n + k] = True, True
        values[k] = u
    free = ~fixed
    a_free = big[:, free]
    values[free] = spsolve((a_free.T @ a_free).tocsc(), a_free.T @ (-big[:, fixed] @ values[fixed]))
    return np.column_stack([values[:n], values[n:]])


def signed_areas(uv, faces):
    t = uv[faces]
    return (t[:, 1, 0] - t[:, 0, 0]) * (t[:, 2, 1] - t[:, 0, 1]) - (t[:, 2, 0] - t[:, 0, 0]) * (t[:, 1, 1] - t[:, 0, 1])


def untangle(uv, faces):
    """Folded slivers smoothed open: each point of a fold moves to its neighbours' middle until none folds."""
    links = np.unique(np.sort(edges(faces), axis=1), axis=0)
    n = len(uv)
    graph = coo_matrix((np.ones(2 * len(links)), (np.r_[links[:, 0], links[:, 1]], np.r_[links[:, 1], links[:, 0]])),
                       shape=(n, n)).tocsr()
    degree = np.asarray(graph.sum(1)).ravel()
    for _ in range(120):
        bad = signed_areas(uv, faces) <= 0
        if not bad.any():
            return uv
        move = np.zeros(n, bool)
        move[np.unique(faces[bad])] = True
        move |= np.asarray(graph[move].sum(0)).ravel() > 0
        uv[move] = (graph @ uv)[move] / degree[move, None]
    return None


def cross2(a, b):
    return a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]


def crosses(uv, faces):
    """Whether a chart's border crosses itself. With no triangle turned over, one that does not lies over itself nowhere."""
    rim = np.array([(a, b) for loop in loops(faces) for a, b in zip(loop, loop[1:] + loop[:1])])
    if not len(rim):
        # A closed blob has no border to open along.
        return True
    a, b = uv[rim[:, 0]], uv[rim[:, 1]]
    along = b - a
    for start in range(0, len(rim), 256):
        a0, d0 = a[start:start + 256, None], along[start:start + 256, None]
        apart = cross2(d0, a[None] - a0) * cross2(d0, b[None] - a0) < 0
        astride = cross2(along[None], a0 - a[None]) * cross2(along[None], a0 + d0 - a[None]) < 0
        if (apart & astride).any():
            return True
    return False


def flatten(p, f):
    """A chart's per-corner coordinates in surface units, or None where it has a tunnel, folds or strays too far."""
    verts, inv = np.unique(f, return_inverse=True)
    local = inv.reshape(-1, 3)
    q = p[verts].astype('f8')
    surface = np.linalg.norm(np.cross(q[local[:, 1]] - q[local[:, 0]], q[local[:, 2]] - q[local[:, 0]]), axis=1)
    if len(f) == 1:
        # One triangle lies flat as it is.
        a, b, c = q[local[0]]
        x = np.linalg.norm(b - a)
        along = (c - a) @ (b - a) / max(x, 1e-12)
        return np.array([[[0, 0], [x, 0], [along, np.sqrt(max(np.dot(c - a, c - a) - along * along, 1e-18))]]])
    if genus(local) != 0:
        return refuse('tunnel')
    uv = lscm(q, local)
    if not np.isfinite(uv).all():
        return refuse('solve')
    if np.sum(signed_areas(uv, local)) < 0:
        uv[:, 1] *= -1
    uv = untangle(uv, local)
    if uv is None:
        return refuse('fold')
    area = signed_areas(uv, local)
    uv *= np.sqrt(surface.sum() / area.sum())
    stray = np.abs(np.log2(np.maximum(area * surface.sum() / area.sum(), 1e-18) / np.maximum(surface, 1e-18)))
    if np.average(stray, weights=surface) > MEAN_STRAY or np.percentile(stray, 98) > WORST_STRAY:
        return refuse('stray')
    # The solve can lay a small chart out along a line, which the stray cannot see: it is then far wider than its skin.
    if np.ptp(uv, axis=0).max() > 2.5 * np.linalg.norm(np.ptp(q, axis=0)):
        return refuse('line')
    if crosses(uv, local):
        return refuse('overlap')
    return uv[local]


REFUSED = {}


def refuse(why):
    REFUSED[why] = REFUSED.get(why, 0) + 1
    return None


def pieces(graph, ids):
    count, label = connected_components(graph[ids][:, ids], directed=False)
    return [ids[label == k] for k in range(count)]


def charts(p, f, zone):
    """Faces in charts that flatten well. A chart keeps to one zone."""
    graph = connectivity(p, f)
    todo = [part for ids in partition(graph, max(1, len(f) // START_FACES)) for z in np.unique(zone[ids])
            for part in pieces(graph, ids[zone[ids] == z])]
    done = {}
    while todo:
        ids = todo.pop()
        uv = flatten(p, f[ids])
        if uv is not None:
            done[len(done)] = (ids, uv)
            continue
        halves = partition(graph[ids][:, ids], 2)
        if len(halves) < 2:
            halves = np.array_split(np.arange(len(ids)), 2)
        todo.extend(part for half in halves for part in pieces(graph, ids[half]))
    print(f'unwrap: {len(done)} charts before merging; refused for {REFUSED}', flush=True)
    owner = np.zeros(len(f), int)
    for k, (ids, _) in done.items():
        owner[ids] = k
    pairs = graph.tocoo()
    centre = p[f].mean(1)
    length = np.linalg.norm(centre[pairs.row] - centre[pairs.col], axis=1)
    shared = {}
    for x, y, w in zip(owner[pairs.row].tolist(), owner[pairs.col].tolist(), length.tolist()):
        if x < y:
            shared[x, y] = shared.get((x, y), 0) + w
    refused = set()
    tried = 0
    while True:
        open_pairs = [(w, key) for key, w in shared.items() if key not in refused]
        if not open_pairs:
            break
        _, (x, y) = max(open_pairs)
        ids = np.concatenate([done[x][0], done[y][0]])
        uv = flatten(p, f[ids]) if zone[done[x][0][0]] == zone[done[y][0][0]] else None
        tried += 1
        if tried % 200 == 0:
            print(f'unwrap: {tried} merges tried, {len(done)} charts', flush=True)
        if uv is None:
            refused.add((x, y))
            continue
        done[x] = (ids, uv)
        del done[y]
        for key in [key for key in shared if y in key or x in key]:
            w = shared.pop(key)
            other = key[0] if key[1] in (x, y) else key[1]
            if other not in (x, y):
                pair = (min(x, other), max(x, other))
                shared[pair] = shared.get(pair, 0) + w
        # A chart refused once stays refused as it grows: retrying every neighbour after each merge costs minutes.
        refused = {key for key in refused if y not in key}
    print(f'unwrap: {len(done)} charts after {tried} merges tried; refused for {REFUSED}', flush=True)
    return list(done.values())


def turned(uv, radians):
    c, s = np.cos(radians), np.sin(radians)
    return uv @ np.array([[c, s], [-s, c]])


def upright(p, corners, uv):
    """The chart turned so the animal's up is the picture's up; one with no up of its own is turned to its least box."""
    q = p[corners].astype('f8')
    e1, e2 = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
    normal = np.cross(e1, e2)
    size = np.maximum(np.linalg.norm(normal, axis=1), 1e-18)
    normal /= size[:, None]
    up = np.array([0., 1, 0]) - normal * normal[:, 1:2]
    # Up as each face's two edges make it, carried to the picture by the same two edges there.
    g11, g12, g22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1)
    b1, b2 = (up * e1).sum(1), (up * e2).sum(1)
    det = np.maximum(g11 * g22 - g12 * g12, 1e-24)
    a1, a2 = (g22 * b1 - g12 * b2) / det, (g11 * b2 - g12 * b1) / det
    drawn = a1[:, None] * (uv[:, 1] - uv[:, 0]) + a2[:, None] * (uv[:, 2] - uv[:, 0])
    total = (drawn * size[:, None]).sum(0)
    if np.linalg.norm(total) > .35 * (np.linalg.norm(drawn, axis=1) * size).sum():
        out = turned(uv.reshape(-1, 2), np.pi / 2 - np.arctan2(total[1], total[0]))
    else:
        best = None
        for degrees in range(0, 180, 2):
            trial = turned(uv.reshape(-1, 2), np.radians(degrees))
            box = np.ptp(trial, axis=0).prod()
            if best is None or box < best[0]:
                best = box, trial
        out = best[1]
    # Rows run down the picture: up is its first row, and the chart reads from outside as the skin does.
    out[:, 1] = out[:, 1].max() - out[:, 1]
    return (out - out.min(0)).reshape(-1, 3, 2)


def quarter_turns(uv):
    """The chart in its four quarter turns, each moved to start at the origin."""
    out = []
    for k in range(4):
        uv = np.column_stack([-uv[:, 1], uv[:, 0]]) if k else uv
        out.append(uv - uv.min(0))
    return out


def footprint(uv, padding):
    """The 4-pixel blocks a chart in pixels covers, and those grown by the padding, with the chart shifted to fit."""
    margin = -(-padding // 4)
    q = uv + 4 * margin
    size = np.ceil(q.max(0) / 4).astype(int) + margin + 1
    image = Image.new('1', (int(size[0]), int(size[1])), 0)
    draw = ImageDraw.Draw(image)
    for t in q.reshape(-1, 3, 2) / 4:
        draw.polygon([tuple(c) for c in t], fill=1, outline=1)
    own = np.asarray(image, bool)
    return binary_dilation(own, np.ones((3, 3), bool), iterations=margin), own, q


def place(tiles, density, side, padding):
    """Each chart, largest first, where it fits lowest and leftmost of the free blocks, or None when one does not fit."""
    blocks = side // 4
    taken = np.zeros((blocks, blocks), bool)
    spots = {}
    for k in sorted(range(len(tiles)), key=lambda k: -np.ptp(tiles[k][1].reshape(-1, 2), axis=0).prod()):
        best = None
        for uv in quarter_turns(tiles[k][1].reshape(-1, 2) * density):
            mask, own, q = footprint(uv, padding)
            h, w = mask.shape
            if h > blocks or w > blocks:
                continue
            # A chart grown by the padding may not touch the blocks another covers: the gap is kept once, not twice.
            clash = fftconvolve(taken.astype('f4'), mask[::-1, ::-1].astype('f4'), mode='valid')
            free = np.argwhere(clash < .5)
            if not len(free):
                continue
            # The spot that keeps the used corner square, then lowest, then leftmost.
            reach = np.maximum(free[:, 0] + h, free[:, 1] + w)
            pick = np.lexsort((free[:, 1], free[:, 0], reach))[0]
            score = (reach[pick], free[pick, 0], free[pick, 1])
            if best is None or score < best[0]:
                best = score, free[pick], own, q
        if best is None:
            return None
        _, (y, x), own, q = best
        taken[y:y + own.shape[0], x:x + own.shape[1]] |= own
        spots[k] = q + 4 * np.array([x, y])
    return spots


def pack(tiles, side, padding):
    """Places the charts, as large as they fit, on 4-pixel blocks. Returns per-corner coordinates and the density."""
    total = sum(np.abs(signed_areas(uv.reshape(-1, 2), np.arange(uv.size // 2).reshape(-1, 3))).sum() / 2
                for _, uv in tiles)
    lo, hi, best = .4 * side / np.sqrt(total), side / np.sqrt(total), None
    for _ in range(9):
        density = (lo + hi) / 2
        spots = place(tiles, density, side, padding)
        if spots is None:
            hi = density
        else:
            lo, best = density, spots
        print(f'unwrap: {density:.1f} texels a metre {"fit" if spots else "do not fit"}', flush=True)
    result = np.zeros((sum(len(ids) for ids, _ in tiles), 3, 2))
    for k, (ids, _) in enumerate(tiles):
        result[ids] = best[k].reshape(-1, 3, 2) / side
    return result, lo


def settle(uv):
    """A chart on the pack's 16-bit grid with no triangle under SLIVER: a smaller one can turn over when the pack rounds.

    A triangle too small takes the one move of one corner, up to a texel, that leaves the most triangles large enough.
    Returns None where some stay too small.
    """
    points, inverse = np.unique(uv.reshape(-1, 2), axis=0, return_inverse=True)
    tri = inverse.reshape(-1, 3)
    grid = np.rint(points * 65535).astype(np.int64)
    sign = np.sign(cross2(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]))
    least = SLIVER * 65535 ** 2
    order = np.argsort(tri.ravel(), kind='stable')
    starts = np.searchsorted(tri.ravel()[order], np.arange(len(points) + 1))
    at = [order[starts[v]:starts[v + 1]] // 3 for v in range(len(points))]

    def size(ids):
        t = grid[tri[ids]]
        return cross2(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]) * sign[ids]

    for _ in range(8):
        small = np.flatnonzero(size(np.arange(len(tri))) < least)
        if not len(small):
            return (grid[tri] / 65535).astype(np.float32)
        for face in small:
            if size(np.array([face]))[0] >= least:
                continue
            best = None
            for v in tri[face]:
                home = grid[v].copy()
                before = np.count_nonzero(size(at[v]) >= least)
                for step in (2, 4, 8, 16, 32):
                    for shift in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)):
                        grid[v] = home + np.array(shift) * step
                        sizes = size(at[v])
                        score = (np.count_nonzero(sizes >= least) - before, min(least, sizes.min()), -step)
                        if best is None or score > best[0]:
                            best = score, v, grid[v].copy()
                grid[v] = home
            grid[best[1]] = best[2]
    return None


def apart(uv, charts, side):
    """Whether no two charts share a texel."""
    import cv2
    taken = np.zeros((side, side), 'u1')
    for ids in charts:
        low = np.floor(uv[ids].reshape(-1, 2).min(0) * side).astype(int) - 1
        size = np.ceil(np.ptp(uv[ids].reshape(-1, 2), axis=0) * side).astype(int) + 3
        own = np.zeros((int(size[1]), int(size[0])), 'u1')
        for triangle in np.rint((uv[ids] * side - low) * 16).astype('i4'):
            cv2.fillConvexPoly(own, triangle, 1, shift=4)
        y0, x0 = max(low[1], 0), max(low[0], 0)
        window = taken[y0:low[1] + own.shape[0], x0:low[0] + own.shape[1]]
        own = own[y0 - low[1]:y0 - low[1] + window.shape[0], x0 - low[0]:x0 - low[0] + window.shape[1]]
        if (window & own).any():
            return False
        window |= own
    return True


def layout(p, f, made, zone, worth, side=2048, padding=4):
    """Per-corner coordinates in 0..1 (image rows down), the texels a metre of a zone worth 1, and each chart's faces.

    `made` is what charts() gave, `zone` each face's zone and `worth` each zone's texels for its size, against the rest.
    """
    tiles = [(ids, upright(p, f[ids], uv) * worth[zone[ids[0]]]) for ids, uv in made]
    uv, density = pack(tiles, side, padding)
    for ids, _ in tiles:
        settled = settle(uv[ids])
        if settled is None:
            raise ValueError('A chart keeps a triangle too small for the pack')
        uv[ids] = settled
    charts = [ids for ids, _ in tiles]
    if not apart(uv, charts, side):
        raise ValueError('Two charts share a texel')
    area = np.abs(signed_areas(uv.reshape(-1, 2), np.arange(3 * len(f)).reshape(-1, 3)))
    print(f'unwrap: {len(tiles)} charts at {density:.0f} texels a metre cover {area.sum() / 2:.1%} of the atlas; '
          f'the smallest triangle is {area.min() / 2 * side * side:.2f} texels', flush=True)
    return uv.astype('f4'), density, charts
