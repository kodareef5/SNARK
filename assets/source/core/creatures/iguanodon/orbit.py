"""Bridge each socket to a convex cornea and a raised lid with a shared atlas island."""
from functools import lru_cache
from math import atan2, cos, pi, sin, sqrt

POLE = (.176, 2.374, 1.947+.020*sqrt(1-.85**2))
RADIUS = 104
C = .85
S = sqrt(1-C*C)


def pocket(mesh):
    from mathutils.bvhtree import BVHTree

    corners = [(l.uv.x*2048, (1-l.uv.y)*2048, 0) for l in mesh.uv_layers.active.data]
    tree = BVHTree.FromPolygons(corners, [p.loop_indices[:] for p in mesh.polygons], all_triangles=True)
    margin = RADIUS+14

    def clear(x, y):
        return tree.find_nearest((x, y, 0), margin)[0] is None

    if clear(1004, 1213):
        return 1004, 1213
    for y in range(margin, 2048-margin, 4):
        for x in range(margin, 2048-margin, 4):
            if clear(x, y):
                return x, y
    raise ValueError('The hide needs a free patch for the eye')


def fit(mesh):
    import bmesh
    import numpy as np

    cx, cy = pocket(mesh)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv = bm.loops.layers.uv.active

    def project(v):
        x, z, y = v.co
        return ((-z-1.947)*C-(abs(x)-.159)*S)/1.22, y-2.374

    def angle(v):
        u, h = project(v)
        return atan2(h, u) % (2*pi)

    for side in (1, -1):
        cut = [v for v in bm.verts if v.co.x*side > .06 and sum(t*t for t in project(v)) < .05**2]
        edge = {e.other_vert(v) for v in cut for e in v.link_edges} - set(cut)
        rim = sorted(edge, key=angle)
        if not all(bm.edges.get((v, rim[i-1])) for i, v in enumerate(rim)):
            raise ValueError('The eye opening needs a continuous edge')
        skin = {v: np.array(v.link_loops[0][uv].uv) for v in (*cut, *rim)}
        coords = np.array([(*project(v), 1) for v in cut])
        atlas = np.linalg.lstsq(coords, np.array([skin[v] for v in cut]), rcond=None)[0]
        bmesh.ops.delete(bm, geom=cut, context='VERTS')
        lens = {}

        def face(a, b, c, atlas=lens):
            f = bm.faces.new((a, c, b) if side > 0 else (a, b, c))
            f.smooth = True
            for corner in f.loops:
                corner[uv].uv = atlas[corner.vert]

        def ring(n, radius, lift):
            vertices = []
            for i in range(n):
                t = 2*pi*i/n
                u = .054*radius*cos(t)
                h = .042*radius*sin(t)*(1-.28*cos(t)**2) - .09*u
                d = .020 - 7.6*(u*u+h*h) + lift
                v = bm.verts.new((side*(.159 + C*d-S*u), -(1.947 + S*d+C*u), 2.374+h))
                vertices.append(v)
                lens[v] = ((cx+RADIUS*u/.054)/2048, 1-(cy-RADIUS*h/.049)/2048)
                skin[v] = (u/1.22, h, 1) @ atlas
            return vertices

        def bridge(inner, outer, atlas):
            # Select the shortest closed strip that does not fold the lid back over itself.
            @lru_cache(None)
            def stitch(i, j):
                if i == len(inner) and j == len(outer):
                    return 0., []
                a, b = inner[i % len(inner)], outer[j % len(outer)]
                best = float('inf'), []
                for di, dj, c in [(1, 0, inner[(i+1) % len(inner)]), (0, 1, outer[(j+1) % len(outer)])]:
                    if i+di > len(inner) or j+dj > len(outer):
                        continue
                    u, v = project(a)
                    x, y = project(b)
                    p, q = project(c)
                    if (x-u)*(q-v) <= (y-v)*(p-u):
                        continue
                    score, rest = stitch(i+di, j+dj)
                    score += (a.co-b.co).length
                    if score < best[0]:
                        best = score, [(a, b, c), *rest]
                return best

            start = min(range(len(outer)), key=lambda k: (inner[0].co-outer[k].co).length)
            outer = outer[start:] + outer[:start]
            _, faces = stitch(0, 0)
            if not faces:
                raise ValueError("The bridge crosses the eye")
            for a, b, c in faces:
                face(a, b, c, atlas)

        pole, = ring(1, 0, 0)
        dome = ring(8, .49, 0)
        lip = ring(12, .841, 0)
        lid = ring(12, 1, .007)
        for i, v in enumerate(dome):
            face(pole, dome[i-1], v)
        bridge(dome, lip, lens)
        bridge(lip, lid, lens)
        bridge(lid, rim, skin)
    bm.to_mesh(mesh)
    bm.free()
