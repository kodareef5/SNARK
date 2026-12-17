"""Fit mobile lips, oral lining, eyes, ears and tack to the placed quad skin."""
import heapq
from collections import defaultdict
from math import cos, pi, sin

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from frame import SCALE, place
from landmarks import EYES, EYE_RADIUS, HINGE, LIP, jaw_pivot, raw, unit


def cycle(ids):
    return zip(ids, ids[1:] + ids[:1])


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


class Skin:
    def __init__(self, body):
        self.points = list(raw([tuple(v.co) for v in body.data.vertices]))
        self.faces = [list(f.vertices) for f in body.data.polygons]
        self.role = ['coat'] * len(self.faces)
        self.groups = defaultdict(dict)
        self.seams = set()
        self.gaps = {}
        self.partners = {}
        for v in body.data.vertices:
            for group in v.groups:
                self.groups[body.vertex_groups[group.group].name][v.index] = group.weight

    def vertex(self, p, groups=(), gap=None):
        i = len(self.points)
        self.points.append(np.asarray(p))
        if gap is not None:
            self.gaps[i] = gap
        for g, w in groups:
            self.groups[g][i] = w
        return i

    def face(self, ids, role):
        self.faces.append(list(ids))
        self.role.append(role)

    def bridge(self, a, b, role):
        for (i, j), (k, l) in zip(cycle(a), cycle(b)):
            self.face([i, j, l, k], role)

    def mark(self, loop):
        self.seams.update(tuple(sorted(edge)) for edge in cycle(loop))

    def edges(self):
        edges = defaultdict(list)
        for fi, f in enumerate(self.faces):
            for a, b in cycle(f):
                edges[tuple(sorted((a, b)))].append(fi)
        return edges

    def finish(self, obj):
        used = sorted(set(i for f in self.faces for i in f))
        remap = {old: new for new, old in enumerate(used)}
        mesh = bpy.data.meshes.new('Fitted skin')
        mesh.from_pydata(place(np.array(self.points)[used]).tolist(), [],
                         [[remap[i] for i in f] for f in self.faces if f])
        names = list(dict.fromkeys(self.role))
        for name in names:
            mesh.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
        roles = [r for r, f in zip(self.role, self.faces) if f]
        for p, r in zip(mesh.polygons, roles):
            p.material_index = names.index(r)
            p.use_smooth = True
        marked = {tuple(sorted((remap[a], remap[b]))) for a, b in self.seams if a in remap and b in remap}
        for edge in mesh.edges:
            edge.use_seam = tuple(sorted(edge.vertices)) in marked
        obj.data = mesh
        obj.vertex_groups.clear()
        for name, weights in self.groups.items():
            group = obj.vertex_groups.new(name=name)
            for i, w in weights.items():
                if i in remap and w > 0:
                    group.add([remap[i]], float(w), 'REPLACE')
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        return obj, {remap[i]: (gap, remap[self.partners[i]]) for i, gap in self.gaps.items()}


def nearest_line(points, line):
    a = line[:-1]
    delta = np.diff(line, axis=0)
    diff = points[:, None] - a
    t = np.clip(np.sum(diff * delta, axis=2) / np.sum(delta * delta, axis=1), 0, 1)
    q = a + t[:, :, None] * delta
    d = np.linalg.norm(q - points[:, None], axis=2)
    near = d.argmin(1)
    arc = np.r_[0, np.cumsum(np.linalg.norm(delta, axis=1))]
    s = arc[near] + t[np.arange(len(near)), near] * np.diff(arc)[near]
    return d.min(1), s, arc


def contour(points, graph, line, start, end, blocked=()):
    d, _, _ = nearest_line(points, np.asarray(line))
    forbidden = set(blocked)
    cost, prev, queue = {start: 0}, {}, [(0, start)]
    while queue:
        total, i = heapq.heappop(queue)
        if i == end:
            break
        if total > cost[i]:
            continue
        for j, length in graph[i]:
            if j in forbidden:
                continue
            new = total + length * (1 + ((d[i] + d[j]) / .009) ** 2)
            if new < cost.get(j, np.inf):
                cost[j], prev[j] = new, i
                heapq.heappush(queue, (new, j))
    chain = [end]
    while chain[-1] != start:
        chain.append(prev[chain[-1]])
    return chain[::-1]


