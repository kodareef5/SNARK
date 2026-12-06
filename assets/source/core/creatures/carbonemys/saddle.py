"""A riding tree bridges the forward shell plates. Two girths follow the plastron."""
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import convex_hull_2d, intersect_line_line_2d

from mesh import Surface, tube, uvbox
from rig import B

LEATHER = (.02, .52, .46, .46)
PAD = (.51, .52, .47, .46)
WOOD = (.02, .035, .46, .42)
BRASS = (.54, .04, .42, .38)
RIDER = json.loads((Path(__file__).parent / 'ref' / 'rider.json').read_text())


def beam(s, path, box, width, depth, sides=10):
    tube(s, [(p, width, depth) for p in path], ['shell'] * len(path), 0, box, sides)


def build():
    body = bpy.data.objects['carbonemys_body'].data
    shell = BVHTree.FromPolygons([v.co for v in body.vertices],
                                 [p.vertices[:] for p in body.polygons])

    def cast(p, direction):
        hit = shell.ray_cast(B(p), B(direction))[0]
        if hit is None:
            raise ValueError(f'The saddle missed the shell at {p}')
        return (hit.x, hit.z, -hit.y)

    def roof(x, z):
        return cast((x, 3, z), (0, -1, 0))[1]

    s = Surface('saddle', ['turtle_saddle'])

    def face(points, chart):
        s.f(points, [uvbox(chart, u, v) for u, v in [(0, 0), (1, 0), (1, 1), (0, 1)]], 0)

    # Two blankets leave a channel for the median spikes under the saddle tree.
    for sign in [-1, 1]:
        grid = []
        for iz in range(13):
            z = .145 + .735 * iz / 12
            width = .19 + .21 * math.sin(math.pi * (.045 + .91 * iz / 12)) ** .7
            row = []
            for ix in range(8):
                x = sign * (.072 + (width - .072) * ix / 7)
                y = max(roof(x + dx, z + dz) for dx, dz in [(0, 0), (-.017, 0), (.017, 0), (0, -.02), (0, .02)])
                row.append([s.v((x, y + h, z), 'shell') for h in [.014, .044]])
            grid.append(row)
        for iz in range(12):
            for ix in range(7):
                corners = [(iz, ix), (iz, ix + 1), (iz + 1, ix + 1), (iz + 1, ix)]
                for layer in [0, 1]:
                    s.f([grid[z][x][layer] for z, x in corners],
                        [uvbox(PAD, x / 7, z / 12) for z, x in corners], 0)
        border = ([(0, x) for x in range(7)] + [(z, 7) for z in range(12)] +
                  [(12, x) for x in range(7, 0, -1)] + [(z, 0) for z in range(12, 0, -1)])
        for k, (z, x) in enumerate(border):
            a, b = border[(k + 1) % len(border)]
            face([*grid[z][x], *reversed(grid[a][b])], PAD)

    # A taut girth spans the hollows between spines across the full strap width.
    buckles = {}
    for z in [-.12, .28]:
        rings = []
        count = 56
        samples = []
        for i in range(count * 4):
            angle = math.tau * i / (4 * count)
            dx, dy = math.sin(angle), math.cos(angle)
            for dz in [-.043, -.022, 0, .022, .043]:
                x, y, _ = cast((3 * dx, 1.17 + 3 * dy, z + dz), (-dx, -dy, 0))
                samples.append(Vector((x, y)))
        hull = [samples[i] for i in convex_hull_2d(samples)]
        for sign in [-1, 1]:
            x = sign * .70
            top, low = Vector((x, 3)), Vector((x, 1.17))
            hits = (intersect_line_line_2d(top, low, hull[k - 1], p) for k, p in enumerate(hull))
            buckles[z, sign] = next(p.y for p in hits if p is not None) + .025
        for i in range(count):
            angle = math.tau * i / count
            dx, dy = math.sin(angle), math.cos(angle)
            center, end = Vector((0, 1.17)), Vector((3 * dx, 1.17 + 3 * dy))
            hits = (intersect_line_line_2d(center, end, hull[k - 1], p) for k, p in enumerate(hull))
            x, y = next(p for p in hits if p is not None)
            ring = []
            for k in range(6):
                a = math.tau * k / 6
                h = .022 + .011 * math.cos(a)
                ring.append(s.v((x + dx * h, y + dy * h, z + .043 * math.sin(a)), 'shell'))
            rings.append(ring)
        for i, ring in enumerate(rings):
            following = rings[(i + 1) % count]
            for k in range(6):
                other = (k + 1) % 6
                s.f([ring[k], ring[other], following[other], following[k]],
                    [uvbox(LEATHER, u / 6, v / count) for u, v in
                     [(k, i), (k + 1, i), (k + 1, i + 1), (k, i + 1)]], 0)

    _, seat_y, seat_z = RIDER['seat']
    cushion = [(-.37, .12, .07, .06), (-.32, .22, .09, .07), (-.23, .21, .07, .045),
               (-.12, .19, .054, .013), (0, .17, .05, 0), (.12, .15, .05, .014),
               (.19, .13, .069, .044), (.24, .08, .06, .056)]
    sections = [((0, seat_y + rise - depth, seat_z + dz), width, depth)
                for dz, width, depth, rise in cushion]
    tube(s, sections, ['shell'] * len(sections), 0, LEATHER, 24, 'z', .76)
    beam(s, [(x, seat_y + y, seat_z - .32) for x, y in
             [(-.19, -.05), (-.18, .04), (-.13, .09), (0, .12), (.13, .09), (.18, .04), (.19, -.05)]],
         WOOD, .025, .025)
    for sign in [-1, 1]:
        x = sign * .128
        rails = []
        for z in [.32, .40, .52, .65, .77, .85]:
            bottom = roof(x, z) + .034
            top = seat_y - .059
            rails.append(((x, (top + bottom) / 2, z), .066, (top - bottom) / 2))
        tube(s, rails, ['shell'] * len(rails), 0, WOOD, 14, 'z', .75)
        for za, zb in [(-.12, .34), (.28, .65)]:
            path = []
            rise = buckles[za, sign] - roof(sign * .70, za) - .04
            for i in range(11):
                t = i / 10
                z = za + (zb - za) * t
                x = sign * (.70 - .47 * t)
                path.append((x, roof(x, z) + .04 + rise * (1 - t), z))
            beam(s, path, LEATHER, .024, .012)

        gx, gy, gz = RIDER['grip']
        beam(s, [(sign * x, y, z) for x, y, z in [
            (.12, seat_y - .075, .83), (.16, seat_y + .03, .91), (gx, gy - .07, gz),
            (gx, gy + .075, gz), (gx + .025, gy + .092, gz - .03),
            (.22, seat_y + .04, .84), (.18, roof(sign * .18, .80) + .04, .80)]],
             WOOD, .018, .018)

        sx, sy, sz = RIDER['sole']
        for dz in [-.09, .09]:
            beam(s, [(sign * .15, seat_y - .05, .78), (sign * .27, seat_y - .12, .87),
                     (sign * .34, seat_y - .28, .98), (sign * sx, sy + .10, sz + dz),
                     (sign * sx, sy - .012, sz + dz)], LEATHER, .02, .012)
        corners = [(sx + dx, sz + dz) for dx, dz in [(-.077, -.097), (.077, -.097), (.077, .097), (-.077, .097)]]
        planes = [[s.v((sign * x, y, z), 'shell') for x, z in corners] for y in [sy - .028, sy]]
        face(planes[0], BRASS)
        face(planes[1], BRASS)
        for k in range(4):
            q = (k + 1) % 4
            face([planes[0][k], planes[0][q], planes[1][q], planes[1][k]], BRASS)
    return s.done()


if __name__ == '__main__':
    build()
