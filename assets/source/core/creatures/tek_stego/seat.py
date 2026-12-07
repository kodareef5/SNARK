"""Build the Tek Stego's throne between its plate rows, in bind space: seat.py OUT [--surface DIR].

A leather pad follows the armour's outer envelope. The seat, its reclined back, the armrests with their grips and the
foot treads stand on it. Leather bands round the plates beside and behind the seat are strapped to the throne, and the
girth runs under the barrel. Every part rides the seat bone. OUT receives one set of raw arrays per level and meta.json.
"""
import argparse
import json
from pathlib import Path

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.interpolate import RegularGridInterpolator
from scipy.ndimage import gaussian_filter, maximum_filter
from scipy.spatial import ConvexHull

HERE = Path(__file__).resolve().parent
# Regions of the native saddle atlas, as u, v, width, height with v = 0 at the picture's first row.
LEATHER, WOOD, METAL = (.03, .25, .62, .70), (.72, .31, .25, .65), (.72, .03, .25, .20)
COLOURS = {LEATHER: 0x4a2c16, WOOD: 0x5a3a1c, METAL: 0x3a3f44}


def outline(grid, every=1):
    """The points around a grid's edge, in order, every `every`th one."""
    n, m = grid.shape[:2]
    ring = ([(0, j) for j in range(m)] + [(i, m - 1) for i in range(1, n)]
            + [(n - 1, j) for j in range(m - 2, -1, -1)] + [(i, 0) for i in range(n - 2, 0, -1)])
    ring = np.array(ring[::every])
    return grid[ring[:, 0], ring[:, 1]]


def unit(v):
    return v / np.maximum(1e-12, np.linalg.norm(v, axis=-1, keepdims=True))


def smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def scene_of(points, tri):
    scene = EmbreeScene()
    TriangleMesh(scene, np.asarray(points, 'f4'), np.asarray(tri))
    return scene


def cast(scene, origins, directions):
    hit = scene.run(np.asarray(origins, 'f4'), np.asarray(directions, 'f4'), output=1)
    if (hit['primID'] < 0).any():
        raise ValueError('A saddle ray missed its surface')
    return hit['tfar']