def mouth(s):
    points = np.array(s.points)
    edges = s.edges()
    graph = defaultdict(list)
    for a, b in edges:
        length = np.linalg.norm(points[a] - points[b])
        graph[a].append((b, length))
        graph[b].append((a, length))
    a, b = [int(np.argmin(np.linalg.norm(points - p, axis=1))) for p in (LIP[0], LIP[-1])]
    lip = contour(points, graph, LIP, a, b)
    rear_line = np.array([points[b], [-.17, .521, .33], [-.195, .526, .328],
                          [-.225, .529, .327], [-.25, .531, .325], [-.272, .533, .327], points[a]])
    back = contour(points, graph, rear_line, b, a, lip[1:-1])
    loop = lip + back[1:-1]
    cuts = {tuple(sorted(e)) for e in cycle(loop)}
    adj = defaultdict(list)
    for e, pair in edges.items():
        if e not in cuts and len(pair) == 2:
            i, j = pair
            adj[i].append(j)
            adj[j].append(i)
    seed = edges[tuple(sorted(lip[:2]))][0]
    patch = {seed}
    todo = [seed]
    while todo:
        for f in adj[todo.pop()]:
            if f not in patch:
                patch.add(f)
                todo.append(f)
    if len(patch) > len(s.faces) // 2:
        patch = set(range(len(s.faces))) - patch
    if len(patch) < 3:
        raise ValueError('The lower jaw must enclose the chin')
    # Equal arc spacing keeps the upper and lower cut paired under rigging.
    _, _, arc = nearest_line(points[lip], LIP)
    along = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points[lip], axis=0), axis=1))]
    targets = np.stack([np.interp(along / along[-1] * arc[-1], arc, LIP[:, j]) for j in range(3)], 1)
    for i, p in zip(lip, targets):
        s.points[i] = .35 * points[i] + .65 * p
    lower = [a] + [s.vertex(s.points[i]) for i in lip[1:-1]] + [b]
    moved = dict(zip(lip, lower))
    for f in patch:
        s.faces[f] = [moved.get(i, i) for i in s.faces[f]]
    for i in {i for f in patch for i in s.faces[f]}:
        s.groups['jaw_hint'][i] = smooth((s.points[i][2] - .316) / .028)
    # New chin rows follow the lip cut so its underside cannot cross the mouth floor.
    for f in patch:
        s.faces[f] = []
    chin = lower + back[1:-1]
    old = chin
    center = np.array([-.220, .518, .365])
    for radius in (.78, .52, .28):
        new = []
        for i in chin:
            p = center + radius*(s.points[i]-center)
            p[1] -= .005*sin(pi*radius)
            new.append(s.vertex(p, [('jaw_hint', smooth((p[2]-.316)/.028))]))
        s.bridge(old, new, 'coat')
        old = new
    pole = s.vertex(center, [('jaw_hint', 1)])
    for i, j in cycle(old):
        s.face([i, j, pole], 'coat')
    # Both sheets share the rear wall and the corner at each commissure.
    rear = [s.vertex((1-t) * s.points[b] + t * s.points[a] + [0, .003, -.006*sin(pi*t)],
                     [('jaw_hint', .24)]) for t in (.18, .36, .5, .64, .82)]
    for border, sign, role in [(lip, 1, 'gum_upper'), (lower, -1, 'gum_lower')]:
        ring = border + rear
        s.mark(ring)
        center = np.array([-.220, .541, .364])
        old = ring
        for radius in (.84, .68, .50, .32, .16):
            new = []
            for i in ring:
                p = center + (s.points[i]-center)*radius
                p[1] += (.0115 if sign > 0 else -.0015) * (1-radius)
                if sign < 0:
                    p[1] += .002*sin(pi*radius)
                new.append(s.vertex(p, [('jaw_hint', 1. if sign < 0 else 0.)]))
            s.bridge(old, new, role)
            old = new
        pole = s.vertex(center + [0, .0115 if sign > 0 else -.0015, 0], [('jaw_hint', 1. if sign < 0 else 0.)])
        for i, j in cycle(old):
            s.face([i, j, pole], role)
    floors = {name: oral_height(s, name) for name in ('gum_lower', 'gum_upper')}
    dentition(s, floors)
    tongue(s, floors['gum_lower'])
    print(f'Mouth follows {len(lip)} lip vertices around {len(patch)} chin faces')


