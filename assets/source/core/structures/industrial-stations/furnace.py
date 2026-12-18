"""A jacketed blast furnace with a driven blower and a refractory charging arch."""

from math import cos, pi, sin, tau
from mathutils import Vector

from hand_geometry import Prop, X, Y, Z, circle, rounded_outline
from resource_uv import planar_uv

SKINS = {
    "scale": (.93, (60, 66, 69)), "foundry": (1, (74, 68, 65)),
    "bright": (1, (145, 141, 129)), "oxide": (1, (138, 73, 41)),
    "clay": (1, (163, 121, 78)), "soot": (1, (27, 27, 27)),
    "cinder": (.48, (38, 33, 28)), "molten": (.48, (232, 140, 48)),
}


def trim(p):
    if not p.textured:
        return
    strip = {"bright": 0, "oxide": 104, "clay": 208, "soot": 302}
    for i, skin in enumerate(p.surfaces):
        if skin not in strip:
            continue
        chart = p.uv[i]
        us, vs = zip(*chart)
        w, h = max(us)-min(us), max(vs)-min(vs)
        u0, v0 = (max(us)+min(us))/2, (max(vs)+min(vs))/2
        points = [(u-u0, v-v0) if w >= h else (v-v0, u0-u) for u, v in chart]
        across = min(1.8, .96/max(w, h))
        along = min(1.8, .14/min(w, h))
        # Follow the soot gradient into the chamber and along the lower edges of the shell.
        depth = sum(p.points[j].z for j in p.faces[i])/len(p.faces[i])
        start = strip[skin] + 50
        if skin == "clay":
            start += min(11, max(-6, 65*(depth+1.4)))
        offset = .5 + (.48-across*max(w, h)/2)*sin(i*1.143)
        p.uv[i] = [(offset+across*u, 1-start/512 + along*v) for u, v in points]
        p.surfaces[i] = "foundry"


def turn(p, centre, axis, count, rows, cap=None):
    parts = [(d, r, s) for d, r, s, last in rows if p.level <= last]
    p.tube(centre, axis, [(d, r) for d, r, s in parts], count[p.level], parts[0][2],
           band_surfaces=[r[2] for r in parts[1:]], cap_surface=cap or parts[-1][2])


def box(p, centre, size, skin, cut=0):
    x, y, z = centre
    w, h, d = size
    outline = rounded_outline(w, d, cut) if cut else ((-w/2, d/2), (w/2, d/2), (w/2, -d/2), (-w/2, -d/2))
    p.shell([[(x+u, k, z+v) for u, v in outline] for k in (y-h/2, y+h/2)], skin, planar_sides=True)


def label(p, x, y, z, width, tag):
    if p.level > 1:
        return
    u, v = {"danger": (6, 204), "id": (212, 395)}[tag]
    h = width * 100 / (v-u)
    box(p, (x, y, z+.012), (width, h, .024), "soot")
    p.surfaces[-4] = "foundry"
    p.uv[-4] = [(a/512, 1-b/512) for a, b in ((u, 505), (v, 505), (v, 404), (u, 404))]


