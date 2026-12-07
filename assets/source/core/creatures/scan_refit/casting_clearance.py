"""Put the backing triangles inside the scan while keeping the outside rim together."""
import numpy as np
from trimesh.triangles import closest_point


def nearest(mesh, points):
    ids = mesh.tree.query(points, k=12)[1]
    xyz = mesh.tri[ids].reshape(-1, 3, 3)
    q = closest_point(xyz, np.repeat(points, ids.shape[1], axis=0)).reshape(len(points), -1, 3)
    take = np.linalg.norm(points[:, None]-q, axis=2).argmin(1)
    return q[np.arange(len(q)), take]


def tuck_chords(points, caps, outer, source, interior, mesh):
    orig = points.copy()
    fixed = np.zeros(len(points), bool)
    fixed[np.unique(outer)] = True
    # A cut has two rigid owners. Both copies of its outer rim must receive the same correction.
    keys = np.where(fixed, source, len(points)+np.arange(len(points)))
    _, who = np.unique(keys, return_inverse=True)
    cap = np.asarray(caps)
    lattice = np.array([[a, b, 1-a-b] for a in np.arange(7)/6 for b in np.arange(7)/6 if a+b <= 1])
    detailed = np.array([[a, b, 1-a-b] for a in np.arange(33)/32 for b in np.arange(33)/32 if a+b <= 1])
    t = np.linspace(0, 1, 77)
    along = np.c_[t, 1-t, np.zeros_like(t)]
    samples = np.concatenate((lattice, along, np.roll(along, 1, axis=1), np.roll(along, -1, axis=1)))
    active = np.arange(len(cap))
    for _ in range(36):
        touched = []
        shifts = []
        vertices = []
        for start in range(0, len(active), 64):
            ids = active[start:start+64]
            f = cap[ids]
            trial = np.einsum('sk,fkd->fsd', samples, points[f])
            near = interior.distance(trial) > -.06
            error = np.zeros(near.shape)
            if near.any():
                error[near] = mesh.gap(trial[near])
            extra = detailed
            corners = points[f]
            length = np.linalg.norm(corners-np.roll(corners, 1, axis=1), axis=2).max(1)
            area = np.linalg.norm(np.cross(corners[:, 1]-corners[:, 0], corners[:, 2]-corners[:, 0]), axis=1)
            thin = (length > .045) & (length**2 > 8*area)
            add = np.einsum('sk,fkd->fsd', extra, corners)
            near = (interior.distance(add) > -.065) & thin[:, None]
            extra_error = np.zeros(near.shape)
            if near.any():
                extra_error[near] = mesh.gap(add[near])
            trial = np.concatenate((trial, add), axis=1)
            error = np.concatenate((error, extra_error), axis=1)
            col = error.argmax(1)
            rows = np.flatnonzero(error[np.arange(len(ids)), col] > .0075)
            if not len(rows):
                continue
            idx = col[rows]
            bary = np.vstack((samples, detailed))[idx]
            v = f[rows]
            q = trial[rows, idx]
            move = nearest(mesh, q)-q
            dist = np.linalg.norm(move, axis=1)
            move *= ((dist-.0015)/np.maximum(1e-9, dist))[:, None]
            mobile = bary.copy()
            room = (bary*~fixed[v]).sum(1) > .15
            mobile[room] *= ~fixed[v[room]]
            weight = mobile/np.maximum(.03, np.square(mobile).sum(1, keepdims=True))
            delta = weight[:, :, None]*move[:, None]
            delta *= np.minimum(1, .035/np.maximum(1e-9, np.linalg.norm(delta, axis=2)))[:, :, None]
            touched.extend(who[v].ravel())
            shifts.extend(delta.reshape(-1, 3))
            vertices.extend((weight > .001).ravel())
        if not touched:
            break
        key = np.asarray(touched)[vertices]
        movement = np.zeros((who.max()+1, 3))
        np.add.at(movement, key, np.asarray(shifts)[vertices])
        count = np.bincount(key, minlength=len(movement))
        movement /= np.maximum(1, count[:, None])
        points += movement[who]
        displacement = points[fixed]-orig[fixed]
        points[fixed] = orig[fixed]+displacement * \
            np.minimum(1, .009/np.maximum(1e-12, np.linalg.norm(displacement, axis=1, keepdims=True)))
        changed = np.flatnonzero(count[who] > 0)
        outside = changed[mesh.gap(points[changed]) > .002]
        if len(outside):
            points[outside] = nearest(mesh, points[outside])
        active = np.flatnonzero((count[who[cap]] > 0).any(1))
    return points


