"""Cut the connected casting at a sloped collar and keep both sides of every UV seam."""

from collections import defaultdict

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def isolate(scan, cuts):
    p, tri = scan['points'], scan['tri']
    longitudinal, height, lateral = p.astype('f8').T
    _, welded = np.unique(p, axis=0, return_inverse=True)
    owner = np.full(len(tri), -1, 'i2')
    pieces = []
    for i, cut in enumerate(cuts):
        tip = cut['tip']
        lo, hi = cut['search']
        station, level, slope, roll = cut['plane']
        distance = height - (level + slope * (longitudinal - station) + roll * lateral)
        above = (distance > 0) & (longitudinal > lo) & (longitudinal < hi)
        candidate = np.flatnonzero(above[tri].any(1))
        valid = above[tri[candidate]]
        vertices, t = np.unique(welded[tri[candidate]], return_inverse=True)
        t = t.reshape(-1, 3)
        edge = valid & np.roll(valid, -1, axis=1)
        graph = coo_matrix((np.ones(edge.sum(), bool), (t[edge], np.roll(t, -1, axis=1)[edge])),
                           shape=(len(vertices), len(vertices)))
        _, labels = connected_components(graph, directed=False)
        peak = np.argmax(np.where(above & (abs(longitudinal - tip) < .005), height, -np.inf))
        label = labels[np.searchsorted(vertices, welded[peak])]
        faces = candidate[(valid & (labels[t] == label)).any(1)]
        x = longitudinal[tri[faces]]
        if len(faces) == 0 or (x < lo).any() or (x > hi).any() or (owner[faces] >= 0).any():
            raise ValueError(f'Cut {i} reached another plate or its search boundary')
        owner[faces] = i
        pieces.append((faces, distance))
    return owner, pieces


def cross2(a, b):
    return a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]


def cap_triangles(xz, segments):
    # The plane cuts one or more disjoint simple outlines. The rim vertices stay exact.
    graph = defaultdict(list)
    for a, b in segments:
        graph[a].append(b)
        graph[b].append(a)
    if any(len(neighbours) != 2 for neighbours in graph.values()):
        raise ValueError('Open cut contour')
    unseen = set(graph)
    faces = []
    while unseen:
        loop = [min(unseen)]
        previous = -1
        while True:
            idx = loop[-1]
            unseen.remove(idx)
            a, b = graph[idx]
            following = b if a == previous else a
            if following == loop[0]:
                break
            loop.append(following)
            previous = idx
        xy = xz[loop]
        if cross2(xy, np.roll(xy, -1, axis=0)).sum() < 0:
            loop.reverse()
        loop = np.array(loop)
        while len(loop) > 3:
            xy = xz[loop]
            prev, after = np.roll(xy, 1, axis=0), np.roll(xy, -1, axis=0)
            area = cross2(xy - prev, after - prev)
            for k in np.argsort(-area, kind='stable'):
                a, b, c = prev[k], xy[k], after[k]
                if area[k] <= 0:
                    raise ValueError('Cut contour folded over itself')
                inside = ((cross2(b - a, xy - a) >= 0) & (cross2(c - b, xy - b) >= 0)
                          & (cross2(a - c, xy - c) >= 0))
                inside[[(k-1) % len(loop), k, (k+1) % len(loop)]] = False
                if not inside.any():
                    faces.append([loop[k-1], loop[k], loop[(k+1) % len(loop)]])
                    loop = np.delete(loop, k)
                    break
        faces.append(loop.tolist())
    return np.array(faces, 'i4')


def split_surface(scan, pieces, owner):
    attributes = np.column_stack([scan[k] for k in ('points', 'normals', 'uv')])
    extra, body_edges, parts = [], [], []
    original = scan['tri']
    body = [original[owner < 0]]
    body_source = [np.flatnonzero(owner < 0)]
    for faces, distance in pieces:
        above = (distance[original[faces]] > 0).all(1)
        surface = [original[faces[above]]]
        provenance = [faces[above]]
        clip = [[], []]
        source = [[], []]
        crossings, rim = {}, []
        for face in faces[~above]:
            contour, polygons = [], [[], []]
            triangle = original[face]
            for a, b in zip(triangle, np.roll(triangle, -1)):
                sign = int(distance[a] > 0)
                polygons[sign].append(a)
                if sign == int(distance[b] > 0):
                    continue
                edge = tuple(sorted((a, b)))
                if edge not in crossings:
                    u, v = edge
                    t = distance[u] / (distance[u] - distance[v])
                    vertex = attributes[u].astype('f8') * (1-t) + attributes[v].astype('f8') * t
                    vertex[3:6] /= max(1.e-15, np.linalg.norm(vertex[3:6]))
                    crossings[edge] = len(attributes) + len(extra)
                    extra.append(vertex.astype('f4'))
                idx = crossings[edge]
                contour.append(idx)
                for poly in polygons:
                    poly.append(idx)
            if len(contour) != 2:
                raise ValueError('Expected two intersections with the cut plane')
            rim.append(contour)
            for side in (0, 1):
                poly = polygons[side]
                for k in range(1, len(poly)-1):
                    clip[side].append([poly[0], poly[k], poly[k+1]])
                    source[side].append(face)
        body.append(np.asarray(clip[0], 'i4'))
        body_source.append(np.asarray(source[0]))
        surface.append(np.asarray(clip[1], 'i4'))
        provenance.append(np.asarray(source[1]))
        edge_ids = np.array(rim) - len(attributes)
        points, unique_edges = np.unique(np.asarray(extra)[edge_ids, :3].reshape(-1, 3),
                                         axis=0, return_inverse=True)
        cap = cap_triangles(points[:, [0, 2]].astype('f8'), unique_edges.reshape(-1, 2))
        body_edges.append((points, cap))
        parts.append((np.vstack(surface), np.concatenate(provenance)))
    return (np.vstack([attributes, np.array(extra)]), np.vstack(body), np.concatenate(body_source),
            parts, body_edges)