def oral_height(s, role):
    tris = []
    for face, name in zip(s.faces, s.role):
        if name == role:
            tris.extend([[face[0], a, b] for a, b in zip(face[1:-1], face[2:])])
    xyz = np.array(s.points)[tris]
    planar = xyz[:, :, (0, 2)]
    delta = planar[:, 1:] - planar[:, :1]
    inverse = np.linalg.pinv(delta)

    def height(x, z):
        uv = np.einsum('ij,ijk->ik', np.array([x, z]) - planar[:, 0], inverse)
        bary = np.column_stack([1-uv.sum(1), uv])
        fi = np.argmax(bary.min(1))
        return float(bary[fi] @ xyz[fi, :, 1])

    return height


def dentition(s, floors):
    for upper in (False, True):
        h = -1 if upper else 1
        gum = floors['gum_upper' if upper else 'gum_lower']
        weight = [] if upper else [('jaw_hint', 1)]
        for side in (-1, 1):
            bounds = np.array([.10, .32, .53, .74, .95, 1.15, 1.31, 1.45, 1.565])
            if not upper:
                bounds[4:6] -= .06
            rows = []
            rx, rz = (.042, .059) if upper else (.036, .054)
            for a in bounds:
                x, z = -.222 + side*rx*cos(a), .349 + rz*sin(a)
                radial = unit([side*cos(a), 0, sin(a)])
                row = []
                for hroot, width in [(-.0035, -.0025), (-.0035, .0025),
                                     (-.0010, .0025), (-.0010, -.0025)]:
                    p = np.array([x, 0, z])+width*radial
                    p[1] = gum(p[0], p[2])+h*hroot
                    row.append(s.vertex(p, weight))
                rows.append(row)
            s.face(rows[0], 'teeth')
            s.face(rows[-1], 'teeth')
            for j, (near, far) in enumerate(zip(rows, rows[1:])):
                for k in (0, 1, 3):
                    k2 = (k+1) % 4
                    s.face([near[k], near[k2], far[k2], far[k]], 'teeth')
                root = [near[2], near[3], far[3], far[2]]
                c = np.mean([s.points[i] for i in root], axis=0)
                base = gum(c[0], c[2])
                height = .010 if j == 4 else (.0048 if j < 4 else .0038)
                if upper:
                    height = min(height, max(.0025, base-(.5305-.05*(c[0]+.222))))
                old = root
                profile = [(.74, .16), (.41, .74)] if j == 4 else [(.63, .44)]
                for width, relative in profile:
                    ring = []
                    for i in root:
                        p = c + width*(s.points[i]-c)
                        p[1] = gum(p[0], p[2])+h*height*relative
                        ring.append(s.vertex(p, weight))
                    s.bridge(old, ring, 'teeth')
                    old = ring
                p = c + [0, 0, -.00045]
                p[1] = base+h*height
                tip = s.vertex(p, weight)
                for i, k in cycle(old):
                    s.face([i, k, tip], 'teeth')


def tongue(s, floor):
    rings = []
    for t, rx, ry in [(0, .009, .004), (.16, .020, .005), (.35, .022, .0055),
                      (.60, .020, .0055), (.80, .017, .005), (.93, .011, .004), (1, .003, .0028)]:
        ring = []
        for j in range(12):
            a = 2*pi*j/12
            x = -.220-.004*t + rx*cos(a)
            z = .346 + t*.053
            y = floor(x, z) - .0012 + (1+sin(a))*ry
            y -= .0012 * max(0, sin(a))**8
            ring.append(s.vertex([x, y, z], [('jaw_hint', 1), ('tongue_hint', 1)]))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        s.bridge(a, b, 'tongue')
    for ring in (rings[0], rings[-1]):
        s.face(ring, 'tongue')


