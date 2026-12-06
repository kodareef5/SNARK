"""Restore the dorsal shingles with continuous geometry and the scan's own UV charts."""

import numpy as np


# The rear cut rises through the last clean shingle before the spike-bearing tail.
SHOULDER_X = [-.449, -.439, -.431, -.425, -.408, -.362, -.318, -.245, -.15,
              -.055, .040, .12, .2, .275, .331, .386, .407]
FLOOR_Y = [.243, .224, .206, .198, .192, .195, .206, .249, .28,
           .304, .303, .295, .27, .215, .190, .190, .190]


def smooth_step(value):
    v = np.clip(value, 0, 1)
    return v*v*(3 - 2*v)


def shingle_shift(x, y, z, center):
    # Each donor section ends outside the full old socket, including its raised walls.
    distance = np.interp(x, [-.442, -.431, -.329, -.314, -.294, .265, .289, .329, .344, .380, .390, .400],
                         [0, .0075, .0075, .003, 0, 0, .010, .013, .014, .012, .005, 0], left=0, right=0)
    above = smooth_step((y - np.interp(x, SHOULDER_X, FLOOR_Y)) / .020)
    return distance * above * smooth_step((.050 - abs(z - center)) / .032)


def carry_shingles(data, center):
    p = data[:, :3]
    shift = shingle_shift(*p.T, center)
    moving = shift != 0
    points = p[moving].astype('f8')
    # Transform each source normal by the inverse transpose of the local displacement.
    derivatives = []
    for step in np.eye(3) * 1.e-5:
        before = shingle_shift(*(points - step).T, center)
        after = shingle_shift(*(points + step).T, center)
        derivatives.append((after - before) / 2.e-5)
    dx, dy, dz = derivatives
    normals = data[moving, 3:6].astype('f8')
    normals[:, 2] /= (1 + dz)
    normals[:, 0] -= normals[:, 2] * dx
    normals[:, 1] -= normals[:, 2] * dy
    data[moving, 3:6] = normals / np.maximum(1.e-20, np.linalg.norm(normals, axis=1)[:, None])
    p[:, 2] += shift


def split_surface(attr, faces, source, distance, snap):
    positive = distance[faces] > 0
    inside = positive.all(1)
    outside = ~positive.any(1)
    triangles = [[faces[outside]], [faces[inside]]]
    sources = [[source[outside]], [source[inside]]]
    extra, crossings = [], {}
    clipped, parents = [[], []], [[], []]
    for face_id in np.flatnonzero(~(inside | outside)):
        face = faces[face_id]
        polygons = [[], []]
        for a, b in zip(face, np.roll(face, -1)):
            side = int(distance[a] > 0)
            polygons[side].append(a)
            if side == int(distance[b] > 0):
                continue
            if distance[a] == 0 or distance[b] == 0:
                vertex = a if distance[a] == 0 else b
            else:
                u, v = sorted((a, b))
                if (u, v) not in crossings:
                    delta = attr[v].astype('f8') - attr[u]
                    value = attr[u].astype('f8') + delta * distance[u] / (distance[u] - distance[v])
                    value[3:6] /= max(1e-12, np.linalg.norm(value[3:6]))
                    if snap is not None:
                        axis, level = snap
                        value[axis] = level
                    crossings[u, v] = len(attr) + len(extra)
                    extra.append(value)
                vertex = crossings[u, v]
            for polygon in polygons:
                if not polygon or polygon[-1] != vertex:
                    polygon.append(vertex)
        for side, polygon in enumerate(polygons):
            for k in range(1, len(polygon) - 1):
                triangle = [polygon[0], polygon[k], polygon[k + 1]]
                if len(set(triangle)) == 3:
                    clipped[side].append(triangle)
                    parents[side].append(source[face_id])
    if extra:
        attr = np.vstack([attr, np.asarray(extra, 'f4')])
    for side in range(2):
        triangles[side].append(np.asarray(clipped[side], 'i4').reshape(-1, 3))
        sources[side].append(np.asarray(parents[side], 'i4'))
    return (attr, np.vstack(triangles[1]), np.concatenate(sources[1]),
            np.vstack(triangles[0]), np.concatenate(sources[0]))