def shell(p):
    box(p, (0, -1.88, 0), (2.83, .24, 2.794), "scale", .316)
    if p.level < 3:
        box(p, (0, -1.762, 0), (2.782, .072, 2.747), "oxide", .32)
    # The jacket's flattened front leaves room for the brick-lined tunnel.
    axis = (0, 0, .119)
    count = (32, 18, 16, 12)[p.level]
    rows = [
        (-1.8, 1.238, "scale", 3), (-1.592, 1.238, "scale", 2),
        (-1.563, 1.182, "bright", 1), (-.891, 1.182, "scale", 3),
        (-.858, 1.139, "oxide", 1), (.482, 1.139, "scale", 3),
        (.505, 1.194, "bright", 0), (.659, 1.194, "scale", 1),
        (.683, 1.139, "oxide", 2), (1.015, 1.139, "scale", 3),
        (1.061, 1.172, "bright", 1), (1.158, 1.172, "scale", 2),
        (1.186, 1.129, "oxide", 1), (1.539, .653, "scale", 3),
        (1.569, .653, "bright", 0), (1.603, .629, "scale", 1),
    ]
    rings, tags = [], []
    for y, radius, skin, last in rows:
        if p.level <= last:
            ring = circle((0, y, .119), Y, radius, count)
            for point in ring:
                point.z = max(-.678, point.z)
            rings.append(ring)
            tags.append(skin)
    start = len(p.faces)
    p.shell(rings, "scale", band_surfaces=tags[1:], cap_surface="scale")
    if p.textured:
        # Each tapered plate has its own grain, independent of the changing girth.
        for i in range(start, len(p.faces)-2):
            points = [p.points[j] for j in p.faces[i]]
            if min(v.y for v in points) >= 1.15:
                p.uv[i] = [(u/.93, v/.93) for u, v in planar_uv(points)]
    turn(p, axis, Y, (24, 16, 12, 8), [
        (1.469, .567, "soot", 3), (1.591, .567, "scale", 2),
        (1.626, .534, "oxide", 1), (1.646, .517, "bright", 0),
        (1.885, .517, "scale", 3), (1.905, .574, "oxide", 1),
        (1.982, .574, "scale", 3), (1.994, .551, "bright", 0), (1.989, .417, "bright", 3),
        (1.896, .417, "clay", 1), (1.654, .433, "soot", 3)
    ], "soot")
    if p.level == 0:
        for j in range(-4, 5):
            a = j*.492
            radial = Vector((sin(a), 0, cos(a)))
            for y in (-1.66, .574, 1.107):
                base = Vector((0, y, .119)) + radial*(1.209 if y < 0 else 1.137)
                p.tube(base, radial, [(0, .042), (.084, .042)], 6, "bright", smooth=False)
    if p.level < 2:
        for j in range(-3, 4, 2 if p.level else 1):
            a = j*.594
            radial = Vector((sin(a), 0, cos(a)))
            p.cord([Vector((0, y, .119))+radial*r for y, r in ((1.104, 1.146), (1.193, 1.139), (1.544, .668))],
                   .037, 6, "oxide")


def arch(p, bed):
    n = (16, 10, 8, 6)[p.level]
    spring = -.208
    layers = [
        (.574, 1.012, -.964, "scale", 3), (.852, 1.012, -.964, "scale", 1),
        (.946, .949, -.929, "oxide", 2), (1.26, .926, -.918, "scale", 3),
        (1.281, .956, -.937, "bright", 1), (1.366, .956, -.937, "scale", 2),
        (1.389, .927, -.899, "oxide", 0), (1.388, .811, -.832, "scale", 3),
        (1.421, .781, -.789, "clay", 2), (1.426, .631, -.722, "clay", 3),
        (1.38, .594, -.686, "clay", 1), (1.162, .571, -.681, "clay", 2),
        (.946, .541, -.669, "soot", 1), (.695, .53, -.661, "soot", 3)
    ]
    def arc(d, r, a):
        return (r*cos(a), spring + .851*r*sin(a), -d)

    rings, tags = [], []
    for d, r, floor, skin, last in layers:
        if p.level <= last:
            rings.append([(-r, floor, -d), *[arc(d, r, pi*i/n) for i in reversed(range(n+1))], (r, floor, -d)])
            tags.append(skin)
    p.shell(rings, "scale", band_surfaces=tags[1:], cap_surface="soot")
    box(p, (0, -.886, -1.255), (1.964, .174, .458), "scale", .049)
    # The fire bed rises towards the rear wall. Keep the toe level with the flame anchor.
    rings = []
    for z, y in ((-1.395, -.646), (-1.279, -.646), (-.682, -.351)):
        rings.append([(x, h, z) for x, h in ((-.526, -.74), (.526, -.74), (.526, y), (-.526, y))])
    top = len(p.faces)+2
    p.shell(rings, "soot")
    for i in (top, top+4):
        p.surfaces[i] = bed
        if p.textured:
            p.uv[i] = [((u-.5)/.48, (v-.5)/.48) for u, v in p.uv[i]]
    if p.level <= 2:
        for i in range(-2, 3):
            p.tube((i*.172, -.373, -.754), Y, [(-.104, .024), (.112, .024)], 4, "soot", smooth=False)
        box(p, (0, -.27, -.761), (.992, .051, .061), "soot")
    if p.level <= 1:
        box(p, (0, -.722, -1.42), (1.33, .205, .104), "scale")
        box(p, (0, -.626, -1.421), (1.327, .023, .112), "oxide")
        for x in (-.535, .535):
            box(p, (x, -.713, -1.452), (.083, .193, .071), "bright")
        for i in range(11):
            a, b = pi*i/11+.009, pi*(i+1)/11-.009
            rings = []
            for d, margin in ((1.407, 0), (1.454+.009*sin(i), .006)):
                rings.append([arc(d, radius, angle) for radius, angle in
                              ((.628+margin, a), (.628+margin, b), (.784-margin, b), (.784-margin, a))])
            p.shell(rings, "clay", planar_sides=True)
        for s in (-1, 1):
            for i in range(3):
                box(p, (s*.707, -.298-i*.174, -1.421), (.156, .164, .069), "clay")
            for a in (0, .53, 1.142):
                x, y, z = arc(1.357, .875, a)
                p.tube((s*x, y, z), -Z, [(0, .037), (.059, .037)], 6, "bright", smooth=False)
        if p.level == 0:
            for j in range(2):
                for i in range(7):
                    y = -.657 + j*.104 + .038*sin(i*23+j)
                    z = -1.255+.194*j+.03*sin(i*12+j)
                    p.tube(((i-3)*.143, y, z), Y, [(-.048, .088), (.028, .086), (.085, .055)],
                           5, bed, phase=1.77*i, wobble=.21, smooth=False, cap_surface="soot")
                    if (i+j) % 3 == 0:
                        p.surfaces[-3-i%4] = "soot"


