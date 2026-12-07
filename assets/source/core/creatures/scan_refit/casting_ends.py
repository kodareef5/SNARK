"""Close a casting rim inside the volume of the assembled scan."""
import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.ndimage import distance_transform_edt, map_coordinates


class Interior:
    def __init__(self, points, faces, step=.02):
        self.step = step
        self.origin = points.min(0) - 2*step
        shape = np.ceil((points.max(0)-self.origin)/step).astype(int)+3
        scene = EmbreeScene()
        surface = TriangleMesh(scene, points.astype('f4'), faces.astype('i4'))
        yy, zz = np.indices(shape[1:]).reshape(2, -1)
        start = np.column_stack([np.zeros(len(yy)), yy, zz])*step+self.origin
        directions = np.zeros_like(start, dtype='f4')
        directions[:, 0] = 1
        active = np.arange(len(yy))
        occupancy = np.zeros(shape, 'u1')
        while len(active):
            hit = scene.run(start[active].astype('f4'), directions[active], output=1)
            good = hit['primID'] >= 0
            active = active[good]
            if not len(active):
                break
            start[active, 0] += hit['tfar'][good]
            x = np.ceil((start[active, 0]-self.origin[0])/step).astype(int)
            occupancy[x, yy[active], zz[active]] ^= 1
            start[active, 0] += .00001
        inside = np.bitwise_xor.accumulate(occupancy, axis=0)
        self.signed = ((distance_transform_edt(1-inside)-distance_transform_edt(inside))*step).astype('f4')

    def distance(self, points):
        q = ((np.asarray(points).reshape(-1, 3)-self.origin)/self.step).T
        return map_coordinates(self.signed, q, order=1, mode='nearest').reshape(points.shape[:-1])

    def disk(self, rim, mesh):
        n = len(rim)
        pair = rim[None]-rim[:, None]
        length = np.linalg.norm(pair, axis=2)
        weight = np.zeros((n, n))
        for t in np.linspace(.03, .97, 32):
            depth = self.distance(rim[:, None]+t*pair)
            weight = np.maximum(weight, np.maximum(0, depth+.02*np.sin(t*np.pi)))
        weight = weight**2*75+length*.00007
        banned = set()
        best = None
        for _ in range(12):
            cost = np.zeros((n, n))
            split = np.zeros((n, n), 'i4')
            for span in range(2, n):
                i = np.arange(n-span)[:, None]
                j = i+span
                k = i+np.arange(1, span)[None]
                centre = (rim[i]+rim[j]+rim[k])/3
                depth = np.maximum(0, self.distance(centre)+.007)
                area = np.linalg.norm(np.cross(rim[k]-rim[i], rim[j]-rim[i]), axis=2)
                total = cost[i, k]+cost[k, j]+weight[i, k]+weight[k, j]+depth**2*100
                total += np.where(area < 1e-7, .001, 0)
                for a, b, c in banned:
                    if c-a == span:
                        total[a, b-a-1] += 1
                row = i[:, 0]
                which = total.argmin(1)
                cost[row, row+span] = total[row, which]
                split[row, row+span] = row+which+1
            result = []
            stack = [(0, n-1)]
            while stack:
                i, j = stack.pop()
                if j-i < 2:
                    continue
                k = split[i, j]
                result.append([i, j, k])
                stack.extend(((i, k), (k, j)))
            faces = np.array(result)
            edges, inv = np.unique(np.sort(faces[:, [[0, 1], [1, 2], [2, 0]]
                                                 ].reshape(-1, 2), axis=1), axis=0, return_inverse=True)
            border = (edges[:, 1]-edges[:, 0] == 1) | ((edges[:, 0] == 0) & (edges[:, 1] == n-1))
            a, b = rim[edges].transpose(1, 0, 2)
            t = np.linspace(.02, .98, 49)
            probe = a[:, None]+t[:, None]*(b-a)[:, None]
            near = (self.distance(probe) > -.035) & ~border[:, None]
            values = np.zeros(near.shape)
            if near.any():
                values[near] = mesh.gap(probe[near])
            error = values.max(1)
            samples = np.array([[u, v, 1-u-v] for u in np.arange(1, 8)/8 for v in np.arange(1, 8)/8 if u+v < 1])
            probes = np.einsum('sk,nkd->nsd', samples, rim[faces])
            near = self.distance(probes) > -.035
            distances = np.zeros(near.shape)
            if near.any():
                distances[near] = mesh.gap(probes[near])
            off = np.maximum(error[inv.reshape(-1, 3)].max(1), distances.max(1))
            score = (np.sum(off > .007), off.max(), np.maximum(off, 0).sum())
            if best is None or score < best[0]:
                best = score, faces
            if not score[0]:
                break
            for i, j in edges[error > .006]:
                weight[i, j] += 1
            banned.update(tuple(sorted(f)) for f in faces[off > .007])
        return np.empty((0, 3)), best[1]

    def collar(self, rim, mesh, covered):
        n = len(rim)
        theta = np.arange(n)*2*np.pi/n
        uv = np.column_stack((np.cos(theta), np.sin(theta)))
        if n < 9:
            _, faces = self.disk(rim, mesh)
            if any(tuple(sorted(f)) in covered for f in faces):
                # A flat backing can coincide with the plate across a folded cut.
                centre = mesh.inset(rim.mean(0, keepdims=True), .008)
                k = np.arange(n)
                faces = np.column_stack((np.roll(k, -1), k, np.full(n, n)))
                return centre, faces, np.vstack((uv, np.zeros(2)))
            return np.empty((0, 3)), faces, uv
        keep = np.arange(0, n, 4)
        if len(keep) < 3:
            keep = np.arange(n)

        def inner(indices):
            result = mesh.inset(rim[indices], .055)
            small = np.linalg.norm(result-rim[indices], axis=1) < .0007
            toward = rim.mean(0)-rim[indices[small]]
            result[small] += .0009*toward/np.maximum(1e-12, np.linalg.norm(toward, axis=1, keepdims=True))
            return result
        inner_points = inner(keep)
        # Subdivide a tucked edge if it bridges a recess between the original rivets.
        for _ in range(3):
            end = np.roll(keep, -1)
            width = (end-keep) % n
            mid = (keep+width//2) % n
            probes = .5*(inner_points+np.roll(inner_points, -1, axis=0))
            extra = mid[(mesh.gap(probes) > .004) & (width > 1)]
            if not len(extra):
                break
            keep = np.unique(np.r_[keep, extra])
            inner_points = inner(keep)
        links = []
        for i, at in enumerate(keep):
            end = keep[(i+1) % len(keep)]
            count = (end-at) % n
            middle = count//2
            for j in range(count):
                inner_id = i if j < middle else (i+1) % len(keep)
                links.append([(at+j+1) % n, (at+j) % n, n+inner_id])
            links.append([(at+middle) % n, n+i, n+(i+1) % len(keep)])
        _, faces = self.disk(inner_points, mesh)
        return inner_points, np.vstack((links, faces+n)), np.vstack((uv, .74*uv[keep]))


class Enclosure:
    def __init__(self, points, faces):
        from scipy.spatial import cKDTree
        self.scene = EmbreeScene()
        self.geometry = TriangleMesh(self.scene, points, faces)
        self.tri = points[faces]
        self.tree = cKDTree(self.tri.mean(1))

    def gap(self, q):
        from trimesh.triangles import closest_point
        votes = np.zeros(len(q), 'i1')
        for v in ((.8163, .3041, .4912), (-.2193, .9042, .3661), (.3567, -.2059, .9117)):
            d = np.broadcast_to(v, q.shape).astype('f4').copy()
            active = np.arange(len(q))
            cursor = q.astype('f4')
            crossing = np.zeros(len(q), 'u1')
            while len(active):
                hit = self.scene.run(cursor[active], d[active], output=1)
                seen = hit['primID'] >= 0
                active = active[seen]
                if not len(active):
                    break
                crossing[active] ^= 1
                cursor[active] += (hit['tfar'][seen, None]+.000019)*d[active]
            votes += crossing == 0
        outside = votes >= 2
        distance = np.zeros(len(q))
        ids = np.flatnonzero(outside)
        for start in range(0, len(ids), 1024):
            take = ids[start:start+1024]
            near = self.tree.query(q[take], k=7)[1]
            nearest = closest_point(self.tri[near].reshape(-1, 3, 3),
                                    np.repeat(q[take], near.shape[1], axis=0)).reshape(len(take), -1, 3)
            distance[take] = np.linalg.norm(q[take, None]-nearest, axis=2).min(1)
        return distance

    def inset(self, points, depth):
        from trimesh.triangles import closest_point
        near = self.tree.query(points, k=12)[1]
        q = closest_point(self.tri[near].reshape(-1, 3, 3),
                          np.repeat(points, 12, axis=0)).reshape(len(points), 12, 3)
        ix = np.arange(len(points))
        pick = np.linalg.norm(points[:, None]-q, axis=2).argmin(1)
        facet = self.tri[near[ix, pick]]
        inward = np.cross(facet[:, 2]-facet[:, 0], facet[:, 1]-facet[:, 0])
        inward /= np.maximum(1e-12, np.linalg.norm(inward, axis=1, keepdims=True))
        contact = q[ix, pick]
        hit = self.scene.run(np.ascontiguousarray(contact+.00005*inward, 'f4'),
                             np.ascontiguousarray(inward, 'f4'), output=1)
        distance = np.where(hit['primID'] >= 0, np.minimum(depth, hit['tfar']*.4), depth)
        result = contact.copy()
        assigned = np.zeros(len(contact), bool)
        for fraction in (1, .60, .25, .1):
            for sign in (1, -1):
                take = np.flatnonzero(~assigned)
                if not len(take):
                    break
                q = contact[take]+sign*inward[take]*distance[take, None]*fraction
                inside = self.gap(q) < .000001
                result[take[inside]] = q[inside]
                assigned[take[inside]] = True
        return result
