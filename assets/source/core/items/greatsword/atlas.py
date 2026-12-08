"""Lay one half of the sword out in a square atlas: charts grown by merging while they flatten well, packed by shape on 4-pixel blocks."""
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation
from scipy.signal import fftconvolve
from scipy.sparse import bmat, coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.sparse.linalg import spsolve

from low_atlas import connectivity, partition, snap

# A chart's texels for its surface may stray this far from the atlas's, in octaves: on average, and at its worst 2%.
MEAN_STRAY = .5
WORST_STRAY = 1.8


def edges(f):
    return np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])


def border(f):
    """The border's directed edges, as pairs."""
    e = edges(f)
    _, inv, count = np.unique(np.sort(e, axis=1), axis=0, return_inverse=True, return_counts=True)
    return e[count[inv] == 1]


def loops(f):
    """The border's closed loops, each through a point once: a point the border passes twice splits its loop."""
    out_edges = {}
    for a, b in border(f).tolist():
        out_edges.setdefault(a, []).append(b)
    out = []
    while out_edges:
        start = next(iter(out_edges))
        walk, v = [], start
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
                out.append(np.array(stack[k:]))
                for u in stack[k:]:
                    del seen[u]
                stack = stack[:k]
            seen[v] = len(stack)
            stack.append(v)
        if stack:
            out.append(np.array(stack))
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
    # W for each corner: the opposite edge as a complex number, over the root of twice the area.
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
    rhs = -big[:, fixed] @ values[fixed]
    values[free] = spsolve((a_free.T @ a_free).tocsc(), a_free.T @ rhs)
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
    for _ in range(300):
        bad = signed_areas(uv, faces) <= 0
        if not bad.any():
            return uv
        move = np.zeros(n, bool)
        move[np.unique(faces[bad])] = True
        move |= np.asarray(graph[move].sum(0)).ravel() > 0
        uv[move] = (graph @ uv)[move] / degree[move, None]
    return None


def flatten(p, f):
    """A chart's per-corner coordinates in surface units, or None where it has a tunnel, folds or strays too far."""
    verts, inv = np.unique(f, return_inverse=True)
    local = inv.reshape(-1, 3)
    if len(f) > 1 and genus(local) != 0:
        return None
    q = p[verts]
    uv = lscm(q, local)
    if not np.isfinite(uv).all():
        return None
    if np.sum(signed_areas(uv, local)) < 0:
        uv[:, 1] *= -1
    uv = untangle(uv, local)
    if uv is None:
        return None
    area = signed_areas(uv, local)
    surface = np.linalg.norm(np.cross(q[local[:, 1]] - q[local[:, 0]], q[local[:, 2]] - q[local[:, 0]]), axis=1)
    uv *= np.sqrt(surface.sum() / area.sum())
    stray = np.abs(np.log2(np.maximum(area * surface.sum() / area.sum(), 1e-18) / np.maximum(surface, 1e-18)))
    if np.average(stray, weights=surface) > MEAN_STRAY or np.percentile(stray, 98) > WORST_STRAY:
        return None
    return uv[local]


def pieces(graph, ids):
    count, label = connected_components(graph[ids][:, ids], directed=False)
    return [ids[label == k] for k in range(count)]


def charts(p, f, zone, start=120):
    """Faces in charts that flatten well: small regions merged along their longest shared rims while the result does.

    A chart keeps to one zone: the blade is cut in lengths that fit the square.
    """
    graph = connectivity(p, f)
    todo = [part for ids in partition(graph, start) for z in np.unique(zone[ids])
            for part in pieces(graph, ids[zone[ids] == z])]
    done = {}
    while todo:
        ids = todo.pop()
        uv = flatten(p, f[ids])
        if uv is not None:
            done[len(done)] = (ids, uv)
            continue
        if len(ids) == 1:
            raise ValueError('One face does not flatten')
        halves = partition(graph[ids][:, ids], 2)
        if len(halves) < 2:
            # Faces at no distance from one another leave the partition one part: halve them in order.
            halves = np.array_split(np.arange(len(ids)), 2)
        todo.extend(part for half in halves for part in pieces(graph, ids[half]))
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
    while True:
        open_pairs = [(w, key) for key, w in shared.items() if key not in refused]
        if not open_pairs:
            break
        _, (x, y) = max(open_pairs)
        ids = np.concatenate([done[x][0], done[y][0]])
        uv = flatten(p, f[ids]) if zone[done[x][0][0]] == zone[done[y][0][0]] else None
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
    return list(done.values())


