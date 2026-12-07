"""Reduce both sides of the fitted scan and retain their source triangle coordinates."""

import numpy as np
from scipy.spatial import cKDTree
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh
from trimesh.triangles import closest_point, points_to_barycentric

from fit import matrices, apply
from low import close_pinholes, compact, exterior, simplify, triangles, unit, vertex_normals, weld


class Survey:
    def __init__(self, points, tri):
        self.xyz = points[tri]
        self.tree = cKDTree(self.xyz.mean(axis=1))
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, points, tri)
        self.normals = unit(triangles(points, tri))

    def coordinates(self, points, normals):
        source = np.empty(len(points), 'i4')
        bary = np.empty((len(points), 3), 'f4')
        for start in range(0, len(points), 1024):
            sl = slice(start, start + 1024)
            q, direction = points[sl], normals[sl]
            near = self.tree.query(q, k=24)[1]
            facets = self.xyz[near].reshape(-1, 3, 3)
            candidate = closest_point(facets, np.repeat(q, near.shape[1], axis=0)).reshape(*near.shape, 3)
            gap = np.linalg.norm(candidate - q[:, None], axis=2)
            facing = np.einsum('nki,ni->nk', self.normals[near], direction)
            pick = (gap + .015 * np.maximum(.1 - facing, 0)).argmin(axis=1)
            rows = np.arange(len(pick))
            chosen = near[rows, pick]
            source[sl] = chosen
            weights = points_to_barycentric(self.xyz[chosen], candidate[rows, pick])
            weights = np.clip(weights, 0, 1)
            bary[sl] = weights / weights.sum(axis=1, keepdims=True)
        return source, bary

    def project(self, points, normals):
        source, bary = self.coordinates(points, normals)
        return np.einsum('nij,ni->nj', self.xyz[source], bary), self.normals[source]


def split_edges(points, tri, edges, new_points):
    targets = {tuple(edge): len(points) + i for i, edge in enumerate(edges)}
    result = tri.tolist()
    for i, face in enumerate(tri):
        cuts = [targets.get(tuple(sorted([face[j], face[(j+1) % 3]]))) for j in range(3)]
        if all(k is None for k in cuts):
            continue
        parts = [face.tolist()]
        for j, midpoint in enumerate(cuts):
            if midpoint is None:
                continue
            a, b = face[j], face[(j+1) % 3]
            part = next(p for p in parts if a in p and b in p)
            c = next(t for t in part if t != a and t != b)
            parts.remove(part)
            parts.extend(([a, midpoint, c], [midpoint, b, c]))
        result[i] = parts[0]
        result.extend(parts[1:])
    return np.vstack((points, new_points)), np.array(result, 'i4')


def outside(survey, points):
    votes = np.zeros(len(points), int)
    for axis in ((.8163, .3041, .4912), (-.2193, .9042, .3661), (.3567, -.2059, .9117)):
        direction = np.ascontiguousarray(np.tile(axis, (len(points), 1)), dtype='f4')
        hit = survey.scene.run(points.astype('f4'), direction, output=1)
        votes += (hit['primID'] < 0) | ((hit['Ng'] * direction).sum(1) < 0)
    return votes >= 2


def thin_faces(points, faces, aspect, minimum):
    corners = points[faces]
    lengths = np.linalg.norm(corners - np.roll(corners, -1, axis=1), axis=2)
    span = lengths.max(1)
    area = triangles(points, faces)
    thin = (span > minimum) & (span**2 > aspect*np.linalg.norm(area, axis=1))
    return np.flatnonzero(thin), lengths[thin].argmax(1), unit(area[thin])


def sample_gap(survey, points, directions, threshold, worst, targets):
    projection, _ = survey.project(points, directions)
    distance = np.linalg.norm(points - projection, axis=1)
    large = np.flatnonzero((distance > threshold) & (distance > worst))
    if len(large):
        outside_ids = large[outside(survey, points[large])]
        worst[outside_ids], targets[outside_ids] = distance[outside_ids], projection[outside_ids]


def refine_edges(survey, points, faces):
    for _ in range(6):
        ids, _, _ = thin_faces(points, faces, 9.4, .048)
        rows = faces[ids]
        edges = np.column_stack([rows.ravel(), np.roll(rows, -1, axis=1).ravel()])
        edges = np.unique(np.sort(edges, axis=1), axis=0)
        a, b = edges.T
        normals = vertex_normals(points, faces)
        direction = unit(normals[a] + normals[b])
        worst = np.zeros(len(edges))
        targets = np.zeros((len(edges), 3), 'f4')
        for t in np.r_[.015625, .03125, .0625, np.arange(1, 12)/12, .9375, .96875, .984375]:
            sample_gap(survey, points[a]*(1-t) + points[b]*t, direction, .0068, worst, targets)
        split = worst > 0
        if not split.any():
            break
        points, faces = split_edges(points, faces, edges[split], targets[split])
    return points, faces


