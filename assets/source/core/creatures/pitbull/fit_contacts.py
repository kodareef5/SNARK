"""Fit the faces between leather stations to the relaxed coat triangles."""

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def settle(body, targets, limits=False):
    mesh = body.data
    mesh.calc_loop_triangles()
    pos = np.array([v.co[:] for v in mesh.vertices])
    tri = np.array([t.vertices[:] for t in mesh.loop_triangles])
    role = np.array([mesh.materials[t.material_index].name for t in mesh.loop_triangles])
    coat = BVHTree.FromPolygons(pos, tri[role == 'coat'], all_triangles=True)
    vertices = np.array(sorted(targets))
    loc = pos[vertices].copy()
    selected = np.isin(tri[:, 0], vertices)
    faces = np.searchsorted(vertices, tri[selected])
    surfaces = role[selected]
    gap = np.array([targets[v][0] for v in vertices])
    _, partners = np.unique([targets[v][1] for v in vertices], return_inverse=True)
    partners = partners.ravel()
    nodes = partners[faces]
    radii = np.where(surfaces == 'collar', .0005, .00032)
    # Sample the interiors too so a broad face cannot bridge a skin fold.
    n = 16 if limits else 8
    weights = np.array([(i, j, n-i-j) for i in range(n+1) for j in range(n+1-i)]) / n
    desired = gap[faces] @ weights.T
    floor = np.where(surfaces == 'pack_trim', .00155, .00065)
    lower = np.maximum(desired - radii[:, None], floor[:, None])
    upper = desired + radii[:, None]
    if limits:
        lo = np.select([surfaces == 'collar', surfaces == 'pack_trim'], [.00070, .00130], default=.00036)
        hi = np.select([surfaces == 'collar', surfaces == 'pack_trim'], [.00434, .00383], default=.00402)
        lower[:] = lo[:, None]
        upper[:] = hi[:, None]
    for iteration in range(24):
        sample = np.einsum('sj,fjk->fsk', weights, loc[faces])
        flat = sample.reshape(-1, 3)
        distances = np.empty(len(flat))
        directions = np.empty_like(flat)
        for i, xyz in enumerate(flat):
            pt = Vector(xyz)
            nearest, normal, _, distance = coat.find_nearest(pt)
            delta = pt - nearest
            sign = 1 if delta.dot(normal) >= 0 else -1
            distances[i] = distance * sign
            directions[i] = delta * (sign / distance) if distance > 1e-8 else normal
        d = distances.reshape(desired.shape)
        violation = np.clip(d, lower, upper) - d
        if iteration == 0 and limits:
            active = np.any((d < lower + .0008) | (d > upper - .0008), axis=1)
            faces, nodes, desired = faces[active], nodes[active], desired[active]
            lower, upper = lower[active], upper[active]
            continue
        if abs(violation).max() < .00004:
            break
        # The largest residuals at a crease determine its fit.
        trust = abs(violation) ** 2
        force = directions.reshape(sample.shape) * (violation * trust)[:, :, None]
        pushes = np.einsum('sj,fsk->fjk', weights, force)
        totals = trust @ (weights * np.sum(weights * weights, axis=1)[:, None])
        delta = np.zeros((partners.max() + 1, 3))
        denom = np.zeros(len(delta))
        for j, v in enumerate(nodes.T):
            np.add.at(delta, v, pushes[:, j])
            np.add.at(denom, v, totals[:, j])
        loc += .53 * (delta / np.maximum(denom[:, None], 1e-28))[partners]
    pos[vertices] = loc
    mesh.vertices.foreach_set('co', pos.astype('f4').ravel())
    mesh.update()


def leather_normals(body, targets):
    mesh = body.data
    mesh.calc_loop_triangles()
    selected = {v for v in targets}
    patch = np.zeros((len(mesh.vertices), 3))
    for t in mesh.loop_triangles:
        if t.vertices[0] in selected and mesh.materials[t.material_index].name in ('collar', 'pack_trim'):
            a, b, c = [np.array(mesh.vertices[v].co) for v in t.vertices]
            patch[list(t.vertices)] += np.cross(b - a, c - a)
    lengths = np.linalg.norm(patch, axis=1)
    patch /= np.maximum(lengths[:, None], 1e-20)
    mesh.normals_split_custom_set([patch[loop.vertex_index] for loop in mesh.loops])