def blower(p):
    axis = (0, .96, 0)
    turn(p, axis, -Z, (32, 18, 16, 12), [
        (.624, .351, "scale", 3), (.981, .356, "scale", 0), (1.039, .384, "oxide", 2),
        (1.181, .384, "scale", 3), (1.222, .349, "bright", 0), (1.245, .355, "scale", 1),
        (1.258, .39, "oxide", 2), (1.354, .39, "scale", 3), (1.374, .37, "bright", 0),
        (1.377, .315, "oxide", 1), (1.361, .297, "bright", 3), (1.207, .297, "soot", 3)
    ], "soot")
    turn(p, axis, -Z, (16, 10, 8, 6), [
        (1.24, .074, "scale", 3), (1.322, .083, "scale", 2), (1.355, .07, "bright", 3),
        (1.357, .054, "oxide", 1), (1.383, .049, "bright", 0)
    ], "scale")

    for i in range(7):
        rings = []
        for r, sweep, width, last in ((.047, .12, .017, 3), (.126, .012, .036, 1), (.224, -.148, .047, 0),
                                      (.27, -.33, .043, 3)):
            if p.level > last:
                continue
            a = tau*i/7+sweep
            centre = Vector((r*cos(a), .96+r*sin(a), -1.305))
            tangent = Vector((-sin(a), cos(a), 0))
            rings.append([centre + tangent*(u*width) + Z*(u*width*.51 + v*.009)
                          for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        p.shell(rings, "oxide" if i == 0 else "bright")
    if p.level == 0:
        for i in range(9):
            a = tau*i/9
            p.tube((.34*cos(a), .96+.34*sin(a), -1.37), -Z, [(0, .016), (.022, .016)], 6, "bright", smooth=False)


def blast_main(p, s):
    radius = .139
    rails = [
        (.163, -1.038, 3), (.762, -1.038, 2), (.891, -1.004, 0), (1.062, -.934, 1),
        (1.197, -.803, 3), (1.269, -.671, 1), (1.29, -.534, 0), (1.29, -.121, 3)
    ]
    path = [Vector((s*x, .927, z)) for x, z, last in rails if p.level <= last]
    n = (12, 8, 8, 6)[p.level]
    rings = []
    for i, point in enumerate(path):
        tangent = (path[min(i+1, len(path)-1)] - path[max(i-1, 0)]).normalized()
        cross = tangent.cross(Y)
        rings.append([point + radius*(Y*cos(j*tau/n) + cross*sin(j*tau/n)) for j in range(n)])
    p.shell(rings, "oxide", smooth=True)
    turn(p, (1.29*s, 0, -.121), Y, (16, 10, 8, 6), [
        (-.763, .119, "scale", 3), (-.664, .172, "scale", 1), (-.529, .174, "bright", 2),
        (-.493, .145, "oxide", 0), (.62, .145, "oxide", 3), (.658, .174, "bright", 1),
        (.715, .174, "scale", 1), (.752, .154, "bright", 0), (1.044, .154, "oxide", 3),
        (1.089, .183, "scale", 2), (1.143, .182, "bright", 1), (1.163, .161, "oxide", 0)
    ])
    p.tube((0, -.628, -.121), s*X, [(.807, .164), (1.332, .164)], n, "scale")
    if p.level <= 1:
        for x in (.48, .811):
            turn(p, (0, .927, -1.038), s*X, (14, 8), [
                (x-.063, .138, "scale", 1), (x-.039, .182, "bright", 0),
                (x+.039, .182, "scale", 1), (x+.063, .138, "bright", 1)
            ])
        p.tube((0, .937, -.142), s*X, [(.935, .131), (1.26, .131)], n, "scale")
        box(p, (s*1.15, .032, -.126), (.396, .092, .357), "scale", .082 if p.level == 0 else 0)
    if p.level == 0:
        for j in range(4):
            a = j*tau/4
            p.tube((s*.727, .927+.16*sin(a), -1.038+.16*cos(a)), s*X, [(0, .021), (.161, .021)],
                   6, "bright", smooth=False)


def valve(p):
    if p.level <= 1:
        turn(p, (-1.289, .39, 0), -Z, (18, 12), [
            (.14, .061, "scale", 1), (.278, .061, "bright", 1),
            (.295, .152, "scale", 0), (.379, .152, "scale", 1),
            (.392, .142, "bright", 0), (.394, .127, "bright", 1)
        ])
        p.surfaces[-1] = "foundry"
        p.uv[-1] = [((455-(p.points[k].x+1.289)*373)/512, 1-(453-(p.points[k].y-.39)*373)/512)
                    for k in p.faces[-1]]
    axis = (1.225, -.625, 0)
    turn(p, axis, -Z, (16, 10, 8, 6), [
        (.048, .146, "scale", 3), (.305, .146, "scale", 2), (.358, .123, "bright", 1),
        (.417, .074, "scale", 3), (.559, .048, "bright", 2)
    ])
    if p.level < 3:
        p.tube(axis, -Z, [(.483, .209), (.522, .209), (.531, .199), (.531, .172), (.488, .172)],
               (20, 12, 8)[p.level], "oxide", closed=True)
        for j in range(3):
            a = j*tau/3
            p.tube((1.225, -.625, -.507), Vector((cos(a), sin(a), 0)),
                   [(.024, .028), (.194, .023)], (6, 5, 4)[p.level], "oxide", smooth=False)


def service(p):
    # Soot drawer under the threshold.
    box(p, (0, -1.359, -.94), (1.86, .685, .687), "scale", .119)
    box(p, (0, -1.357, -1.289), (1.528, .442, .122), "soot", .036)
    if p.level <= 2:
        for j in range(-2, 3):
            box(p, (0, -1.357+j*.081, -1.354), (1.401, .03, .063), "scale")
    label(p, 0, -1.358, -1.41, .385, "id")
    label(p, -.511, -.886, -1.495, .259, "danger")
    if p.level < 2:
        for s in (-1, 1):
            box(p, (.837*s, -1.351, -1.3), (.089, .6, .104), "oxide")
            for y in (-1.566, -1.148):
                p.tube((.832*s, y, -1.334), -Z, [(0, .037), (.052, .037)], 6, "bright", smooth=False)
    for s in (-1, 1):
        turn(p, (0, -.208, .645), s*X, (20, 12, 10, 6), [
            (.782, .356, "scale", 3), (1.145, .371, "scale", 2), (1.163, .413, "oxide", 1),
            (1.254, .413, "scale", 3), (1.266, .394, "bright", 0),
            (1.266, .316, "scale", 1), (1.31, .307, "oxide", 2), (1.341, .252, "scale", 0)
        ], "scale")
        if p.level == 0:
            for i in range(8):
                a = i*tau/8
                p.tube((1.24*s, -.208+.357*sin(a), .645+.357*cos(a)), s*X,
                       [(0, .031), (.063, .031)], 6, "bright", smooth=False)
        if p.level <= 1:
            box(p, (1.343*s, -.208, .645), (.074, .078, .385), "bright")
    if p.level <= 2:
        box(p, (.031, -.202, 1.231), (.94, 1.347, .263), "scale", .066)
        box(p, (.031, -.216, 1.36), (.773, 1.201, .11), "soot")
    if p.level <= 1:
        for i in range(-4, 5):
            box(p, (.031, -.216+.114*i, 1.416), (.725, .041, .089), "scale")
        for s in (-1, 1):
            p.tube((s*.546, 0, 1.121), Y, [(-1.424, .076), (.925, .076)], (10, 6)[p.level], "oxide")
            for y in ((-1.353, -.915, .489, .875) if p.level == 0 else (-1.353, .875)):
                box(p, (.545*s, y, 1.128), (.242, .106, .268), "scale", .05 if p.level == 0 else 0)


def build_forge():
    for lit in (False, True):
        for level in range(4):
            p = Prop(level, SKINS)
            shell(p)
            arch(p, "molten" if lit else "cinder")
            blower(p)
            for s in (-1, 1):
                blast_main(p, s)
            valve(p)
            service(p)
            trim(p)
            p.build("forge_industrial_lit" if lit else "forge_industrial")
