"""A riding tree bridges the forward shell plates. Two girths follow the plastron."""
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from mesh import Surface, tube, uvbox
from rig import B, source

LEATHER = (.02, .52, .46, .46)
PAD = (.51, .52, .47, .46)
WOOD = (.02, .035, .46, .42)
BRASS = (.54, .04, .42, .38)
TREE_ANGLE = 13
SHELL_CENTER_Y = 1.17
RIDER = json.loads((Path(__file__).parent / 'ref' / 'rider.json').read_text())


def quad(s, points, chart):
    s.f(points, [uvbox(chart, u, v) for u, v in ((0, 0), (1, 0), (1, 1), (0, 1))], 0)


def beam(s, path, box, width, depth, sides=10):
    tube(s, [(p, width, depth) for p in path], ['shell'] * len(path), 0, box, sides)


def trace_girth(radius_at, anchor, flank, belly):
    """Trace both edges and the centre from one rail around the plastron to the opposite rail."""
    profiles = []
    for step in range(2 * (360 - 2 * TREE_ANGLE) + 1):
        angle = TREE_ANGLE + .5 * step
        side = min(angle, 360 - angle)
        radians = math.radians(angle)
        dx, dy = math.sin(radians), math.cos(radians)

        def blend(low, high):
            t = min(1, max(0, (side - low) / (high - low)))
            return t * t * (3 - 2 * t)

        z = anchor + (flank - anchor) * blend(13, 83) + (belly - flank) * blend(104, 151)
        width = .031 + .012 * blend(24, 57) + .024 * blend(106, 141)
        lift = .007 + .040 * (1 - blend(17, 32))
        radii = []
        for across in (-1, 0, 1):
            intersections = []
            for shift in (-.28, 0, .28):
                sample = z + width * min(1, max(-1, across + shift))
                intersections.append(radius_at(dx, dy, sample))
            radii.append(max(intersections) + lift)
        profiles.append((dx, dy, z, width, radii))

    def surface(i, column):
        dx, dy, z, width, radii = profiles[i]
        radius = radii[column]
        # Leather spans a local scute groove, but turns under the lip of the shell.
        for k in (2, 4, 7):
            if k <= i < len(profiles) - k:
                a, b = profiles[i - k][4][column], profiles[i + k][4][column]
                radius = max(radius, 2 * a * b / (a + b) * math.cos(math.radians(.5 * k)))
        return Vector((dx * radius, SHELL_CENTER_Y + dy * radius, z + (column - 1) * width))

    rows = [[surface(i, j) for j in range(3)] for i in range(len(profiles))]
    return profiles, rows


def girth_stations(rows, buckle_rows):
    """Keep the sharp lip of the shell and simplify the flat sections to 12.5 mm."""
    keep = {0, len(rows) - 1, *buckle_rows}
    segments = [(0, len(rows) - 1)]
    while segments:
        lo, hi = segments.pop()
        if hi - lo < 2:
            continue
        greatest, split = 0, lo
        for i in range(lo + 1, hi):
            t = (i - lo) / (hi - lo)
            error = max((rows[i][j] - rows[lo][j].lerp(rows[hi][j], t)).length for j in range(3))
            if error > greatest:
                greatest, split = error, i
        if greatest > .0125:
            keep.add(split)
            segments.extend(((lo, split), (split, hi)))

    return sorted(keep)


def clear_scutes(radius_at, profiles, rows, stations):
    """Check the faces between fitted vertices against the pointed scutes."""
    offsets = {i: [0., 0., 0.] for i in stations}
    for lo, hi in zip(stations, stations[1:]):
        for j in (0, 1):
            gap = 0
            for a in range(9):
                left = rows[lo][j].lerp(rows[hi][j], a / 8)
                right = rows[lo][j + 1].lerp(rows[hi][j + 1], a / 8)
                for b in range(9):
                    x, y, z = left.lerp(right, b / 8)
                    radius = math.hypot(x, y - SHELL_CENTER_Y)
                    dx, dy = x / radius, (y - SHELL_CENTER_Y) / radius
                    gap = max(gap, radius_at(dx, dy, z) - radius + .002)
            for i in (lo, hi):
                for column in (j, j + 1):
                    offsets[i][column] = max(offsets[i][column], gap)
    for i in stations:
        normal = Vector((*profiles[i][:2], 0))
        for j in range(3):
            rows[i][j] += normal * offsets[i][j]



