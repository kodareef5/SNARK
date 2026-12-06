"""Give a landmarked detail area more pixels and relax its existing chart seams."""

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve


def conform(points, tri, original):
    n = len(points)
    a, b, c = points[tri].transpose(1, 0, 2)
    ab, ac = b - a, c - a
    length = np.linalg.norm(ab, axis=1)
    x = np.einsum('ij,ij->i', ab, ac) / length
    y = np.linalg.norm(np.cross(ab, ac), axis=1) / length
    factor = (1 / np.sqrt(length * y))[:, None]
    wx = np.column_stack([-y, y, np.zeros_like(y)]) * factor
    wy = np.column_stack([x - length, -x, length]) * factor
    row = np.broadcast_to(np.arange(len(tri))[:, None], tri.shape)
    rows = np.concatenate([row, row, row + len(tri), row + len(tri)]).ravel()
    cols = np.concatenate([tri, tri + n, tri, tri + n]).ravel()
    values = np.concatenate([wx, -wy, wy, wx]).ravel()
    equations = coo_matrix((values, (rows, cols)), shape=(len(tri) * 2, n * 2)).tocsr()
    lo, hi = np.argmin(points[:, 1]), np.argmax(points[:, 1])
    fixed = [lo, hi, lo + n, hi + n]
    free = np.ones(n * 2, bool)
    free[fixed] = False
    out = np.zeros(n * 2)
    out[hi] = np.linalg.norm(points[lo] - points[hi])
    matrix = equations[:, free]
    out[free] = spsolve(matrix.T @ matrix, matrix.T @ (-equations[:, fixed] @ out[fixed]))
    relaxed = out.reshape(2, -1).T
    relaxed -= relaxed.mean(0)
    old = np.zeros((n, 2))
    old[tri.ravel()] = original.reshape(-1, 2)
    old -= old.mean(0)
    u, _, vt = np.linalg.svd(relaxed.T @ old)
    relaxed = relaxed @ (u @ vt)
    relaxed *= np.linalg.norm(old) / np.linalg.norm(relaxed)
    def area(flat):
        a, b, c = flat[tri].transpose(1, 0, 2)
        return (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    sign = np.sign(area(old))
    amount = 1.
    while amount > .001:
        trial = old + amount * (relaxed - old)
        if np.all(sign * area(trial) > 0):
            return trial[tri]
        amount *= .86
    return old[tri]


def detail_tiles(points, tri, tiles, plan):
    result = []
    for ids, size, local in tiles:
        pos = points[tri[ids]].mean(1)
        x, y, z = pos.T
        bounds = plan['z']
        share = np.mean((z > bounds[0]) & (z < bounds[1]) & (y > plan['above']))
        if share > .2:
            verts, inv = np.unique(tri[ids], return_inverse=True)
            flat = conform(points[verts], inv.reshape(-1, 3), local * size)
            span = np.ptp(flat, axis=(0, 1))
            local = (flat - flat.min(axis=(0, 1))) / span
            size = span * np.sqrt(np.prod(size) / np.prod(span)) * (1 + plan['gain'] * share)
        else:
            inner = (y < plan['under']) | ((y < plan['legHeight']) & (abs(x) < plan['legWidth']))
            size = size * (1 - plan['release'] * inner.mean())
        result.append((ids, size, local))
    return result


def split_stretched(points, faces, uv, tiles, limits):
    half = len(faces) // 2
    tri = points[faces[:half]]
    ab, ac = tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
    length = np.linalg.norm(ab, axis=1)
    cross = np.cross(ab, ac)
    area = np.linalg.norm(cross, axis=1)
    x = np.einsum('ij,ij->i', ab, ac) / length
    y = area / length
    chart = uv[:half] * 2048
    u, v = chart[:, 1] - chart[:, 0], chart[:, 2] - chart[:, 0]
    jacobian = np.stack([u / length[:, None], (v - u * (x / length)[:, None]) / y[:, None]], axis=2)
    narrow = np.linalg.svd(jacobian, compute_uv=False)[:, 1] < limits['minimum']
    center = tri.mean(1)
    inside = ((center > limits['bounds'][0]) & (center < limits['bounds'][1])).all(1)
    planar = cross[:, 2] > .45 * area
    chosen = narrow & inside & planar & (area > 2 * limits['area'])
    edited = []
    for ids, size, local in tiles:
        keep = (ids >= half) | ~chosen[ids % half]
        if keep.any():
            edited.append((ids[keep], size, local[keep]))
    for i in np.flatnonzero(chosen):
        q = np.array([[0., 0.], [length[i], 0.], [x[i], y[i]]])
        q -= q.min(0)
        span = np.ptp(q, axis=0)
        edited.append((np.asarray([i]), span * 1.45, (q / span)[None]))
    return edited