def patch_loop(s, fs):
    border = defaultdict(list)
    for i in fs:
        for a, b in cycle(s.faces[i]):
            border[tuple(sorted((a, b)))].append((a, b))
    chain = defaultdict(list)
    for pair in border.values():
        if len(pair) == 1:
            a, b = pair[0]
            chain[a].append(b)
            chain[b].append(a)
    if any(len(neighbors) != 2 for neighbors in chain.values()):
        raise ValueError(f'Patch border branches at {[(i, len(n)) for i, n in chain.items() if len(n) != 2]}')
    loop = [next(iter(chain))]
    loop.append(chain[loop[0]][0])
    while True:
        a, b = chain[loop[-1]]
        nxt = b if a == loop[-2] else a
        if nxt == loop[0]:
            break
        loop.append(nxt)
    if len(loop) != len(chain):
        raise ValueError('Patch has a second border')
    return loop


def eye(s, sculpt, name, iris, direction):
    iris = np.asarray(iris)
    up = unit(np.array([0, 1, 0])-direction*direction[1])
    right = unit(np.cross(up, direction))
    center = iris - direction*EYE_RADIUS
    centers = np.array([np.mean([s.points[i] for i in f], axis=0) if f else [9, 9, 9] for f in s.faces])
    diff = centers - iris
    x, y = diff @ right, diff @ up
    radius = (x/.024)**2+(y/.019)**2
    patch = np.where((radius < 1) & (np.abs(diff @ direction) < .025))[0]
    hole = patch_loop(s, patch)
    for fi in patch:
        s.faces[fi] = []
    angles = np.unwrap([np.arctan2((s.points[i]-iris) @ up/.019, (s.points[i]-iris) @ right/.024) for i in hole])
    winding = 1 if angles[-1] > angles[0] else -1
    # Match the socket to the almond-shaped opening picked on the original eyelids.
    regular = angles[0] + winding*2*pi*np.arange(len(hole))/len(hole)
    angles = .55 * angles + .45 * regular
    rim = []
    for r, material in [(1.42, 'coat'), (1.12, 'coat'), (.94, 'lid'), (.86, 'eye_rim')]:
        new = []
        for j in range(len(hole)):
            a = angles[j]
            x = .0115/SCALE*cos(a)*r
            y = .0068/SCALE*sin(a)*(.64+.36*abs(sin(a)))*r - .055*x
            z = np.sqrt(max(.0000002, EYE_RADIUS**2-x*x-y*y))
            p = center + right*x + up*y + direction*(z+.0006)
            start = place([p+direction*.06])[0]
            ray = unit(place([p])[0]-start)
            ok, hit, _, _ = sculpt.ray_cast(Vector(start), Vector(ray), distance=.13)
            if not ok:
                raise ValueError('Lid ray missed the head')
            surface = raw([hit])[0]
            relief = float((surface-p) @ direction)
            if r >= 1.12:
                depth = max(relief, 0) if x*x+y*y < EYE_RADIUS**2 else relief
                p += direction*(depth+.0002)
            elif r > .9:
                p += direction*max(0, relief)*.6
            new.append(s.vertex(p))
        s.bridge(rim or hole, new, material)
        rim = new
    s.mark(rim)
    inner = [s.vertex(s.points[i]-direction*.011) for i in rim]
    s.bridge(rim, inner, 'eye_rim')
    s.face(inner, 'throat')
    rings = []
    for v in range(1, 8):
        polar = pi*v/8
        ring = []
        for j in range(14):
            a = 2*pi*j/14
            n = direction*cos(polar)+sin(polar)*(right*cos(a)+up*sin(a))
            ring.append(s.vertex(center+EYE_RADIUS*n, [(name, 1)]))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        s.bridge(a, b, name)
    for ring, sign in ((rings[0], 1), (rings[-1], -1)):
        pole = s.vertex(center+direction*EYE_RADIUS*sign, [(name, 1)])
        for i, j in cycle(ring):
            s.face([i, j, pole], name)