class Build:
    """Vertices, texture coordinates and triangles of one level."""

    def __init__(self):
        self.points, self.uv, self.tri, self.colour = [], [], [], []
        self.count = 0

    def add(self, points, uv, region, tri):
        u0, v0, du, dv = region
        self.tri.append(np.asarray(tri) + self.count)
        self.points.append(np.asarray(points, 'f8').reshape(-1, 3))
        uv = np.asarray(uv, 'f8').reshape(-1, 2)
        self.uv.append(np.column_stack([u0 + du * uv[:, 0], v0 + dv * uv[:, 1]]))
        self.colour.append(np.full(len(uv), COLOURS[region]))
        self.count += len(uv)

    def solid(self, mark):
        """Turn the triangles added since `mark`, one closed piece, to face outwards."""
        points = np.vstack(self.points)
        tri = np.vstack(self.tri[mark:])
        a, b, c = (points[tri[:, k]] for k in range(3))
        if np.einsum('ij,ij->', a, np.cross(b, c)) < 0:
            self.tri[mark:] = [t[:, ::-1] for t in self.tri[mark:]]

    def grid(self, points, uv, region, wrap=False):
        """Quads between consecutive rows and columns; uv runs 0 to 1 inside the atlas region."""
        n, m = points.shape[:2]
        cols = m if wrap else m - 1
        i, j = np.meshgrid(np.arange(n - 1), np.arange(cols), indexing='ij')
        a = (i * m + j).ravel()
        b = (i * m + (j + 1) % m).ravel()
        quads = np.stack([a, b, b + m, a + m], -1)
        self.add(points, uv, region, np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]]))

    def fan(self, centre, ring, region, flip):
        k = np.arange(len(ring))
        tri = np.column_stack([np.zeros(len(k), int), 1 + k, 1 + (k + 1) % len(k)])
        u = .5 + .5 * np.cos(2 * np.pi * k / len(k))
        uv = np.vstack([[.5, .5], np.column_stack([u, np.full(len(k), .5)])])
        self.add(np.vstack([centre, ring]), uv, region, tri[:, ::-1] if flip else tri)

    def rod(self, path, radius, region, sides):
        """A round rod along a path, capped at both ends; its frame is carried along the path so it never twists."""
        mark = len(self.tri)
        path = np.asarray(path, 'f8')
        tangent = unit(np.gradient(path, axis=0))
        side = np.zeros_like(path)
        side[0] = unit(np.cross(tangent[0], [0, 1., 0] if abs(tangent[0][1]) < .9 else [1., 0, 0]))
        for k in range(1, len(path)):
            side[k] = unit(side[k - 1] - (side[k - 1] @ tangent[k]) * tangent[k])
        up = np.cross(tangent, side)
        a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
        ring = path[:, None] + radius * (np.cos(a)[None, :, None] * side[:, None] + np.sin(a)[None, :, None] * up[:, None])
        uv = np.stack(np.meshgrid(np.linspace(0, 1, len(path)), np.linspace(0, 1, sides), indexing='ij'), -1)
        self.grid(ring, uv, region, wrap=True)
        self.fan(path[0], ring[0], region, flip=True)
        self.fan(path[-1], ring[-1], region, flip=False)
        self.solid(mark)

    def tube(self, path, radius, region, sides):
        mark = len(self.tri)
        path = np.asarray(path, 'f8')
        tangent = unit(np.gradient(path, axis=0))
        side = unit(np.cross(tangent, [0, 0, 1.]) + [1e-6, 0, 0])
        up = np.cross(side, tangent)
        a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
        ring = path[:, None] + radius * (np.cos(a)[None, :, None] * side[:, None] + np.sin(a)[None, :, None] * up[:, None])
        uv = np.stack(np.meshgrid(np.linspace(0, 1, len(path)), np.linspace(0, 1, sides), indexing='ij'), -1)
        self.grid(ring, uv, region, wrap=True)
        self.fan(path[0], ring[0], region, flip=False)
        self.fan(path[-1], ring[-1], region, flip=True)
        self.solid(mark)

    def welt(self, loop, radius, region, sides, outward):
        """A closed tube along a loop, a rolled edge; `outward` is a direction away from what it edges, per point."""
        mark = len(self.tri)
        loop = np.asarray(loop, 'f8')
        tangent = unit(np.roll(loop, -1, axis=0) - np.roll(loop, 1, axis=0))
        side = unit(outward - (outward * tangent).sum(-1, keepdims=True) * tangent)
        up = np.cross(tangent, side)
        a = np.linspace(0, 2 * np.pi, sides, endpoint=False)
        ring = loop[:, None] + radius * (np.cos(a)[None, :, None] * side[:, None] + np.sin(a)[None, :, None] * up[:, None])
        ring = np.concatenate([ring, ring[:1]])
        uv = np.stack(np.meshgrid(np.linspace(0, 1, len(ring)), np.linspace(0, 1, sides), indexing='ij'), -1)
        self.grid(ring, uv, region, wrap=True)
        self.solid(mark)

    def slab(self, top, bottom, uv, region):
        """A closed sheet: the top grid, the bottom grid and the strip around their edge."""
        mark = len(self.tri)
        n, m = top.shape[:2]
        self.grid(top, uv, region)
        self.grid(bottom[:, ::-1], uv[:, ::-1], region)
        ring = ([(0, j) for j in range(m)] + [(i, m - 1) for i in range(1, n)]
                + [(n - 1, j) for j in range(m - 2, -1, -1)] + [(i, 0) for i in range(n - 2, 0, -1)])
        ring = np.array(ring + ring[:1])
        loop = np.stack([top[ring[:, 0], ring[:, 1]], bottom[ring[:, 0], ring[:, 1]]], 1)
        s = np.stack(np.meshgrid(np.linspace(0, 1, len(loop)), [0, .06], indexing='ij'), -1)
        self.grid(loop, s, region)
        self.solid(mark)

    def block(self, centre, half, region):
        """An axis-aligned box with its own vertices on each face."""
        sign = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]])
        for axis in range(3):
            u, v = [k for k in range(3) if k != axis]
            for s in (-1, 1):
                quad = np.zeros((4, 3))
                quad[:, axis] = s
                quad[:, u], quad[:, v] = sign[:, 0], sign[:, 1]
                tri = np.array([[0, 1, 2], [0, 2, 3]])
                normal = np.cross(quad[1] - quad[0], quad[2] - quad[0])
                if normal[axis] * s < 0:
                    tri = tri[:, ::-1]
                self.add(centre + quad * half, (sign + 1) / 2, region, tri)

    def mesh(self):
        points = np.vstack(self.points)
        tri = np.vstack(self.tri).astype('u4')
        corners = points[tri]
        face = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
        normals = np.zeros_like(points)
        for k in range(3):
            np.add.at(normals, tri[:, k], face)
        return dict(points=points.astype('f4'), tri=tri, uv=np.vstack(self.uv).astype('f4'),
                    normals=unit(normals).astype('f4'), colour=np.concatenate(self.colour))


