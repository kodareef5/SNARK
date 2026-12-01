"""Closed exterior skins for the XF-51, lofted through sections of the original airframe in game coordinates."""

from math import cos, pi, sin

import layout


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def loft(rings, band=False):
    count = len(rings[0])
    points = [p for ring in rings for p in ring]
    faces = []
    for row in range(len(rings) - 1):
        for col in range(count):
            a, b = row * count + col, row * count + (col + 1) % count
            faces.extend([(a, b, b + count), (a, b + count, a + count)])
    for row, reverse in [(0, True), (len(rings) - 1, False)]:
        end = row * count
        if band:
            cap = []
            for col in range(count // 2 - 1):
                a, b = end + col, end + count - 1 - col
                cap.extend([(a, a + 1, b - 1), (a, b - 1, b)])
        else:
            centre = len(points)
            points.append(tuple(sum(p[k] for p in rings[row]) / count for k in range(3)))
            cap = [(centre, end + col, end + (col + 1) % count) for col in range(count)]
        faces.extend(face[::-1] if reverse else face for face in cap)
    # The signed volume sets the winding of each skin, including its reflected twin.
    volume = sum(sum(x * y for x, y in zip(points[a], cross(points[b], points[c]))) for a, b, c in faces)
    return points, faces if volume > 0 else [f[::-1] for f in faces]


def skins():
    # Nose to exhaust. The low deck between the canopy sills leaves the pilot's footwell open.
    stations = [(7.77, .026, 1.70, 1.66), (7.25, .21, 1.89, 1.49), (6.50, .39, 2.07, 1.29),
                (5.55, .53, 2.30, 1.15), (5.28, .58, 2.34, 1.12), (5.16, .59, 1.48, 1.11),
                (3.60, .74, 1.53, 1.06), (3.39, .77, 2.62, 1.04), (3.05, .90, 2.86, 1.00),
                (2.57, 1.51, 2.83, .92), (1.45, 1.63, 2.72, .88), (0, 1.76, 2.71, .88),
                (-2.0, 1.92, 2.70, .86), (-3.6, 1.89, 2.66, .87), (-4.5, 1.48, 2.60, .94),
                (-5.30, .83, 2.43, 1.12), (-5.46, .67, 2.37, 1.20)]
    contour = [(0, 1), (.32, .98), (.59, .89), (.86, .72), (1, .55), (.91, .35), (.70, .09),
               (.34, .008), (0, 0), (-.34, .008), (-.70, .09), (-.91, .35), (-1, .55), (-.86, .72),
               (-.59, .89), (-.32, .98)]
    body = []
    for z, width, high, low in stations:
        ring = []
        for across, height in contour:
            y = low + height * (high - low)
            # The centre deck sits below the hinged lift fan door.
            if 0 <= z <= 3.05 and abs(across * width) < .55 and height > .9:
                y -= .19
            ring.append((across * width, y, z))
        body.append(ring)
    yield loft(body)
    # The upper cowl shelters the swivel while leaving it room to swing down.
    cowl = []
    for z, width, centre, crown in [(-5.26, .71, 1.69, 2.43), (-5.62, .57, 1.81, 2.32), (-6.04, .47, 1.97, 2.20)]:
        rim = [(width * cos(i * pi / 8), centre + (crown - centre) * sin(i * pi / 8), z) for i in range(9)]
        cowl.append(rim + [(x * .97, y - .052, z) for x, y, z in reversed(rim)])
    yield loft(cowl, band=True)
    for side in (-1, 1):
        # The trailing edges stop at the hinged flaps and ailerons.
        stations = [(1.48, .60, -4.03, 1.60, 2.08), (2.2, -.32, -3.89, 1.71, 2.05),
                    (3.5, -1.24, -3.58, 1.85, 2.00), (4.69, -2.06, -3.33, 1.88, 1.97),
                    (4.86, -2.16, -3.94, 1.88, 1.96), (5.11, -2.36, -3.92, 1.88, 1.95)]
        section = [(1, .43), (.80, .88), (.42, 1), (0, .63), (0, .32), (.43, 0), (.83, .13)]
        yield loft([[(side * x, low + height * (high - low), back + chord * (front - back)) for chord, height in section]
                    for x, front, back, low, high in stations])
        # The inclined fins end at the rudder hinge.
        stations = [(1.39, 2.22, -3.91, -6.05, .065), (1.51, 2.40, -4.23, -6.23, .054),
                    (1.66, 2.63, -4.65, -6.18, .049), (1.81, 2.85, -5.06, -6.45, .042),
                    (1.97, 3.08, -5.47, -6.75, .037), (2.14, 3.32, -5.90, -7.05, .032),
                    (2.27, 3.50, -6.23, -7.60, .025)]
        section = [(1, 0), (.66, 1), (0, .6), (0, -.6), (.66, -1)]
        yield loft([[(side * (x + offset * width), y, back + chord * (front - back)) for chord, offset in section]
                    for x, y, front, back, width in stations])


def texels(points, face, metal=False):
    a, b, c = [points[i] for i in face]
    if metal:
        return [layout.patch("metal", .5 + x, .5 + (y - 1.73) * .8) for x, y, z in (a, b, c)]
    ab, ac = [[v - u for u, v in zip(a, p)] for p in (b, c)]
    n = cross(ab, ac)
    if abs(n[1]) >= max(abs(n[0]), abs(n[2])):
        project = layout.top if n[1] >= 0 else layout.bottom
        return [project(x, -z) for x, y, z in (a, b, c)]
    if abs(n[0]) >= abs(n[2]):
        return [layout.side(y, -z) for x, y, z in (a, b, c)]
    return [layout.patch("plain", .5 + x / 11, y / 4.6) for x, y, z in (a, b, c)]


def nozzle():
    # An open-ended sleeve follows the original nozzle bone and surrounds the burner.
    rings = []
    for z, radius in [(-5.21, .48), (-5.59, .49), (-6.09, .44), (-6.09, .38), (-5.59, .43), (-5.21, .42)]:
        rings.append([(radius * cos(i * pi / 8), 1.73 + radius * sin(i * pi / 8), z) for i in range(16)])
    points, faces = [], []
    for ring in rings:
        points.extend(ring)
    for row in range(len(rings)):
        for col in range(16):
            a, b = row * 16 + col, row * 16 + (col + 1) % 16
            c, d = (b + 16) % len(points), (a + 16) % len(points)
            faces.extend([(a, c, b), (a, d, c)])
    return points, faces