def ear(s, side):
    name = 'ear_l' if side > 0 else 'ear_r'
    origin = np.array([-.121, .71, .260]) if side > 0 else np.array([-.290, .72, .251])
    direction = unit([side, .58, 0])
    centers = np.array([np.mean([s.points[i] for i in f], axis=0) if f else [9, 9, 9] for f in s.faces])
    eligible = (centers[:, 1] > .658) & (centers[:, 2] > .198) & (centers[:, 2] < .306)
    ids = set(np.where(eligible & ((centers-origin) @ direction > 0))[0])
    edges = s.edges()
    todo = [max(ids, key=lambda i: (centers[i]-origin) @ direction)]
    patch = set(todo)
    while todo:
        for edge in cycle(s.faces[todo.pop()]):
            for i in edges[tuple(sorted(edge))]:
                if i in ids and i not in patch:
                    patch.add(i)
                    todo.append(i)
    for _ in range(4):
        boundary = defaultdict(int)
        for edge, pair in edges.items():
            if len(pair) == 2 and sum(i in patch for i in pair) == 1:
                for v in edge:
                    boundary[v] += 1
        pinched = {v for v, n in boundary.items() if n > 2}
        if not pinched:
            break
        patch.update(i for i, f in enumerate(s.faces) if any(v in pinched for v in f))
    # Close the small voxel opening at the pinna before replacing the free flap.
    boundary = defaultdict(list)
    for (a, b), pair in edges.items():
        if len(pair) == 1:
            boundary[a].append(b)
            boundary[b].append(a)
    seam_verts = {v for f in patch for v in s.faces[f]}
    starts = set(boundary) & seam_verts
    while starts:
        loop = [starts.pop()]
        loop.append(boundary[loop[0]][0])
        while True:
            a, b = boundary[loop[-1]]
            nxt = b if a == loop[-2] else a
            if nxt == loop[0]:
                break
            loop.append(nxt)
        starts.difference_update(loop)
        s.face(loop, 'coat')
        if all(v in seam_verts for v in loop):
            patch.add(len(s.faces)-1)
    root = patch_loop(s, patch)
    for i in patch:
        s.faces[i] = []
    s.mark(root)
    for i in root:
        s.groups[name][i] = .25
    # Cross-sections follow the folded pinna from its outer cartilage to the hanging tip.
    stations = [
        (.004, .012, -.001, .022, .0115), (.012, .014, -.001, .027, .0080),
        (.023, .012, -.002, .028, .0053), (.032, .005, 0, .025, .0039),
        (.037, -.006, .003, .020, .0028), (.039, -.018, .009, .013, .0022),
        (.040, -.028, .014, .0055, .0018),
    ]
    previous = np.array([s.points[i] for i in root])
    # Round out the cut ring where folded source cartilage doubled back on itself.
    for _ in range(3):
        previous = .54*previous + .23*(np.roll(previous, 1, axis=0)+np.roll(previous, -1, axis=0))
    for i, p in zip(root, previous):
        s.points[i] = p
    old = root
    indexes = np.arange(len(root))
    angles = indexes * (2*pi / len(root))
    for k, (out, height, depth, span, radius) in enumerate(stations):
        before = stations[max(0, k-1)]
        after = stations[min(k+1, len(stations)-1)]
        transverse = unit([-side*(after[1]-before[1]), after[0]-before[0], 0])
        c = origin + [side*out, height, depth]
        ring = (c + np.outer(np.cos(angles)*span, [-side*.51, -.53, 1.]) +
                np.outer(np.sin(angles)*radius + .0035*np.sin(angles)**2, transverse))
        opts = [np.roll(view, j, axis=0) for view in (ring, ring[::-1]) for j in range(len(root))]
        ring = min(opts, key=lambda p: np.linalg.norm(p-previous, axis=1).sum())
        if k == 0:
            ring = .50*previous + .50*ring
        elif k == 1:
            ring = .17*previous + .83*ring
        group = [(name, min(1, .45+.16*k))]
        new = [s.vertex(p, group) for p in ring]
        s.bridge(old, new, 'coat')
        # A seam follows each free edge down to the clipped tip.
        for j in (np.argmin(ring[:, 2]), np.argmax(ring[:, 2])):
            s.seams.add(tuple(sorted((old[j], new[j]))))
        old, previous = new, ring
    s.mark(old)
    tip = s.vertex(previous.mean(0)+[0, -.001, .001], [(name, 1)])
    for i, j in cycle(old):
        s.face([i, j, tip], 'coat')