def liner_fit(body):
    """Share just enough of the closing scutes' motion to keep the leather outside them."""
    mesh = body.data
    liner = body.vertex_groups['socket_liners'].index
    lining = {v.index for v in mesh.vertices if any(g.group == liner and g.weight == 1 for g in v.groups)}
    faces = [p.vertices[:] for p in mesh.polygons if all(v in lining for v in p.vertices)]
    surface = BVHTree.FromPolygons([v.co for v in mesh.vertices], faces)
    pivot = body.parent.data.bones['socket_liners'].head_local
    src = source()
    take = next(a for a in src.doc['animations'] if a['name'] == 'Retract')
    channel = next(c for c in take['channels'] if c['target']['path'] == 'scale' and
                   src.nodes[c['target']['node']]['name'] == 'Socket.Liners')
    scale = float(src.values(take['samplers'][channel['sampler']]['output'])[-1, 0])

    def weights(point):
        delta = B(point) - pivot
        length = delta.length
        direction = delta / length
        hit = surface.ray_cast(pivot + direction * 3, -direction)[0]
        if hit is None:
            return 'shell'
        clearance = scale * (hit - pivot).length + .010 - length
        weight = min(1, max(0, clearance / (length * (scale - 1))))
        return {'shell': 1 - weight, 'socket_liners': weight}

    return weights


def leather_band(s, profiles, rows, stations, liner_weights):
    rings = []
    length = 0
    last = rows[0][1]
    for i in stations:
        normal = Vector((*profiles[i][:2], 0))
        ring = []
        for j, thickness in ((0, 0), (1, 0), (2, 0), (2, .012), (1, .017), (0, .012)):
            ring.append(s.v(rows[i][j] + normal * thickness, liner_weights(rows[i][j])))
        length += (last - rows[i][1]).length
        rings.append((ring, length))
        last = rows[i][1]
    uvs = (.156, .233, .310, .306, .233, .16)
    for (a, d), (b, e) in zip(rings, rings[1:]):
        v = .52 + .45 * (d % .68) / .68
        w = min(.98, v + .45 * (e - d) / .68)
        for j in range(6):
            q = (j + 1) % 6
            s.f([a[j], a[q], b[q], b[j]], [(uvs[j], v), (uvs[q], v), (uvs[q], w), (uvs[j], w)], 0)
    for i in (0, -1):
        ring, _ = rings[i]
        for cap in ((0, 1, 4, 5), (1, 2, 3, 4)):
            quad(s, [ring[j] for j in cap], LEATHER)



def buckle(s, profiles, rows, i, direction):
    along = (rows[i + 3][1] - rows[i - 3][1]).normalized()
    wide = rows[i][2] - rows[i][0]
    wide = (wide - along * wide.dot(along)).normalized()
    normal = along.cross(wide).normalized()
    dx, dy = profiles[i][:2]
    if normal.dot(Vector((dx, dy, 0))) < 0:
        normal.negate()
    if direction < 0:
        along.negate()
    at = rows[i][1] + normal * .024
    outer = []
    for x, y in ((-.038, -.05), (.038, -.05), (.055, -.035), (.055, .035),
                 (.038, .05), (-.038, .05), (-.055, .035), (-.055, -.035)):
        point = at + wide * x + along * y
        outward = (wide * x + along * y).normalized()
        outer.append([s.v(point + outward * r + normal * h, 'shell')
                      for r, h in ((.007, 0), (0, .008), (-.007, 0), (0, -.008))])
    for j, row in enumerate(outer):
        nxt = outer[(j + 1) % len(outer)]
        for k in range(4):
            q = (k + 1) % 4
            quad(s, [row[k], row[q], nxt[q], nxt[k]], BRASS)
    beam(s, [at - wide * .053, at + wide * .053], BRASS, .006, .006, 5)
    beam(s, [at + normal * .008, at + along * .047 + normal * .002], BRASS, .006, .006, 5)
    # The surplus end doubles back from the buckle and tapers past a leather keeper.
    tongue = []
    for steps, half in ((-9, .018), (-7, .030), (-3, .035), (0, .035)):
        row = rows[i + direction * steps]
        axis = (row[2] - row[0]).normalized()
        lift = Vector((*profiles[i + direction * steps][:2], 0))
        origin = row[1] + lift * .020
        tongue.append([s.v(origin + axis * width + lift * height, 'shell')
                       for width, height in ((-half, 0), (half, 0), (half, .006), (-half, .006))])
        if steps == -7:
            beam(s, [origin - axis * .042, origin - axis * .037 + lift * .011,
                     origin + axis * .037 + lift * .011, origin + axis * .042],
                 LEATHER, .007, .005, 4)
    for a, b in zip(tongue, tongue[1:]):
        for j in range(4):
            q = (j + 1) % 4
            quad(s, [a[j], a[q], b[q], b[j]], LEATHER)
    for end in (tongue[0], tongue[-1]):
        quad(s, end, LEATHER)