def upright(uv):
    """The coordinates turned so their bounding box is least: charts pack tighter."""
    best = None
    for degrees in range(0, 180, 2):
        r = np.radians(degrees)
        turned = uv @ np.array([[np.cos(r), -np.sin(r)], [np.sin(r), np.cos(r)]])
        box = np.ptp(turned, axis=0)
        if best is None or box.prod() < best[0]:
            best = box.prod(), turned
    return best[1] - best[1].min(0)


def turns(uv):
    """The chart in its four quarter turns, each moved to start at the origin."""
    out = []
    for k in range(4):
        uv = np.column_stack([-uv[:, 1], uv[:, 0]]) if k else uv
        out.append(uv - uv.min(0))
    return out


def footprint(uv, padding):
    """The 4-pixel blocks a chart in pixels covers, grown by half the padding, with the chart shifted to fit."""
    margin = -(-padding // 8)
    q = uv + 4 * margin
    size = np.ceil(q.max(0) / 4).astype(int) + margin + 1
    image = Image.new('1', (int(size[0]), int(size[1])), 0)
    draw = ImageDraw.Draw(image)
    for t in q.reshape(-1, 3, 2) / 4:
        draw.polygon([tuple(c) for c in t], fill=1, outline=1)
    mask = binary_dilation(np.asarray(image, bool), np.ones((3, 3), bool), iterations=margin)
    return mask, q


def place(tiles, density, side, padding):
    """Each chart, largest first, where it fits lowest and leftmost of the free blocks, or None when one does not fit."""
    blocks = side // 4
    taken = np.zeros((blocks, blocks), bool)
    spots = {}
    for k in sorted(range(len(tiles)), key=lambda k: -np.ptp(tiles[k][1].reshape(-1, 2), axis=0).prod()):
        best = None
        for uv in turns(tiles[k][1].reshape(-1, 2) * density):
            mask, q = footprint(uv, padding)
            h, w = mask.shape
            if h > blocks or w > blocks:
                continue
            clash = fftconvolve(taken.astype('f4'), mask[::-1, ::-1].astype('f4'), mode='valid')
            free = np.argwhere(clash < .5)
            if not len(free):
                continue
            # The spot that keeps the used corner square, then lowest, then leftmost.
            reach = np.maximum(free[:, 0] + h, free[:, 1] + w)
            pick = np.lexsort((free[:, 1], free[:, 0], reach))[0]
            score = (reach[pick], free[pick, 0], free[pick, 1])
            if best is None or score < best[0]:
                best = score, free[pick], mask, q
        if best is None:
            return None
        _, (y, x), mask, q = best
        taken[y:y + mask.shape[0], x:x + mask.shape[1]] |= mask
        spots[k] = q + 4 * np.array([x, y])
    return spots


def pack(tiles, side, padding):
    """Places the charts, as large as they fit, on 4-pixel blocks. Returns per-corner coordinates and the density."""
    total = sum(np.abs(signed_areas(uv.reshape(-1, 2), np.arange(uv.size // 2).reshape(-1, 3))).sum() / 2
                for _, uv in tiles)
    lo, hi, best = .3 * side / np.sqrt(total), side / np.sqrt(total), None
    for _ in range(12):
        density = (lo + hi) / 2
        spots = place(tiles, density, side, padding)
        if spots is None:
            hi = density
        else:
            lo, best = density, spots
    result = np.zeros((sum(len(ids) for ids, _ in tiles), 3, 2))
    for k, (ids, _) in enumerate(tiles):
        result[ids] = best[k].reshape(-1, 3, 2) / side
    return result, lo


def unwrap(p, f, zone, side=2048, padding=8):
    """Per-corner coordinates in 0..1 for the half (image rows down), the texels a unit, and each chart's faces."""
    tiles = [(ids, upright(uv.reshape(-1, 2)).reshape(-1, 3, 2)) for ids, uv in charts(p, f, zone)]
    uv, density = pack(tiles, side, padding)
    for ids, _ in tiles:
        snapped = snap(uv[ids])
        if snapped is None:
            raise ValueError('A chart folds at the pack precision')
        uv[ids] = snapped
    cover = np.abs(signed_areas(uv.reshape(-1, 2), np.arange(3 * len(f)).reshape(-1, 3))).sum() / 2
    print(f'{len(tiles)} charts at {density:.0f} texels a metre cover {cover:.1%} of the atlas', flush=True)
    return uv, density, [ids for ids, _ in tiles]