def directed_border(attr, faces, charts):
    used, indexed = np.unique(faces, return_inverse=True)
    _, representative, welded = np.unique(attr[used, :3], axis=0, return_index=True, return_inverse=True)
    corners = welded[indexed.reshape(-1, 3)]
    edges = np.stack([corners, np.roll(corners, -1, axis=1)], axis=2).reshape(-1, 2)
    _, first, count = np.unique(np.sort(edges, axis=1), axis=0, return_index=True, return_counts=True)
    boundary = first[count == 1]
    sides = edges[boundary]
    for pair, face in zip(used[representative[sides]], faces[boundary // 3]):
        charts[tuple(sorted(pair))] = face
    following = dict(sides)
    loops = []
    while following:
        start = min(following)
        current = start
        loop = []
        while current in following:
            loop.append(current)
            current = following.pop(current)
        if current != start:
            raise ValueError('A shoulder cut opened at an edge')
        loops.append(used[representative[loop]])
    return sorted(loops, key=len, reverse=True)


def outer_arc(data, loop, center):
    midline = data[loop, 2] == center
    starts = np.flatnonzero(midline & ~np.roll(midline, -1))
    paths = []
    for start in starts:
        ordered = np.roll(loop, -start)
        stop = np.flatnonzero(data[ordered[1:], 2] == center)[0] + 2
        paths.append(ordered[:stop])
    return max(paths, key=len)


def stitch_paths(data, original, replacement):
    # A minimum-length strip matches edges in order, even where the armour doubles back.
    n, m = len(original), len(replacement)
    cost = np.full((n + 1, m + 1), np.inf, 'f4')
    cost[0, 1] = 0
    step_original = np.zeros_like(cost, bool)
    for diagonal in range(2, n + m + 1):
        i = np.arange(max(1, diagonal - m), min(n, diagonal - 1) + 1)
        j = diagonal - i
        advance = cost[i - 1, j]
        across = cost[i, j - 1]
        delta = data[original[i - 1], :3] - data[replacement[j - 1], :3]
        cost[i, j] = np.minimum(advance, across) + np.sum(delta**2, axis=1)
        step_original[i, j] = advance < across
    i, j = n - 1, m - 1
    faces = []
    while i or j:
        if step_original[i + 1, j + 1]:
            face = [original[i - 1], original[i], replacement[j]]
            i -= 1
        else:
            face = [original[i], replacement[j], replacement[j - 1]]
            j -= 1
        if len(np.unique(data[face, :3], axis=0)) == 3:
            faces.append(face)
    return np.asarray(faces, 'i4')


def mirror_upper(attr, body, source, center):
    retained, provenance = [], []
    cuts = [
        (lambda vertices: vertices[:, 0] - SHOULDER_X[0], (0, SHOULDER_X[0])),
        (lambda vertices: SHOULDER_X[-1] - vertices[:, 0], (0, SHOULDER_X[-1])),
        (lambda vertices: vertices[:, 1] - np.interp(vertices[:, 0], SHOULDER_X, FLOOR_Y), None),
        (lambda vertices: vertices[:, 2] - center, (2, center)),
    ]
    for distance, snap in cuts:
        attr, body, source, outside, parents = split_surface(attr, body, source, distance(attr), snap)
        retained.append(outside)
        provenance.append(parents)
    donor, donor_ids = retained[-1], provenance[-1]
    vertices, indices = np.unique(donor, return_inverse=True)
    reflected = attr[vertices].copy()
    reflected[:, 2] = 2 * center - reflected[:, 2]
    reflected[:, 5] *= -1
    # The transition shrinks to zero where the two halves share the original centreline.
    weight = np.clip((reflected[:, 2] - center) / .009, 0, 1)
    x = reflected[:, 0].copy()
    floor = np.interp(x, SHOULDER_X, FLOOR_Y)
    rear = np.clip(1 - (x - SHOULDER_X[0]) / .015, 0, 1)
    front = np.clip(1 - (SHOULDER_X[-1] - x) / .015, 0, 1)
    reflected[:, 0] += .00012 * weight * (rear - front)
    reflected[:, 1] += .00012 * weight * np.clip(1 - (reflected[:, 1] - floor) / .015, 0, 1)
    duplicate = len(attr) + indices.reshape(-1, 3)[:, ::-1]
    attr = np.vstack([attr, reflected])
    donors = {}
    old = directed_border(attr, body, donors)
    new = directed_border(attr, duplicate, donors)
    other_old = [r for r in old[1:] if np.any(attr[r, 2] != center)]
    other_new = [r for r in new[1:] if np.any(attr[r, 2] != center)]
    if len(other_old) != len(other_new):
        raise ValueError('The two flanks have different cut contours')
    strips = []
    for loop in other_old:
        middle = attr[loop, :3].mean(0)
        closest = np.argmin([np.linalg.norm(attr[r, :3].mean(0) - middle) for r in other_new])
        other = other_new.pop(closest)
        start = np.argmin(np.linalg.norm(attr[other, :3] - attr[loop[0], :3], axis=1))
        other = np.roll(other, -start)
        strips.append(stitch_paths(attr, np.r_[loop, loop[:1]], np.r_[other, other[:1]]))
    target = outer_arc(attr, old[0], center)
    replacement = outer_arc(attr, new[0], center)
    ends = np.linalg.norm(attr[replacement[[0, -1]], :3] - attr[target[0], :3], axis=1)
    if ends[1] < ends[0]:
        replacement = replacement[::-1]
    strips.append(stitch_paths(attr, target, replacement))
    strip = np.vstack(strips)
    charts = []
    for triangle in strip:
        for a, b in zip(triangle, np.roll(triangle, -1)):
            chart = donors.get(tuple(sorted((a, b))))
            if chart is not None:
                charts.append(chart)
                break
        else:
            raise ValueError('A seam triangle lost its texture edge')
    xyz = attr[strip, :3]
    frame = attr[np.asarray(charts)]
    ab = frame[:, 1, :3] - frame[:, 0, :3]
    ac = frame[:, 2, :3] - frame[:, 0, :3]
    offset = xyz - frame[:, :1, :3]
    cross = np.cross(ab, ac)
    area = np.maximum(1e-24, (cross * cross).sum(1))[:, None]
    u = (np.cross(offset, ac[:, None]) * cross[:, None]).sum(2) / area
    v = (np.cross(ab[:, None], offset) * cross[:, None]).sum(2) / area
    bary = np.maximum(0, np.stack([1-u-v, u, v], axis=-1))
    bary /= bary.sum(2, keepdims=True)
    corners = attr[strip]
    corners[:, :, 6:] = (.995 * bary + .005 / 3) @ frame[:, :, 6:]
    strip = len(attr) + np.arange(strip.size).reshape(-1, 3)
    attr = np.vstack([attr, corners.reshape(-1, 8)])
    return attr, np.vstack([*retained, duplicate, strip]), np.concatenate([*provenance, donor_ids, np.full(len(strip), -1, 'i4')])


def conform_corners(data, faces, source):
    # Later clipping planes split six rim edges that also belong to the earlier exterior.
    _, point = np.unique(data[:, :3], axis=0, return_inverse=True)
    welded = point[faces].astype('i8')
    a, b = welded.ravel(), np.roll(welded, -1, axis=1).ravel()
    edge = np.minimum(a, b) << 32 | np.maximum(a, b)
    _, index, count = np.unique(edge, return_index=True, return_counts=True)
    open_edges = index[count == 1]
    adj = {}
    for e in open_edges:
        adj.setdefault(a[e], set()).add(b[e])
        adj.setdefault(b[e], set()).add(a[e])
    extra, additions, ids = [], [], []
    by_point = {point[v]: v for v in faces[open_edges // 3].ravel()}
    for e in open_edges:
        u, v, other = np.roll(faces[e // 3], -(e % 3))
        for joint in adj[a[e]] & adj[b[e]]:
            xyz = data[by_point[joint], :3]
            vec = data[v, :3] - data[u, :3]
            t = np.dot(xyz - data[u, :3], vec) / max(1e-20, np.dot(vec, vec))
            if 0 < t < 1 and np.linalg.norm(data[u, :3] + t * vec - xyz) < 1e-6:
                vertex = len(data) + len(extra)
                row = data[u] + t * (data[v] - data[u])
                row[:3] = xyz
                extra.append(row)
                faces[e // 3] = [u, vertex, other]
                additions.append([vertex, v, other])
                ids.append(source[e // 3])
                break
    if extra:
        data = np.vstack([data, extra])
        faces = np.vstack([faces, additions])
        source = np.r_[source, ids]
    return data, faces, source


def repair_back(scan, attr, body, body_source, edges, plan):
    """Carry intact shingle rows across the old sockets and join their outer boundary."""
    # Temporary caps make the boundary of the region to discard unambiguous.
    starts = np.cumsum([len(attr)] + [len(rim) for rim, _ in edges])
    data = np.vstack([attr, *[np.pad(rim, ((0, 0), (0, 5))) for rim, _ in edges]])
    faces = np.vstack([body, *[cap[:, ::-1] + start for (_, cap), start in zip(edges, starts)]])
    cap_id = len(scan['tri'])
    source = np.r_[body_source, np.full(len(faces) - len(body), cap_id, 'i4')]
    center = np.float32(plan['rawSymmetryZ'])
    carry_shingles(data, center)
    data, faces, source = mirror_upper(data, faces, source, center)
    if (source == cap_id).any():
        raise ValueError('A cut cap survived the dorsal repair')
    data, faces, source = conform_corners(data, faces, source)
    used, inverse = np.unique(faces, return_inverse=True)
    data = data[used]
    return dict(points=data[:, :3], normals=data[:, 3:6], uv=data[:, 6:],
                tri=inverse.reshape(-1, 3).astype('i4'), face_source=source,
                face_crest=np.zeros(len(faces), bool))
