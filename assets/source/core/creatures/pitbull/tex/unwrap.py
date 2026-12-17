"""Open the skin along anatomical seams, lay out its islands and export the game body."""

import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

from atlas_glb import write
from atlas_relax import relax, sleeve

HERE = Path(__file__).resolve().parent
WORK = HERE.parents[5] / 'var/pitbull'
TURTLE = HERE.parent.parent / 'carbonemys/tex'
sys.path.insert(0, str(TURTLE))
spec = importlib.util.spec_from_file_location('turtle_unwrap', TURTLE / 'unwrap.py')
turtle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(turtle)
sys.path.append(str(HERE.parent))
from landmarks import raw

SIZE = 2048
BORDER = 8


def graph(n, a, b, cost=None):
    if cost is None:
        cost = np.ones(len(a))
    return coo_matrix((np.tile(cost, 2), (np.r_[a, b], np.r_[b, a])), shape=(n, n)).tocsr()


def tag_skin(surface):
    tri, pos, labels = surface['tri'], surface['pos'], surface['role'].astype('U32')
    # Keep the diagonal made by the glTF writer out of the seam network.
    polygon = surface['polygon']
    center = pos[tri].mean(axis=1)
    center = np.column_stack([np.bincount(polygon, weights=c)[polygon] for c in center.T]) / np.bincount(polygon)[polygon, None]
    x, y, z = center.T
    coat = labels == 'coat'
    # The four upper seams climb the outside of the arm and drop into its axillary fold.
    for name, cx, cy, height in [('fore_l', .120, -.176, .252), ('fore_r', -.055, -.254, .252),
                                 ('hind_l', .130, .245, .295), ('hind_r', -.067, .205, .295)]:
        side = np.sign(cx)
        limb = ((x - .025) * side > 0) & ((y < 0) == name.startswith('fore'))
        fold = height + .44 * side * (x - cx) - 3. * (y - cy) ** 2
        local = (abs(y - cy) < .105) | (z < .18)
        labels[coat & limb & local & (z < fold)] = name
    labels[coat & (z < .013)] = 'sole'
    # The atlas breaks at the skin fold beneath the collar.
    head = coat & ((x - .10925) * .32718 - (y + .28064) * .80190 + (z - .44567) * .5 > 0)
    labels[head] = 'head'
    for side in ('l', 'r'):
        name = 'ear_' + side
        if name in surface:
            weight = surface[name][tri].mean(axis=1)
            mean = np.bincount(polygon, weights=weight)[polygon] / np.bincount(polygon)[polygon]
            labels[head & (mean > .37)] = name
    # The tail emerges just behind the rump, then curls to the dog's left.
    tail = coat & (y > .265) & (z > .25) & (x > .004) & (y + .46 * x > .351)
    tail_ids = np.flatnonzero(tail)
    n, shells = connected_components(turtle.graph(pos, tri[tail_ids]))
    distal = np.argmax(y[tail_ids])
    labels[tail_ids[shells == shells[distal]]] = 'tail'
    return labels


def edge_map(tri):
    corners = np.arange(tri.size).reshape(-1, 3)
    ends = np.sort(np.stack([tri, np.roll(tri, -1, axis=1)], axis=-1).reshape(-1, 2), axis=1)
    keys, inverse, count = np.unique(ends, axis=0, return_inverse=True, return_counts=True)
    order = np.argsort(inverse.ravel(), kind='stable')
    starts = np.r_[0, np.cumsum(count)[:-1]]
    two = np.where(count == 2)[0]
    return keys, count, two, order[starts[two]], order[starts[two] + 1]


