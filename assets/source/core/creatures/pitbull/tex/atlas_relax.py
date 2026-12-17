"""Equalise texel density inside a convex chart without folding its triangles."""

import numpy as np
from scipy.optimize import minimize


def relax(points, tri, rim, corners, density):
    if len(tri) < 8:
        return corners
    xy = points[tri]
    a, b = xy[:, 1] - xy[:, 0], xy[:, 2] - xy[:, 0]
    length = np.linalg.norm(a, axis=1)
    u = (a * b).sum(axis=1) / np.maximum(length, 1e-16)
    area = np.linalg.norm(np.cross(a, b), axis=1)
    keep = area > 1e-14
    if not np.all(keep):
        return corners
    v = area / length
    inverse = np.zeros((len(a), 2, 2))
    inverse[:, 0, 0] = 1 / length
    inverse[:, 0, 1] = -u / (length * v)
    inverse[:, 1, 1] = 1 / v
    duv = corners[:, 1:] - corners[:, :1]
    share = np.sum(duv[:, 0, 0] * duv[:, 1, 1] - duv[:, 0, 1] * duv[:, 1, 0])
    scale = np.sqrt(share / area.sum())
    coords = np.zeros((len(points), 2))
    coords[tri] = corners / scale
    free = np.ones(len(coords), bool)
    free[rim] = False
    if not free.any():
        return corners

    target = np.broadcast_to(density ** 2, area.shape).copy()
    target /= np.average(target, weights=area)

    def energy(variables):
        coords[free] = variables.reshape(-1, 2)
        sides = coords[tri[:, 1:]] - coords[tri[:, :1]]
        jac = np.einsum('tji,tjk->tik', sides, inverse)
        cof = np.stack([jac[:, 1, 1], -jac[:, 1, 0], -jac[:, 0, 1], jac[:, 0, 0]], 1).reshape(-1, 2, 2)
        det = jac[:, 0, 0] * jac[:, 1, 1] - jac[:, 0, 1] * jac[:, 1, 0]
        bound = np.maximum(det, .002)
        # Continue the log barrier quadratically when the line search steps outside the chart.
        below = np.minimum(det - .002, 0) / .002
        cost = (jac * jac).sum(axis=(1, 2)) + 26 * det - 28 * target * (np.log(bound) + below - .5 * below ** 2)
        grad_jac = area[:, None, None] * (2 * jac + (26 - 28 * target * (1 - below) / bound)[:, None, None] * cof)
        grad_uv = np.einsum('tik,tjk->tji', grad_jac, inverse)
        grad = np.zeros_like(coords)
        for j in range(2):
            np.add.at(grad, tri[:, j + 1], grad_uv[:, j])
        np.add.at(grad, tri[:, 0], -grad_uv.sum(axis=1))
        return np.dot(cost, area), grad[free].ravel()

    result = minimize(energy, coords[free].ravel(), jac=True, method='L-BFGS-B',
                      options={'maxiter': 225, 'ftol': 1e-10, 'gtol': 1e-7})
    coords[free] = result.x.reshape(-1, 2)
    candidate = coords[tri] * scale
    duv = candidate[:, 1:] - candidate[:, :1]
    if np.min(duv[:, 0, 0] * duv[:, 1, 1] - duv[:, 0, 1] * duv[:, 1, 0]) <= 0:
        return corners
    return candidate


def sleeve(pos, tri, loop):
    """Open the leg from the inner sole to its armpit and keep the two hems opposite."""
    from scipy.sparse import coo_matrix, diags
    from scipy.sparse.linalg import spsolve
    _, ids, count = np.unique(pos[loop], axis=0, return_inverse=True, return_counts=True)
    slit = count[ids.ravel()] > 1
    ends = slit & (~np.roll(slit, 1) | ~np.roll(slit, -1))
    starts = np.flatnonzero(slit & ~np.roll(slit, 1))
    if np.count_nonzero(ends) != 4 or len(starts) != 2:
        return None
    offset = starts[0]
    loop = np.roll(loop, -offset)
    at = np.r_[np.flatnonzero(np.roll(ends, -offset)), len(loop)]
    border = np.array([[.035,.035], [.965,.035], [.965,.965], [.035,.965]])
    uv = np.zeros((len(pos), 2))
    lengths = []
    for j, (a, b) in enumerate(zip(at, at[1:])):
        curve = loop[np.arange(a, b+1) % len(loop)]
        length = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pos[curve], axis=0), axis=1))]
        along = length / length[-1]
        lengths.append(length[-1])
        edge = border[(j+1) % 4] - border[j]
        outward = np.array([edge[1], -edge[0]])
        uv[curve] = border[j] + np.outer(along, edge) + .035 * np.outer(np.sin(np.pi*along), outward)
    rows, cols, weights = [], [], []
    for j in range(3):
        a, b, c = tri[:, j], tri[:, (j+1) % 3], tri[:, (j+2) % 3]
        ab, ac = pos[b] - pos[a], pos[c] - pos[a]
        lab, lac = np.linalg.norm(ab, axis=1), np.linalg.norm(ac, axis=1)
        half_tan = np.linalg.norm(np.cross(ab, ac), axis=1) / np.maximum(
            lab*lac + np.einsum('ij,ij->i', ab, ac), 1e-16)
        for other, distance in ((b, lab), (c, lac)):
            rows.append(a)
            cols.append(other)
            weights.append(half_tan / distance)
    weights = coo_matrix((np.concatenate(weights), (np.concatenate(rows), np.concatenate(cols))),
                         shape=(len(pos), len(pos))).tocsr()
    interior = np.ones(len(pos), bool)
    interior[loop] = False
    lap = diags(np.asarray(weights.sum(axis=1)).ravel()) - weights
    uv[interior] = spsolve(lap[interior][:, interior], weights[interior][:, loop] @ uv[loop])
    return uv[tri] if lengths[0] > np.mean(lengths[1::2]) else uv[tri, ::-1]