class Seat:
    def __init__(self, plan, low):
        self.plan = plan
        count = int(low['exterior_count'])
        tri = low['tri'][:count]
        self.armour = scene_of(low['points'], tri[low['face_plate'][:count] < 0])
        self.mid, self.axis = plan['midline'], plan['axisHeight']
        self.hip = np.asarray(plan['hip'], 'f8')
        b = plan['blanket']
        # The outer armour radius about the barrel axis, closed over the gaps between shingles and smoothed.
        theta = np.radians(np.linspace(-b['halfAngle'] - 4, b['halfAngle'] + 4, 161))
        z = np.linspace(-b['length'] / 2 - .06, b['length'] / 2 + .06, 121) + self.hip[2] + b['centre']
        t, zz = np.meshgrid(theta, z, indexing='ij')
        r = self.radius(t, zz)
        step = (theta[1] - theta[0]) * np.median(r), z[1] - z[0]
        reach = [max(1, int(round(plan['bridge'] / s))) | 1 for s in step]
        closed = gaussian_filter(maximum_filter(r, size=reach, mode='nearest'), [k / 2 for k in reach], mode='nearest')
        # A wider peak filter keeps a ridge between samples under the cover.
        self.field = RegularGridInterpolator((theta, z), np.maximum(closed, maximum_filter(r, size=5, mode='nearest')))
        self.cover = None

    def radius(self, theta, z):
        direction = np.stack([np.sin(theta), np.cos(theta), np.zeros_like(theta)], -1).reshape(-1, 3)
        centre = np.column_stack([np.full(direction.shape[0], self.mid), np.full(direction.shape[0], self.axis), np.ravel(z)])
        return (4 - cast(self.armour, centre + 4 * direction, -direction)).reshape(np.shape(theta))

    def lay(self, theta, z, lift):
        r = self.field(np.stack([theta, z], -1)) + lift
        return np.stack([self.mid + r * np.sin(theta), self.axis + r * np.cos(theta), z], -1)

    def edges(self, build, sides, every):
        """A steel edge round the blanket and a rolled leather edge round the seat."""
        for grid, radius, region in ((self.blanket_top, .009, METAL), (self.seat_top, .011, LEATHER)):
            loop = outline(grid, every)
            centre = grid.reshape(-1, 3).mean(0)
            build.welt(loop, radius, region, sides, loop - centre)

    def blanket(self, build, n, m):
        p = self.plan['blanket']
        b = np.linspace(-1, 1, m)
        corner = p['corner']
        over = np.maximum(0, np.abs(b) - (1 - corner))
        width = 1 - corner + np.sqrt(np.maximum(0, corner * corner - over * over))
        a = np.linspace(-1, 1, n)[:, None] * width[None, :]
        theta = a * np.radians(p['halfAngle'])
        z = np.broadcast_to(self.hip[2] + p['centre'] + b * p['length'] / 2, a.shape)
        top = self.lay(theta, z, p['lift'] + p['thickness'])
        bottom = self.lay(theta, z, p['lift'])
        uv = np.stack([(a + 1) / 2, np.broadcast_to((b + 1) / 2, a.shape)], -1)
        build.slab(top, bottom, uv, LEATHER)
        self.blanket_top = top
        fine = self.lay(*np.meshgrid(np.radians(np.linspace(-p['halfAngle'], p['halfAngle'], 81)),
                                     self.hip[2] + p['centre'] + np.linspace(-1, 1, 81) * p['length'] / 2,
                                     indexing='ij'), p['lift'] + p['thickness'])
        i, j = np.meshgrid(np.arange(80), np.arange(80), indexing='ij')
        q = (i * 81 + j).ravel()
        quads = np.stack([q, q + 1, q + 82, q + 81], -1)
        self.cover = scene_of(fine.reshape(-1, 3), np.concatenate([quads[:, :3], quads[:, [0, 2, 3]]]))

    def floor(self, x, z):
        """The blanket's top below a plan position, or the armour's beyond the blanket."""
        origin = np.column_stack([np.ravel(x), np.full(np.size(x), 6.), np.ravel(z)]).astype('f4')
        down = np.tile([0, -1., 0], (np.size(x), 1)).astype('f4')
        hit = self.cover.run(origin, down, output=1)
        depth, miss = hit['tfar'].astype('f8'), hit['primID'] < 0
        if miss.any():
            depth[miss] = cast(self.armour, origin[miss], down[miss])
        return (6 - depth).reshape(np.shape(x))

    def seat(self, build, n, m):
        p = self.plan['seat']
        a, b = np.linspace(-1, 1, n), np.linspace(-1, 1, m)
        z = self.hip[2] + p['centre'] + b * p['length'] / 2
        # The half width eases from the broad cantle to the narrow pommel.
        half = np.interp(b, [-1, -.6, .3, 1], p['halfWidth'])
        x = self.mid + a[:, None] * half[None, :]
        zz = np.broadcast_to(z, x.shape)
        floor = self.floor(x, zz) + .002
        rise = (p['dish'] * a[:, None] ** 2 + p['cantle'] * smooth((-.5 - b) / .45)[None, :]
                + p['pommel'] * smooth((b - .5) / .45)[None, :])
        bulge = np.sqrt(np.clip(1 - np.abs(a[:, None]) ** 4, 0, 1)) * np.sqrt(np.clip(1 - np.abs(b[None, :]) ** 8, 0, 1))
        # The seat follows part of the back's fore-aft slope instead of building a level platform on it.
        spine = floor[n // 2]
        tilt = p['follow'] * (spine - np.interp(self.hip[2], z, spine))
        target = np.maximum(floor + p['edge'], self.hip[1] - p['below'] + tilt[None, :] + rise)
        top = floor + p['edge'] + (target - floor - p['edge']) * bulge
        uv = np.stack(np.meshgrid((a + 1) / 2, (b + 1) / 2, indexing='ij'), -1) * .8 + .1
        build.slab(np.stack([x, top, zz], -1), np.stack([x, floor, zz], -1), uv, LEATHER)
        self.seat_top = np.stack([x, top, zz], -1)
        self.pommel = float(top[n // 2, int(m * .9)])

    def girth(self, build, sides, rings=True):
        p = self.plan['girth']
        z = self.hip[2] + p['offset']
        angle = np.linspace(0, 2 * np.pi, 721)[:-1]
        direction = np.column_stack([np.sin(angle), np.cos(angle), np.zeros_like(angle)])
        centre = np.array([self.mid, self.axis, z])
        # The hull holds the armour across the band's whole width, and a little beyond.
        slices = []
        for dz in np.linspace(-p['width'] / 2 - .02, p['width'] / 2 + .02, 7):
            at = centre + [0, 0, dz]
            slices.append(at + (4 - cast(self.armour, at + 4 * direction, -direction))[:, None] * direction)
        ring = np.vstack(slices)
        ring[:, 2] = z
        hull = ring[ConvexHull(ring[:, :2]).vertices]
        closed = np.vstack([hull, hull[:1]])
        length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(closed, axis=0), axis=1))])
        s = np.linspace(0, length[-1], sides, endpoint=False)
        loop = np.column_stack([np.interp(s, length, closed[:, k]) for k in range(3)])
        # The band runs from under the blanket on one side, under the belly, to the other side.
        heading = np.degrees(np.arctan2(loop[:, 0] - self.mid, loop[:, 1] - self.axis))
        keep = np.abs(heading) > p['fromAngle']
        start = np.flatnonzero(keep & ~np.roll(keep, 1))[0]
        loop = np.roll(loop, -start, axis=0)[:keep.sum()]
        tangent = unit(np.gradient(loop, axis=0))
        outward = unit(np.cross(tangent, [0, 0, 1.]))
        if ((loop - centre) * outward).sum() < 0:
            outward = -outward
        half = np.array([0, 0, p['width'] / 2])
        out, inn = loop + outward * (p['lift'] + p['thickness']), loop + outward * p['lift']
        corners = np.stack([out - half, out + half, inn + half, inn - half], 1)
        uv = np.stack(np.meshgrid(np.linspace(0, 1, len(loop)), np.linspace(0, 1, 4), indexing='ij'), -1)
        mark = len(build.tri)
        build.grid(corners, uv, LEATHER, wrap=True)
        build.fan(corners[0].mean(0), corners[0], LEATHER, flip=False)
        build.fan(corners[-1].mean(0), corners[-1], LEATHER, flip=True)
        build.solid(mark)
        for end in (0, -1) if rings else ():
            # A closed iron ring holds each end of the band.
            hub = loop[end] + outward[end] * (p['lift'] + p['thickness'] + .012)
            a = np.linspace(0, 2 * np.pi, 13)
            build.tube(hub + .05 * (np.cos(a)[:, None] * tangent[end] + np.sin(a)[:, None] * [0, 0, 1.]), .009, METAL, 6)

    def plate(self, side, z):
        """The plate on one side whose base lies nearest z: its points, triangles, base and blade axis, in bind space."""
        j = min((k for k, p in enumerate(self.layout) if p['side'] == side), key=lambda k: abs(self.layout[k]['z'] - z))
        faces = self.plate_tri[self.plate_of == j]
        used, local = np.unique(faces, return_inverse=True)
        points = self.points[used].astype('f8')
        base = np.asarray(self.heads[self.layout[j]['bone']], 'f8')
        reach = np.linalg.norm(points - base, axis=1)
        axis = unit(points[reach > np.quantile(reach, .85)].mean(0) - base)
        return points, local.reshape(-1, 3), base, axis

    def section(self, plate, height, n):
        """A loop round a plate's crystal at `height` along its blade: n points in order and their outward directions."""
        points, tri, base, axis = plate
        d = (points - base) @ axis - height
        edge = tri[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
        edge = edge[d[edge[:, 0]] * d[edge[:, 1]] < 0]
        da, db = d[edge[:, 0]], d[edge[:, 1]]
        hits = points[edge[:, 0]] + (points[edge[:, 1]] - points[edge[:, 0]]) * (da / (da - db))[:, None]
        origin = base + axis * height
        forward = unit(np.array([0, 0, 1.]) - axis[2] * axis)
        across = np.cross(axis, forward)
        flat = np.column_stack([(hits - origin) @ forward, (hits - origin) @ across])
        ring = flat[ConvexHull(flat).vertices]
        closed = np.vstack([ring, ring[:1]])
        length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(closed, axis=0), axis=1))])
        s = np.linspace(0, length[-1], n, endpoint=False)
        loop = np.column_stack([np.interp(s, length, closed[:, k]) for k in range(2)])
        tangent = np.roll(loop, -1, axis=0) - np.roll(loop, 1, axis=0)
        # The hull runs anticlockwise, so its outward side is the tangent turned clockwise.
        out = unit(np.column_stack([tangent[:, 1], -tangent[:, 0]]))
        to3 = lambda q: q[:, :1] * forward + q[:, 1:] * across
        return origin + to3(loop), to3(out), axis

    def band(self, build, loop, out, axis, p):
        """A closed leather band round a plate, lying on its faces."""
        half = axis * p['width'] / 2
        outer, inner = loop + out * (p['lift'] + p['thickness']), loop + out * p['lift']
        corners = np.stack([outer - half, outer + half, inner + half, inner - half], 1)
        corners = np.concatenate([corners, corners[:1]])
        uv = np.stack(np.meshgrid(np.linspace(0, 1, len(corners)), np.linspace(0, 1, 4), indexing='ij'), -1)
        mark = len(build.tri)
        build.grid(corners, uv, LEATHER, wrap=True)
        build.solid(mark)

    def strap(self, build, path, wide, p, segments):
        """A flat leather strap along a path, its width across `wide`."""
        path = np.linspace(path[0], path[-1], segments + 1) if len(path) == 2 else np.asarray(path, 'f8')
        tangent = unit(np.gradient(path, axis=0))
        wide = unit(wide - (wide * tangent).sum(-1, keepdims=True) * tangent)
        normal = np.cross(tangent, wide)
        w, t = p['width'] / 2, p['thickness'] / 2
        corners = np.stack([path + wide * w + normal * t, path - wide * w + normal * t,
                            path - wide * w - normal * t, path + wide * w - normal * t], 1)
        uv = np.stack(np.meshgrid(np.linspace(0, 1, len(path)), np.linspace(0, 1, 4), indexing='ij'), -1)
        mark = len(build.tri)
        build.grid(corners, uv, LEATHER, wrap=True)
        build.fan(path[0], corners[0], LEATHER, flip=False)
        build.fan(path[-1], corners[-1], LEATHER, flip=True)
        build.solid(mark)

    def ring(self, build, centre, normal, radius, segments, sides):
        """An iron ring in the plane across `normal`."""
        normal = unit(np.asarray(normal, 'f8'))
        a = unit(np.cross(normal, [0, 1., 0] if abs(normal[1]) < .9 else [1., 0, 0]))
        b = np.cross(normal, a)
        t = np.linspace(0, 2 * np.pi, segments + 1)
        build.rod(centre + radius * (np.cos(t)[:, None] * a + np.sin(t)[:, None] * b), radius * .2, METAL, sides)

    def back(self, build, d):
        """Two posts leaning back from the seat's rear corners, a padded panel between them and a bar across their tops."""
        p = self.plan['back']
        lean = np.radians(p['lean'])
        rise = np.array([0, np.cos(lean), -np.sin(lean)])
        posts = {}
        for side, sign in (('l', 1), ('r', -1)):
            foot = np.array([self.mid + sign * p['across'], 0, self.hip[2] + p['behind']])
            foot[1] = self.floor(foot[:1], foot[2:]).item()
            top = foot + rise * (self.hip[1] + p['height'] - foot[1]) / rise[1]
            build.rod(np.linspace(foot, top, 3), p['post'], WOOD, d['sides'])
            posts[side] = foot, top
        crest = np.array([(1 - t) * posts['l'][1] + t * posts['r'][1] for t in np.linspace(0, 1, d['bar'])])
        crest[:, 1] += p['arch'] * np.sin(np.linspace(0, np.pi, d['bar']))
        build.rod(crest, p['post'] * 1.15, WOOD, d['sides'])
        # The panel hangs between the posts, hollowed towards the rider.
        n, m = d['panel']
        a, b = np.linspace(-1, 1, n), np.linspace(0, 1, m)
        foot = (posts['l'][0] + posts['r'][0]) / 2
        height = self.hip[1] + p['panel'][1] + b * (p['panel'][2] - p['panel'][1])
        centre = foot[None, :] + rise[None, :] * ((height - foot[1]) / rise[1])[:, None]
        x = self.mid + a[:, None] * p['panel'][0]
        dish = p['curve'] * (1 - a[:, None] ** 2)
        front = np.stack(np.broadcast_arrays(x, centre[None, :, 1], centre[None, :, 2] - dish), -1)
        backside = front - [0, 0, p['thickness']]
        uv = np.stack(np.meshgrid((a + 1) / 2, b, indexing='ij'), -1) * .8 + .1
        build.slab(front[:, ::-1], backside[:, ::-1], uv, LEATHER)
        return posts

    def arms(self, build, posts, d):
        """A rail from each back post to an upright grip, and a post under the grip down to the seat."""
        p, g = self.plan['arms'], self.plan['grips']
        out = {}
        for side, sign in (('l', 1), ('r', -1)):
            grasp = self.hip + np.array([sign * g['across'], g['above'], g['ahead']])
            foot, top = posts[side]
            low = grasp[1] - g['span'] - .02
            at = foot + (top - foot) * (low - foot[1]) / (top[1] - foot[1])
            front = np.array([grasp[0], low, grasp[2]])
            build.rod([at, (at + front) / 2 + [0, .01, 0], front], p['rail'], WOOD, d['sides'])
            floor = self.floor(front[:1], front[2:]).item()
            build.rod(np.linspace(front, [front[0], floor, front[2] - .02], 3), p['rail'] * .9, WOOD, d['sides'])
            build.rod([front, grasp - [0, g['span'], 0], grasp, grasp + [0, g['span'], 0], grasp + [0, g['span'] + .02, 0]],
                      g['radius'], METAL, d['sides'])
            out[side] = grasp, front
        return out

    def feet(self, build, d):
        """A wooden tread under each foot, hung from the seat's front on an iron strut."""
        p = self.plan['stirrups']
        out = {}
        for side, sign in (('l', 1), ('r', -1)):
            sole = self.hip + np.array([sign * p['across'], -p['below'], p['ahead']])
            hx, hz = p['tread']
            build.block(sole - [0, .015, 0], np.array([hx, .015, hz]), WOOD)
            top = np.array([self.mid + sign * p['hangFrom'], 0, self.hip[2] + self.plan['seat']['centre'] + self.plan['seat']['length'] / 2 - .04])
            top[1] = self.floor(top[:1], top[2:]).item() + .02
            build.rod([top, (top + sole) / 2 + [0, .02, 0], sole + [0, -.005, -hz + .02]], p['strut'], METAL, d['sides'])
            out[side] = sole
        return out

    def lashings(self, build, posts, arms, d):
        """Leather bands round the plates beside and behind the seat, each strapped to the throne with an iron ring."""
        p = self.plan['lashings']
        for side, sign in (('l', 1), ('r', -1)):
            for tie in p['ties']:
                plate = self.plate('left' if sign > 0 else 'right', self.hip[2] + tie['z'])
                loop, out, axis = self.section(plate, tie['height'], d['loop'])
                self.band(build, loop, out, axis, p['band'])
                foot, top = posts[side]
                anchor = arms[side][1] if tie['to'] == 'arm' else top
                k = np.argmin(np.linalg.norm(loop - anchor, axis=1))
                end = loop[k] + out[k] * (p['band']['lift'] + p['band']['thickness'] / 2)
                start = anchor
                if 'ring' in d:
                    self.ring(build, anchor + unit(end - anchor) * p['ring'], end - anchor, p['ring'], *d['ring'])
                    start = anchor + unit(end - anchor) * 2 * p['ring']
                self.strap(build, [start, end], axis, p['strap'], d['strap'])