def cut(tri, labels, seams):
    edges, _, adjacent, a, b = edge_map(tri)
    keep = labels[a // 3] == labels[b // 3]
    if seams:
        keep &= np.array([tuple(e) not in seams for e in edges[adjacent]])
    a, b = a[keep], b[keep]
    next_a, next_b = a // 3 * 3 + (a + 1) % 3, b // 3 * 3 + (b + 1) % 3
    reverse = tri.ravel()[a] != tri.ravel()[b]
    partners = np.where(reverse, next_b, b)
    others = np.where(reverse, b, next_b)
    _, index = connected_components(graph(tri.size, np.r_[a, next_a], np.r_[partners, others]))
    _, part = connected_components(graph(len(tri), a // 3, b // 3))
    remap = np.zeros(index.max() + 1, int)
    remap[index] = tri.ravel()
    for key in np.unique(part):
        ids = np.flatnonzero(part == key)
        verts, faces = np.unique(index.reshape(-1, 3)[ids], return_inverse=True)
        yield ids, remap[verts], faces.reshape(-1, 3)


def hidden_side(pos, faces, label):
    v = pos[faces]
    n = np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0])
    normal = np.zeros_like(pos)
    for column in faces.T:
        np.add.at(normal, column, n)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-20)
    x, y, z = pos.T
    nx, ny, nz = normal.T
    if label.startswith(('fore_', 'hind_')):
        return 10 * (1 + nx * (1 if label.endswith('_l') else -1)) ** 2
    if label == 'coat':
        trunk = 2 * np.abs(x / .08) + 15 * (nz + 1) ** 2 + np.maximum(z - .38, 0) * 80
        inner_leg = 10 * (1 + nx * np.sign(x)) ** 2
        below = np.clip((.29 - z) / .045, 0, 1)
        return trunk * (1 - below) + inner_leg * below
    if label == 'head' or label.startswith('ear'):
        px, py, pz = raw(pos).T
        anterior = np.clip((pz - .30) / .07, 0, 1)
        medial = np.exp(-((px + .214) / .065) ** 2)
        return 3 * np.maximum(0, nz + .3) + 8 * np.maximum(0, nx - ny + .3) + 20 * anterior * medial
    if label.startswith('eye'):
        return 6 * np.maximum(0, nx - ny + .3)
    return 3 * (nz + 1) ** 2


def facial_opening(pos):
    x, y, z = raw(pos).mean(axis=0)
    return z > .34 and (y < .565 or .60 < y < .67)


def close_openings(pos, faces):
    # Virtual faces let the eyes and lips remain holes in a single continuous face chart.
    edges, counts, *_ = edge_map(faces)
    boundary = edges[counts == 1]
    _, group = connected_components(graph(len(pos), *boundary.T))
    points = list(pos)
    extra = []
    directed = {(u, v) for t in faces for u, v in zip(t, np.roll(t, -1))}
    for k in np.unique(group[boundary[:, 0]]):
        vertices = np.flatnonzero(group == k)
        if not facial_opening(pos[vertices]):
            continue
        rim = pos[vertices]
        centre = rim.mean(axis=0)
        # A recessed cap stays away from the nearly touching lip edges.
        plane = np.linalg.svd(rim - centre, full_matrices=False)[2][-1]
        centre = centre + plane * min(.008, np.mean(np.ptp(rim, axis=0)) * .25)
        index = len(points)
        points.append(centre)
        for a, b in boundary[group[boundary[:, 0]] == k]:
            extra.append((b, a, index) if (a, b) in directed else (a, b, index))
    if not extra:
        return pos, faces
    return np.asarray(points), np.vstack([faces, extra])