def closed_band(s, rows, role):
    for a, b in cycle(rows):
        s.bridge(a, b, role)
    s.mark(rows[0])
    s.mark([r[0] for r in rows])


class Coat:
    def __init__(self, body):
        mesh = body.data
        mesh.calc_loop_triangles()
        self.pos = np.array([v.co[:] for v in mesh.vertices])
        self.normals = np.array([v.normal[:] for v in mesh.vertices])
        self.tri = np.array([t.vertices[:] for t in mesh.loop_triangles])
        self.tree = BVHTree.FromPolygons(self.pos, self.tri, all_triangles=True)

    def project(self, p):
        point, _, face, _ = self.tree.find_nearest(Vector(p))
        point = np.array(point)
        ids = self.tri[face]
        corners = self.pos[ids] - point
        w = np.linalg.norm(np.cross(np.roll(corners, 1, axis=0), np.roll(corners, -1, axis=0)), axis=1)
        return point, unit(w @ self.normals[ids])

    def radial(self, center, direction):
        point, _, _, _ = self.tree.ray_cast(Vector(center), Vector(direction))
        if point is None:
            raise ValueError('Section ray missed the coat')
        return np.array(point)


def band(s, coat, center, axis, width, inner, outer, group, role, steps):
    right = unit(np.cross(axis, [0, 0, -1]))
    dorsal = unit(np.cross(axis, right))

    def section(angle):
        return coat.radial(center, cos(angle) * right + sin(angle) * dorsal)

    angles = np.linspace(0, 2 * pi, 361)
    outline = np.array([section(a) for a in angles])
    arc = np.r_[0., np.cumsum(np.linalg.norm(np.diff(outline, axis=0), axis=1))]
    angles = np.interp(np.linspace(0, arc[-1], 321), arc, angles)
    centerline = np.array([section(a) for a in angles[:-1]])
    original = centerline.copy()
    # Let the band slide along the neck to smooth the edge over the throat folds.
    if role == 'collar':
        for _ in range(16):
            mean = .5 * (np.roll(centerline, 5, axis=0) + np.roll(centerline, -5, axis=0))
            centerline = np.array([coat.project(p)[0] for p in .43 * centerline + .55 * mean + .02 * original])
    tangents = np.roll(centerline, -2, axis=0) - np.roll(centerline, 2, axis=0)
    across = []
    for mid, tangent in zip(centerline, tangents):
        mid, normal = coat.project(mid)
        along = unit(np.cross(normal, tangent))
        along *= np.sign(along @ axis)
        across.append([coat.project(mid + h * width * along) for h in (-.5, 0, .5)])
    across.append(across[0])
    outline = np.array(across)[:, :, 0]
    # Spend stations on folds and keep the long, flat spans below 15 mm.
    indexes = list(range(0, 321, 20))
    while len(indexes) - 1 < steps:
        worst, split = -1., None
        for i, j in zip(indexes, indexes[1:]):
            if j - i < 2:
                continue
            t = np.arange(1, j - i) / (j - i)
            chord = outline[i] + t[:, None, None] * (outline[j] - outline[i])
            error = np.linalg.norm(outline[i+1:j] - chord, axis=2).max(axis=1)
            length = np.linalg.norm(outline[j] - outline[i], axis=1).max()
            error += .08 * max(0, length - .011) * 4 * t * (1-t)
            k = np.argmax(error)
            if error[k] > worst:
                worst, split = error[k], i + 1 + k
        indexes.append(split)
        indexes.sort()

    rows = []
    throat = None
    for k in indexes[:-1]:
        strip = across[k]
        corners = [point + n * inner for point, n in strip]
        corners += [point + n * outer for point, n in reversed(strip)]
        gaps = [inner] * len(strip) + [outer] * len(strip)
        ids = [s.vertex(p, [(group, 1)], gap) for p, gap in zip(raw(corners), gaps)]
        for v, w in zip(ids, reversed(ids)):
            s.partners[v] = min(v, w)
        rows.append(ids)
        if throat is None or abs(angles[k] - 1.5 * pi) < throat[0]:
            throat = (abs(angles[k] - 1.5 * pi), *strip[0])
    closed_band(s, rows, role)
    return throat[1:]