def build_levels(plan, low, layout, bind):
    seat = Seat(plan, low)
    count = int(low['exterior_count'])
    seat.points, seat.plate_tri, seat.plate_of = low['points'], low['tri'][:count], low['face_plate'][:count]
    seat.layout, seat.heads = layout['plates'], dict(zip(bind['names'], bind['heads']))
    levels = []
    for detail in plan['levels']:
        b = Build()
        seat.blanket(b, *detail['blanket'])
        seat.seat(b, *detail['seat'])
        if 'girth' in detail:
            seat.girth(b, detail['girth'], detail.get('rings', False))
        if 'edges' in detail:
            seat.edges(b, *detail['edges'])
        posts = seat.back(b, detail['back'])
        # The farthest level keeps the seat, its back and the girth.
        if 'arms' in detail:
            arms = seat.arms(b, posts, detail['arms'])
        if 'feet' in detail:
            seat.feet(b, detail['feet'])
        if 'lashings' in detail:
            seat.lashings(b, posts, arms, detail['lashings'])
        levels.append(b.mesh())
    return levels


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    parser.add_argument('--surface', type=Path, default=HERE, help='folder with the bind.json, low0.npz and layout.json to fit')
    args = parser.parse_args()
    plan = json.loads((HERE / 'seat.json').read_text())
    bind = json.loads((args.surface / 'bind.json').read_text())
    layout = json.loads((args.surface / 'layout.json').read_text())
    with np.load(args.surface / 'low0.npz') as low:
        levels = build_levels(plan, dict(low), layout, bind)
    args.out.mkdir(parents=True, exist_ok=True)
    meta = dict(bone=bind['names'].index(plan['bone']), levels=[])
    for k, level in enumerate(levels):
        textured = plan['levels'][k].get('textured', True)
        for key in ('points', 'tri', 'normals', 'uv'):
            if textured or key in ('points', 'tri'):
                level[key].tofile(args.out / f'{k}.{key}')
        level['colour'].astype('<u4').tofile(args.out / f'{k}.colour')
        meta['levels'].append(dict(vertices=len(level['points']), triangles=len(level['tri']), textured=textured))
    (args.out / 'meta.json').write_text(json.dumps(meta))
    print(json.dumps(meta))


if __name__ == '__main__':
    main()