def girth(s, cast, liner_weights, anchor, flank, belly, buckle_angle):
    def radius_at(dx, dy, z):
        x, y, _ = cast((3 * dx, SHELL_CENTER_Y + 3 * dy, z), (-dx, -dy, 0))
        return x * dx + (y - SHELL_CENTER_Y) * dy

    profiles, rows = trace_girth(radius_at, anchor, flank, belly)
    buckle_rows = [2 * (a - TREE_ANGLE) for a in (buckle_angle, 360 - buckle_angle)]
    stations = girth_stations(rows, buckle_rows)
    clear_scutes(radius_at, profiles, rows, stations)
    leather_band(s, profiles, rows, stations, liner_weights)
    for i, direction in zip(buckle_rows, (1, -1)):
        buckle(s, profiles, rows, i, direction)


def build():
    body = bpy.data.objects['carbonemys_body']
    liner_weights = liner_fit(body)
    shell = BVHTree.FromPolygons([v.co for v in body.data.vertices],
                                 [p.vertices[:] for p in body.data.polygons])

    def cast(p, direction):
        hit = shell.ray_cast(B(p), B(direction))[0]
        if hit is None:
            raise ValueError(f'The saddle missed the shell at {p}')
        return (hit.x, hit.z, -hit.y)

    def roof(x, z):
        return cast((x, 3, z), (0, -1, 0))[1]

    s = Surface('saddle', ['turtle_saddle'])

    # Two blankets leave a channel for the median spikes under the saddle tree.
    for sign in [-1, 1]:
        grid = []
        for iz in range(12):
            z = .145 + .735 * iz / 11
            width = .19 + .21 * math.sin(math.pi * (.045 + .91 * iz / 11)) ** .7
            row = []
            for ix in range(8):
                x = sign * (.072 + (width - .072) * ix / 7)
                y = max(roof(x + dx, z + dz) for dx, dz in [(0, 0), (-.017, 0), (.017, 0), (0, -.02), (0, .02)])
                row.append([s.v((x, y + h, z), 'shell') for h in [.014, .044]])
            grid.append(row)
        for iz in range(11):
            for ix in range(7):
                corners = [(iz, ix), (iz, ix + 1), (iz + 1, ix + 1), (iz + 1, ix)]
                for layer in [0, 1]:
                    s.f([grid[z][x][layer] for z, x in corners],
                        [uvbox(PAD, x / 7, z / 11) for z, x in corners], 0)
        border = ([(0, x) for x in range(7)] + [(z, 7) for z in range(11)] +
                  [(11, x) for x in range(7, 0, -1)] + [(z, 0) for z in range(11, 0, -1)])
        for k, (z, x) in enumerate(border):
            a, b = border[(k + 1) % len(border)]
            quad(s, [*grid[z][x], *reversed(grid[a][b])], PAD)

    girth(s, cast, liner_weights, .36, -.48, -.34, 52)
    girth(s, cast, liner_weights, .74, .03, .23, 48)

    _, seat_y, seat_z = RIDER['seat']
    cushion = [(-.37, .12, .07, .06), (-.32, .22, .09, .07), (-.23, .21, .07, .045),
               (-.12, .19, .054, .013), (0, .17, .05, 0), (.12, .15, .05, .014),
               (.19, .13, .069, .044), (.24, .08, .06, .056)]
    sections = [((0, seat_y + rise - depth, seat_z + dz), width, depth)
                for dz, width, depth, rise in cushion]
    tube(s, sections, ['shell'] * len(sections), 0, LEATHER, 20, 'z', .76)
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
        tube(s, rails, ['shell'] * len(rails), 0, WOOD, 10, 'z', .75)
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
        quad(s, planes[0], BRASS)
        quad(s, planes[1], BRASS)
        for k in range(4):
            q = (k + 1) % 4
            quad(s, [planes[0][k], planes[0][q], planes[1][q], planes[1][k]], BRASS)
    return s.done()


if __name__ == '__main__':
    build()