def collar(s, coat):
    axis = unit([.27, -.81, .53])
    anchor, normal = band(s, coat, np.array([.067, -.272, .450]), axis,
                          .025, .00165, .00335, 'collar', 'collar', 56)
    down = unit(np.array([0, 0, -1]) + normal * normal[2])
    side = unit(np.cross(normal, down))
    radius, wire = .012, .00175
    center = anchor + (radius - .0025) * down
    rows = []
    for a in np.arange(18) * 2 * pi / 18:
        radial = cos(a) * down + sin(a) * side
        foot, n = coat.project(center + radius * radial)
        in_plane = unit(radial - n * (radial @ n))
        line = foot + (wire + .00025) * n
        ring = [line + wire * (cos(b) * in_plane + sin(b) * n) for b in np.arange(6) * 2 * pi / 6]
        gaps = [wire + .00025 + wire * sin(b) for b in np.arange(6) * 2 * pi / 6]
        ids = [s.vertex(p, [('collar', 1)], gap) for p, gap in zip(raw(ring), gaps)]
        s.partners.update(dict.fromkeys(ids, ids[0]))
        rows.append(ids)
    closed_band(s, rows, 'ring')


def pack(s, sculpt, coat):
    band(s, coat, np.array([.025, .025, .356]), np.array([0., 1., 0.]),
         .019, .0019, .00335, 'pack', 'pack_trim', 52)

    rings = []
    for z, f in [(-.004, .87), (.001, 1.), (.019, 1.), (.028, .92), (.033, .75)]:
        ring = []
        for j in range(20):
            a = 2*pi*j/20
            x = .063*np.sign(cos(a))*abs(cos(a))**.52*f
            y = .092*np.sign(sin(a))*abs(sin(a))**.52*f+.025
            hit, pt, _, _ = sculpt.ray_cast(Vector([x, y, 1]), Vector([0, 0, -1]), distance=.75)
            if not hit:
                raise ValueError('Pack ray missed the back')
            ring.append(s.vertex(raw([[x, y, pt.z+z]])[0], [('pack', 1)]))
        rings.append(ring)
    for i, (a, b) in enumerate(zip(rings, rings[1:])):
        s.bridge(a, b, 'pack_trim' if i == 2 else 'pack')
    for i in (0, -1):
        center = np.mean([s.points[j] for j in rings[i]], axis=0)
        center[1] += .008 if i else 0
        pole = s.vertex(center, [('pack', 1)])
        for a, b in cycle(rings[i]):
            s.face([a, b, pole], 'pack')
    # The raised flap and small brass catch face the withers.
    for w, y, h, role in [(.044, -.035, .0035, 'pack_trim'), (.010, -.051, .005, 'ring')]:
        row = []
        for elevation in (0, h):
            loop = []
            for dx, dy in [(-w, -.006), (w, -.006), (w, .006), (-w, .006)]:
                x = dx
                hit, pt, _, _ = sculpt.ray_cast(Vector([x, y+dy, 1]), Vector([0, 0, -1]), distance=.75)
                if not hit:
                    raise ValueError('Flap ray missed the back')
                loop.append(s.vertex(raw([[x, y+dy, pt.z+.034+elevation]])[0], [('pack', 1)]))
            if row:
                s.bridge(row, loop, role)
            s.face(loop, role)
            row = loop


def augment(body, sculpt):
    skin = Skin(body)
    mouth(skin)
    for name, (iris, aim) in EYES.items():
        eye(skin, sculpt, name, iris, aim)
    for side in (-1, 1):
        ear(skin, side)
    coat = Coat(body)
    collar(skin, coat)
    pack(skin, sculpt, coat)
    return skin.finish(body)