def shortest_seams(pos, tri, label, diagonal):
    edges, count, *_ = edge_map(tri)
    boundary = edges[count == 1]
    n = len(pos)
    a, b = edges.T
    cost = 1 + hidden_side(pos, tri, label)
    length = np.linalg.norm(pos[a] - pos[b], axis=1)
    weights = length * (cost[a] + cost[b]) / 2
    weights *= np.array([50 if tuple(e) in diagonal else 1 for e in edges])
    adj = graph(n, a, b, weights)
    loops = []
    if len(boundary):
        _, groups = connected_components(graph(n, *boundary.T))
        for k in np.unique(groups[boundary[:, 0]]):
            loops.append(np.flatnonzero(groups == k))
        if label == 'head' and n > 500:
            loops = [ring for ring in loops if not facial_opening(pos[ring])]
        loops.sort(key=len, reverse=True)
    forced = []
    if label == 'head' and n > 500:
        chin = raw(pos) - np.array([-.215, .501, .373])
        forced.append(np.argmin(np.linalg.norm(chin, axis=1)))
    if label == 'coat' and n > 1000:
        for point in ((0, -.11, .24), (0, 0, .27), (0, .11, .32)):
            forced.append(np.argmin(np.linalg.norm(pos - point, axis=1)))
    if len(loops) == 1 and label == 'tail':
        forced.append(np.argmax(pos[:, 0] + pos[:, 1]))
    if len(loops) == 1 and label.startswith('ear'):
        far = dijkstra(adj, indices=loops[0], min_only=True)
        forced.append(np.argmax(far / cost))
    if not loops:
        # Place the seam of a closed accessory on its hidden pole-to-pole meridian.
        q = pos - pos.mean(axis=0)
        direction = np.linalg.svd(q, full_matrices=False)[2][0]
        u = q @ direction
        loops.append(np.array([np.argmin(u)]))
        forced.append(np.argmax(u))

    sets = loops + [np.array([v]) for v in forced]
    tree = set(sets.pop(0).tolist())
    seams = set()
    while sets:
        dist, pred, _ = dijkstra(adj, indices=list(tree), min_only=True, return_predecessors=True)
        best = np.argmin([dist[v].min() for v in sets])
        target = sets.pop(best)
        k = target[np.argmin(dist[target])]
        while k not in tree:
            previous = pred[k]
            seams.add(tuple(sorted((k, previous))))
            tree.add(k)
            k = previous
        tree.update(target.tolist())
    return seams