def refine_interiors(survey, points, faces):
    for _ in range(4):
        ids, longest, direction = thin_faces(points, faces, 9.4, .048)
        ordered = faces[ids[:, None], (longest[:, None] + np.arange(3)) % 3]
        a, b, c = points[ordered].transpose(1, 0, 2)
        worst = np.zeros(len(ids))
        targets = np.zeros_like(a)
        for t in (.03, .1, .24, .5, .76, .90, .97):
            for u in np.r_[.015625, .03125, np.arange(1, 16)/16, .96875, .984375]:
                sample_gap(survey, c*t + (1-t)*(a*(1-u) + b*u), direction, .007, worst, targets)
        split = worst > 0
        if not split.any():
            break
        ids = ids[split]
        ring = faces[ids].copy()
        center = np.arange(len(points), len(points) + len(ids))
        points = np.vstack([points, targets[split]])
        faces[ids] = np.column_stack([ring[:, 0], ring[:, 1], center])
        faces = np.vstack([faces, np.column_stack([ring[:, 1], ring[:, 2], center]),
                           np.column_stack([ring[:, 2], ring[:, 0], center])])
    return points, faces


def keep_shells(points, faces, minimum=.00016):
    from scipy.sparse.csgraph import connected_components
    from shells import neighbors

    _, component = connected_components(neighbors(faces)[2], directed=False)
    keep = np.ones(len(faces), bool)
    for part in np.flatnonzero(np.bincount(component) < 32):
        ids = np.flatnonzero(component == part)
        corners = points[faces[ids]].astype('f8')
        corners -= corners.mean(axis=(0, 1))
        surface = np.cross(corners[:, 1]-corners[:, 0], corners[:, 2]-corners[:, 0])
        area = np.linalg.norm(surface, axis=1).sum()/2
        volume = abs((corners[:, 0]*surface).sum()/6)
        # A sheet attached at one point has two coincident sides below the packed position grid.
        if np.linalg.norm(np.ptp(corners, axis=(0, 1))) < .035 and 2*volume < minimum*area:
            keep[ids] = False
    return keep


def merge_short_edges(points, faces, minimum=.00016):
    while True:
        first = faces.ravel()
        second = np.roll(faces, -1, axis=1).ravel()
        small = np.linalg.norm(points[first]-points[second], axis=1) < minimum
        if not small.any():
            return compact(points, faces)
        edges = np.unique(np.sort(np.column_stack([first[small], second[small]]), axis=1), axis=0)
        merged = 0
        for a, b in edges:
            from_a = (faces == a).any(1)
            from_b = (faces == b).any(1)
            shared = from_a & from_b
            if shared.sum() != 2:
                continue
            neighbors = np.intersect1d(faces[from_a], faces[from_b])
            if len(neighbors) != 4:
                continue
            ring = from_a ^ from_b
            local = faces[ring].copy()
            before = triangles(points, local)
            local[local == b] = a
            original = points[a].copy()
            for at in ((points[a] + points[b])*.5, original, points[b]):
                points[a] = at
                if np.all((triangles(points, local)*before).sum(1) > 0):
                    faces[ring] = local
                    faces = faces[~shared]
                    merged += 1
                    break
            else:
                points[a] = original
        if not merged:
            return compact(points, faces)


def reduce_surface(high, target, assembly, views=None):
    posed = high['points'].copy()
    for start in range(0, len(posed), 32768):
        sl = slice(start, start + 32768)
        blend = matrices(assembly, high['joints'][sl], high['weights'][sl])
        posed[sl] = apply(blend, high['points'][sl])
    p, f = weld(posed, high['tri'])
    p, f = simplify(p, f, target * 3)
    p, f = exterior(p, f)
    p, f = simplify(p, f, target)
    _, inv, copies = np.unique(np.sort(f, axis=1), axis=0, return_inverse=True, return_counts=True)
    p, f = compact(p, f[copies[inv] == 1])
    used, f = close_pinholes(p, f)
    p = p[used].astype('f4')
    survey = Survey(posed, high['tri'])
    thin, _, _ = thin_faces(p, f, 8, .045)
    select = np.unique(f[thin])
    corrected, _ = survey.project(p[select], vertex_normals(p, f)[select])
    distant = np.flatnonzero(np.linalg.norm(p[select] - corrected, axis=1) > .0045)
    restore = distant[outside(survey, p[select[distant]])]
    p[select[restore]] = corrected[restore]
    p, f = refine_edges(survey, p, f)
    p, f = refine_interiors(survey, p, f)
    if views:
        from reduce_outline import recover
        for _ in range(5):
            p, f, changed = recover(survey, p, f, views)
            if not changed:
                break
    p, f = merge_short_edges(p, f)
    normals = vertex_normals(p, f)
    source, bary = survey.coordinates(p, normals)
    src = high['tri'][source]
    field = np.zeros((len(p), len(high['bones'])), 'f4')
    rows = np.arange(len(p))[:, None, None]
    np.add.at(field, (rows, high['joints'][src]), high['weights'][src] * bary[:, :, None])
    joints = np.argsort(-field, axis=1, kind='stable')[:, :4]
    w = np.take_along_axis(field, joints, axis=1)
    w /= w.sum(1, keepdims=True)
    blend = matrices(assembly, joints, w)
    p = np.linalg.solve(blend[:, :, :3], (p - blend[:, :, 3])[:, :, None])[:, :, 0].astype('f4')
    normals = unit(np.einsum('nki,nk->ni', high['normals'][src], bary))
    return dict(points=p, tri=f, normals=normals, source_tri=source, source_bary=bary,
                bones=high['bones'], joints=joints.astype('u1'), weights=w)
