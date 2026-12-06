"""Close the cut edges of the mouth lining while keeping its upper and lower skins separate."""
from collections import defaultdict
from mathutils import Vector


def close_mouth(points, weights, faces, uvs, normals, materials):
    # Points on the game mesh coincide at UV seams even when their skin weights differ.
    ids = {}
    points_at = [ids.setdefault(tuple(p), len(ids)) for p in points]
    edges = defaultdict(list)
    for face, tri in enumerate(faces):
        for k in range(3):
            u, v = (points_at[tri[i % 3]] for i in (k, k + 1))
            edges[min(u, v), max(u, v)].append((face, k, u < v))

    neighbours = [[] for _ in faces]
    rim = set()
    for links in edges.values():
        if len(links) == 1:
            rim.add(links[0][:2])
        elif len(links) == 2:
            (a, _, d), (b, _, e) = links
            neighbours[a].append((b, d == e))
            neighbours[b].append((a, d == e))

    reverse = {}
    groups = []
    for face in range(len(faces)):
        if face in reverse:
            continue
        group, todo = [], [face]
        reverse[face] = False
        while todo:
            i = todo.pop()
            group.append(i)
            for j, flip in neighbours[i]:
                if j not in reverse:
                    reverse[j] = reverse[i] ^ flip
                    todo.append(j)
        groups.append(group)

    for group in groups:
        added_from = len(faces)
        border = defaultdict(list)
        for i in group:
            flip = reverse[i]
            tri = faces[i]
            for k in range(3):
                if (i, k) in rim:
                    a, b = tri[k], tri[(k + 1) % 3]
                    a, b = (b, a) if flip else (a, b)
                    border[points_at[a]].append((a, b, i))
            if flip:
                tri[1], tri[2] = tri[2], tri[1]
                a, b = i * 3 + 1, i * 3 + 2
                uvs[a], uvs[b] = uvs[b], uvs[a]
                normals[a], normals[b] = normals[b], normals[a]

        while border:
            start = next(iter(border))
            cursor, loop = start, []
            while True:
                a, b, face = border[cursor].pop()
                if not border[cursor]:
                    del border[cursor]
                loop.append((a, b, face))
                cursor = points_at[b]
                if cursor == start:
                    break
            # Each rim takes its own interior patch. The lip's weights move the patch with its jaw.
            centre = sum((points[a] for a, _, _ in loop), Vector()) / len(loop)
            joined = defaultdict(float)
            inward = Vector()
            for a, _, i in loop:
                for name, share in weights[a]:
                    joined[name] += share
                inward += normals[i * 3]
            centre -= inward.normalized() * .0005
            pole = len(points)
            points.append(centre)
            ranked = sorted(joined.items(), key=lambda pair: -pair[1])[:4]
            total = sum(share for _, share in ranked)
            weights.append([(name, share / total) for name, share in ranked])
            for a, b, i in loop:
                faces.append([b, a, pole])
                norm = (points[a] - points[b]).cross(centre - points[b]).normalized()
                normals.extend([norm] * 3)
                uvs.extend([(.25, .5)] * 3)
                materials.append(1)

        closed = group + list(range(added_from, len(faces)))
        centre = points[faces[closed[0]][0]]
        volume = 0.
        for i in closed:
            a, b, c = (points[k] - centre for k in faces[i])
            volume += a.dot(b.cross(c))
        if volume < 0:
            for i in closed:
                tri = faces[i]
                tri[1], tri[2] = tri[2], tri[1]
                a, b = i * 3 + 1, i * 3 + 2
                uvs[a], uvs[b] = uvs[b], uvs[a]
                normals[a], normals[b] = normals[b], normals[a]