def skin_disks(surface):
    tri, pos = surface['tri'], surface['pos']
    labels = tag_skin(surface)
    seams = {tuple(sorted(v)) for v in surface['seam']}
    edges, _, shared, a, b = edge_map(tri)
    diagonal = {tuple(e) for e in edges[shared][surface['polygon'][a // 3] == surface['polygon'][b // 3]]}
    for ids, verts, faces in cut(tri, labels, seams):
        lookup = {v: i for i, v in enumerate(verts)}
        local_diag = {tuple(sorted((lookup[a], lookup[b]))) for a, b in diagonal if a in lookup and b in lookup}
        extra = shortest_seams(pos[verts], faces, labels[ids[0]], local_diag)
        seams.update(tuple(sorted((verts[a], verts[b]))) for a, b in extra)
    for ids, verts, faces in cut(tri, labels, seams):
        label = labels[ids[0]]
        patch = pos[verts]
        if label == 'head' and len(patch) > 500:
            patch, faces = close_openings(patch, faces)
        loop = turtle.boundary(faces)
        if loop is not None:
            yield ids, patch, faces, loop, label
        else:
            # Handles and pinched accessories need a second disk around the back.
            print('Additional cuts', label, len(ids), flush=True)
            todo = [np.arange(len(ids))]
            while todo:
                sub = todo.pop()
                keep, local = np.unique(faces[sub], return_inverse=True)
                local = local.reshape(-1, 3)
                loop = turtle.boundary(local)
                if loop is not None:
                    yield ids[sub], pos[verts[keep]], local, loop, label
                    continue
                adj = turtle.graph(pos[verts], faces[sub])
                first = np.argmax(dijkstra(adj, indices=0))
                dist = dijkstra(adj, indices=first)
                take = dist < dijkstra(adj, indices=np.argmax(dist))
                if not take.any() or take.all():
                    raise ValueError(f'Cannot split {label} ({len(sub)} faces)')
                todo.extend((sub[take], sub[~take]))


def snap_positive(uv, tri):
    # The convex rim can fall on one grid line beside an inner ankle.
    grid = np.empty((tri.max() + 1, 2), 'i8')
    grid[tri] = np.rint(uv * 65535).astype('i8')
    def signed(indices):
        p = grid[tri[indices]]
        return turtle.cross2(p[..., 1, :] - p[..., 0, :], p[..., 2, :] - p[..., 0, :])
    for _ in range(80):
        bad = np.flatnonzero(signed(slice(None)) <= 0)
        if not len(bad):
            return (grid[tri] / 65535).astype('f4')
        for face in bad:
            if signed(face) > 0:
                continue
            best = None
            for v in tri[face]:
                nearby = np.flatnonzero((tri == v).any(axis=1))
                before = grid[v].copy()
                saved = np.count_nonzero(signed(nearby) > 0)
                for step in (1, 2, 4, 8, 16):
                    for dx, dy in ((1,0),(-1,0),(0,1),(0,-1),(1,1),(-1,1),(1,-1),(-1,-1)):
                        at = before + np.array([dx, dy]) * step
                        grid[v] = at
                        values = signed(nearby)
                        merit = (np.count_nonzero(values > 0) - saved, min(1, values.min()), -np.linalg.norm(at-before))
                        if best is None or merit > best[0]:
                            best = merit, v, at
                grid[v] = before
            grid[best[1]] = best[2]
    raise ValueError('A UV triangle stays folded on the 16-bit grid')


def layout(surface):
    tiles = []
    for ids, pos, tri, loop, label in skin_disks(surface):
        rect, uv = turtle.parameterize(pos.astype('f8'), tri, loop)
        if label.startswith(('fore_', 'hind_')):
            straight = sleeve(pos.astype('f8'), tri, loop)
            if straight is not None:
                uv = straight
        # A single winding lets the engine merge tangent frames at every shared UV.
        if np.sum(turtle.cross2(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0])) < 0:
            uv[:, :, 1] = 1 - uv[:, :, 1]
        density = 1.5 if label == 'head' or label.startswith(('eye', 'ear', 'gum', 'tongue', 'teeth')) else 1
        tiles.append((ids, rect * density, uv, label, pos, tri, loop))
    weights = np.array([np.prod(t[1]) for t in tiles])
    # Subdivide the atlas by surface area, keeping every child's shape close to its island.
    boxes = {}

    def fill(ids, x, y, w, h):
        if len(ids) == 1:
            boxes[ids[0]] = (x, y, w, h)
            return
        ids = sorted(ids, key=lambda i: -weights[i])
        # Isolate a large tile; collect the smaller ones into a strip down its side.
        shares = weights[ids].cumsum() / weights[ids].sum()
        axis = w >= h
        length = w if axis else h
        k = np.argmin(np.abs(shares[:-1] - .5)) + 1
        split = np.clip(round(length * shares[k - 1]), 1, length - 1)
        if axis:
            fill(ids[:k], x, y, split, h)
            fill(ids[k:], x + split, y, w - split, h)
        else:
            fill(ids[:k], x, y, w, split)
            fill(ids[k:], x, y + split, w, h - split)

    # Solve the padded rectangle areas so a square centimetre keeps its allotted density.
    real = weights.copy()
    for _ in range(30):
        fill(list(range(len(tiles))), 0, 0, SIZE, SIZE)
        net = np.array([max(1, boxes[i][2] - 2 * BORDER) * max(1, boxes[i][3] - 2 * BORDER) for i in range(len(tiles))])
        ratio = real / real.sum() / (net / net.sum())
        if np.max(abs(np.log(ratio))) < .05:
            break
        weights *= np.clip(np.sqrt(ratio), .8, 1.25)
        weights /= weights.sum()
    out = np.zeros((*surface['tri'].shape, 2), 'f4')
    head = np.zeros(len(out), bool)
    for i, (ids, rect, uv, label, pos, tri, loop) in enumerate(tiles):
        x, y, w, h = boxes[i]
        if min(w, h) <= 2 * BORDER:
            raise ValueError(f'Atlas cell too small for eight-pixel gutter: {label} {w}x{h}')
        rotate = w < h
        if label.startswith(('fore_', 'hind_')):
            # Match the two atlas dimensions to stretch across and along each leg.
            xyz = pos[tri]
            a, b = xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]
            n = np.cross(a, b)
            area = np.linalg.norm(n, axis=1)
            grad = np.stack([np.cross(b, n), np.cross(n, a)], axis=1) / area[:, None, None] ** 2
            du = uv[:, 1:] - uv[:, :1]
            derivative = np.einsum('tji,tjk->tik', du, grad)
            cost = (derivative ** 2 * area[:, None, None]).sum(axis=(0, 2))
            rotate = (w > h) == (cost[0] > cost[1])
        if rotate:
            uv = np.stack([1 - uv[..., 1], uv[..., 0]], axis=2)
        uv = (np.array([x, y]) + BORDER + uv * (np.array([w, h]) - 2 * BORDER)) / SIZE
        density = 1.
        if label == 'head':
            depth = raw(pos[tri].mean(axis=1))[:, 2]
            density += .12 * np.clip((depth - .31) / .08, 0, 1)
        uv = relax(pos, tri, loop, uv, density)
        out[ids] = snap_positive(uv, tri)[:len(ids)]
        head[ids] = label == 'head'
    precise = out.astype('f8')
    area = turtle.cross2(precise[:, 1] - precise[:, 0], precise[:, 2] - precise[:, 0]) * .5
    if np.any(area <= 0):
        raise ValueError(f'Folded UVs at {np.flatnonzero(area <= 0)[:16]} ({area.min():g})')
    p = surface['pos'][surface['tri']]
    skin = .5 * np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)
    labels = tag_skin(surface)
    trunk = labels == 'coat'
    stats = dict(islands=len(tiles), coverage=float(area.sum()),
                 head_px_m=float(SIZE * np.sqrt(area[head].sum() / skin[head].sum())),
                 torso_px_m=float(SIZE * np.sqrt(area[trunk].sum() / skin[trunk].sum())),
                 border_pixels=BORDER, triangles=len(p), welded_vertices=len(surface['pos']))
    raw_center = raw(p.mean(axis=1))
    for name, front in (('face', .36), ('muzzle', .40)):
        use = head & (raw_center[:, 2] > front) & (raw_center[:, 1] > .52)
        stats[name + '_px_m'] = float(SIZE * np.sqrt(area[use].sum() / skin[use].sum()))
    leg = np.char.startswith(labels, 'fore_') | np.char.startswith(labels, 'hind_')
    leg &= p.mean(axis=1)[:, 2] < .20
    a, b = p[leg, 1] - p[leg, 0], p[leg, 2] - p[leg, 0]
    n = np.cross(a, b)
    grad = np.stack([np.cross(b, n), np.cross(n, a)], axis=1) / (2 * skin[leg, None, None]) ** 2
    differential = np.einsum('tji,tjk->tik', precise[leg, 1:] - precise[leg, :1], grad)
    singular = np.linalg.svd(differential, compute_uv=False)
    stats['lower_leg_px_m_p01_p50'] = np.percentile(SIZE * np.sqrt(singular.prod(axis=1)), [1, 50]).tolist()
    stats['lower_leg_stretch_p90'] = float(np.percentile(singular[:, 0] / singular[:, 1], 90))
    return out, stats