def refine_backing(points, normals, owners, sources, caps, coordinates, outer, interior, mesh):
    faces = np.asarray(caps)
    uv = np.asarray(coordinates)
    boundary = {tuple(pair) for pair in np.sort(outer[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1)}
    weights = np.array([[a, b, 1-a-b] for a in np.arange(33)/32 for b in np.arange(33)/32 if a+b <= 1])
    edge_t = np.linspace(0, 1, 97)
    edge_weights = np.column_stack((edge_t, 1-edge_t, np.zeros_like(edge_t)))
    weights = np.concatenate((weights, edge_weights, np.roll(
        edge_weights, 1, axis=1), np.roll(edge_weights, -1, axis=1)))
    for _ in range(4):
        corners = points[faces]
        length = np.linalg.norm(corners-np.roll(corners, 1, axis=1), axis=2).max(1)
        area = np.linalg.norm(np.cross(corners[:, 1]-corners[:, 0], corners[:, 2]-corners[:, 0]), axis=1)
        suspects = np.flatnonzero((length > .045) & (length**2 > 8*area))
        splits = []
        for i in suspects:
            q = weights @ points[faces[i]]
            near = interior.distance(q) > -.080
            if not near.any():
                continue
            ids = np.flatnonzero(near)
            gap = mesh.gap(q[ids])
            index = int(np.argmax(gap))
            if gap[index] > .0085:
                splits.append((i, weights[ids[index]].copy()))
        if not splits:
            break
        touched = set()
        for index, bary in splits:
            if index in touched:
                continue
            f = faces[index].copy()
            k = int(bary.argmin())
            edge = tuple(sorted((f[(k+1) % 3], f[(k+2) % 3])))
            if edge in boundary or bary[k] > .04:
                bary = np.maximum(.055, bary)
                bary /= bary.sum()
                ids = np.array([index])
                cut = None
            else:
                ids = np.flatnonzero(np.isin(faces, edge).sum(1) == 2)
                if len(ids) != 2 or any(i in touched for i in ids):
                    continue
                bary[k] = 0
                bary /= bary.sum()
                bary = np.where(bary > 0, np.maximum(.09, bary), 0)
                bary /= bary.sum()
                cut = edge
            v = len(points)
            q = bary@points[f]
            at = mesh.inset(q[None], .012)[0]
            points = np.vstack((points, at))
            normal = np.asarray(normals)[f].T@bary
            normals.append(normal/max(1e-10, np.linalg.norm(normal)))
            owners.append(owners[f[bary.argmax()]])
            sources.append(sources[f[bary.argmax()]])
            weights_at = dict(zip(f, bary))
            append = []
            texture = []
            for i in ids:
                polygon = faces[i].copy()
                tex = uv[i].copy()
                point = np.sum(tex*np.array([weights_at.get(a, 0) for a in polygon])[:, None], axis=0)
                if cut is None:
                    for j in range(3):
                        append.append((polygon[j-1], polygon[j], v))
                        texture.append((tex[j-1], tex[j], point))
                else:
                    j = next(j for j in range(3) if polygon[j] not in cut)
                    a, b, c = np.roll(polygon, -j)
                    ua, ub, uc = np.roll(tex, -j, axis=0)
                    append.extend(((a, b, v), (a, v, c)))
                    texture.extend(((ua, ub, point), (ua, point, uc)))
                faces[i] = append.pop()
                uv[i] = texture.pop()
            if append:
                faces = np.vstack((faces, append))
                uv = np.concatenate((uv, texture))
            touched.update(ids)
    return points, faces, uv