def occupied(uv):
    # Integer edge tests give each shared edge to exactly one adjacent triangle.
    hits = np.zeros((SIZE, SIZE), 'u2')
    for t in np.rint(uv.astype('f8') * 65535).astype('i8') * (2 * SIZE):
        lo = np.maximum(0, t.min(0) // 131070)
        hi = np.minimum(SIZE, t.max(0) // 131070 + 1)
        yy, xx = np.ogrid[lo[1]:hi[1], lo[0]:hi[0]]
        x, y = (2 * xx + 1) * 65535, (2 * yy + 1) * 65535
        inside = np.ones((hi[1] - lo[1], hi[0] - lo[0]), bool)
        for a, b in zip(t, np.roll(t, -1, axis=0)):
            dx, dy = b - a
            signed = dx * (y - a[1]) - dy * (x - a[0])
            inside &= signed >= (0 if dy < 0 or (dy == 0 and dx > 0) else 1)
        hits[lo[1]:hi[1], lo[0]:hi[0]] += inside
    return np.count_nonzero(hits) / hits.size, int(np.count_nonzero(hits > 1))


def blender(step):
    subprocess.run(['blender', '-b', str(WORK / 'retopo.blend'), '--python-exit-code', '1', '--python',
                    str(HERE / 'atlas_mesh.py'), '--', step], check=True)


def main():
    blender('extract')
    uv, stats = layout(np.load(WORK / 'surface.npz'))
    stats['covered_pixels_fraction'], stats['overlapping_pixels'] = occupied(uv)
    if stats['overlapping_pixels']:
        raise ValueError('UV islands overlap after quantisation')
    np.save(WORK / 'corners.npy', uv)
    blender('finish')
    stats['split_vertices'] = write(HERE.parent / 'body.glb', np.load(WORK / 'atlas.npz'))
    (WORK / 'uv.json').write_text(json.dumps(stats, indent=2) + '\n')
    print(stats, flush=True)


if __name__ == '__main__':
    main()
