"""A contactless induction forge. The hot charge floats inside three traveling field shoes."""
from math import cos, sin, pi, tau
from pathlib import Path
import sys

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tek-energy"))
from precision import FINISH, Machine
from hand_geometry import X, Y, Z, rounded_outline

SKINS = {**FINISH, "porcelain": (.48, (213, 215, 208)), "cyan": (1, (64, 170, 170)),
         "melt": (1, (232, 140, 48)), "hot": (1, (232, 140, 48)), "dark": (1, (23, 33, 39))}
ORIGIN = Vector((0, 0, 0))
AXIS = Vector((0, .07, 0))


def band(p, centre, axis, levels, sides, cap, loop=False):
    stations = [(y, r, tag) for y, r, tag, last in levels if p.level <= last]
    tags = [tag for y, r, tag in stations]
    p.tube(centre, axis, [(y, r) for y, r, tag in stations], sides[p.level], tags[0],
           closed=loop, band_surfaces=tags[1:] + [tags[0]], cap_surface=cap)


def block(p, centre, size, tag, cut=.018, bevel=0, slope=0):
    x, y, z = centre
    w, h, d = size
    lip = min(bevel, h*.26, cut*.6) if p.level == 0 else 0
    stations = [(-h/2, lip), (h/2, lip)]
    if lip:
        stations[1:1] = [(-h/2+lip, 0), (h/2-lip, 0)]
    rings = []
    for height, inset in stations:
        if cut and (not p.level or (p.level == 1 and cut >= .06)):
            path = rounded_outline(w-2*inset, d-2*inset, cut-inset*.5)
        else:
            path = [(-w/2, d/2), (w/2, d/2), (w/2, -d/2), (-w/2, -d/2)]
        rings.append([(x+u+height*slope, y+height, z+v) for u, v in path])
    p.shell(rings, tag, planar_sides=True)


def furnace(p):
    # An octagonal skid with a recessed rubber toe and a projecting casting shelf.
    band(p, ORIGIN, Y, [
        (-1.55, 1.055, "rubber", 3), (-1.489, 1.055, "rubber", 1), (-1.46, 1.17, "alloy", 2),
        (-1.405, 1.21, "graphite", 3), (-1.31, 1.21, "graphite", 1), (-1.29, 1.15, "silver", 0),
        (-1.26, 1.15, "rubber", 1), (-1.23, 1.19, "copper", 0), (-.931, 1.19, "graphite", 3),
        (-.89, 1.17, "alloy", 1), (-.885, 1.08, "rubber", 0), (-.84, 1.08, "graphite", 2),
        (-.805, 1.05, "silver", 3)
    ], (16, 12, 10, 8), "graphite")
    band(p, ORIGIN, Y, [
        (.98, .78, "graphite", 3), (1.07, .965, "graphite", 2), (1.13, .965, "rubber", 0),
        (1.153, 1.01, "silver", 1), (1.31, 1.01, "graphite", 3), (1.335, .99, "alloy", 0),
        (1.352, .86, "vent", 1), (1.49, .69, "porcelain", 3), (1.494, .61, "silver", 1),
        (1.55, .58, "graphite", 3), (1.55, .488, "alloy", 1), (1.43, .454, "copper", 2)
    ], (20, 12, 10, 8), "vent")
    for s in (-1, 1):
        # Opposed ceramic pole pieces, with a copper winding and a recessed iris.
        band(p, AXIS, s*Y, [
            (.503, .21, "glass", 3), (.503, .34, "cyan", 1), (.527, .381, "graphite", 2),
            (.535, .421, "copper", 1), (.57, .44, "rubber", 0), (.572, .49, "silver", 3),
            (.6, .56, "porcelain", 1), (.661, .589, "porcelain", 2), (.676, .642, "graphite", 3),
            (.709, .642, "alloy", 1), (.719, .625, "rubber", 0), (.741, .625, "cyan", 1),
            (.75, .694, "graphite", 1), (.843, .715, "copper", 3), (.863, .82, "silver", 0),
            (.894, .866, "graphite", 2), (.96, .87, "graphite", 3)
        ], (22, 16, 10, 6), "rubber")
        if p.level == 0:
            for j in range(8):
                a = j*tau/8
                p.tube(AXIS + .655*Vector((sin(a), 0, cos(a))), s*Y,
                       [(.769, .028), (.865, .028)], 5, "alloy", smooth=False)
    if p.level == 0:
        for j in range(-4, 5):
            block(p, (j*.095, 1.461, 0), (.034, .047, .91-.023*j*j), "alloy", 0)


def stanchion(p, s):
    # Each shoulder tapers toward the coil, then widens at the foot.
    levels = [(-1.49, 1.03, .56, 1.26, "rubber", 3), (-1.37, 1.05, .58, 1.31, "graphite", 1),
              (-1.25, 1.05, .58, 1.31, "alloy", 2), (-.988, 1.044, .57, 1.235, "graphite", 3),
              (-.833, 1.04, .521, 1.06, "alloy", 1), (-.7, 1.063, .424, .92, "graphite", 2),
              (.722, 1.063, .424, .92, "graphite", 3), (1.003, .992, .51, 1.04, "alloy", 1),
              (1.26, .955, .58, 1.06, "graphite", 3), (1.37, .908, .48, .876, "alloy", 2)]
    rings, tags = [], []
    for y, offset, width, length, skin, last in levels:
        if p.level <= last:
            rings.append([(s*offset+x, y, z+.1) for x, z in rounded_outline(width, length, width*.24)])
            tags.append(skin)
    p.shell(rings, tags[0], band_surfaces=tags[1:], cap_surface="porcelain", planar_sides=True)
    for face in (-1, 1):
        if face > 0 and p.level >= 1:
            continue
        z = .1+face*.565
        block(p, (s*1.09, .035, z), (.39, 1.69, .25), "rubber", .079, .015)
        block(p, (s*1.09, .035, z+face*.09), (.311, 1.48, .169), "vent", .06)
        for d in (-1, 1):
            block(p, (s*1.09+d*.158, .035, z+face*.115), (.044, 1.464, .125), "copper", .013)
        if p.level == 0:
            for j in range(-4, 5, 1 if face < 0 else 2):
                block(p, (s*1.09, j*.134+.035, z+face*.18), (.286, .039, .077), "alloy", 0)
        for sign in (-1, 1):
            x = s*1.044
            block(p, (x, .035+sign*.874, z), (.418, .526, .413), "porcelain", .074, .033, -.205*sign*s)
            if p.level <= 1:
                block(p, (x, .035+sign*.875, z+face*.211), (.272, .061, .027), "graphite", 0)
                block(p, (x, .035+sign*.875, z+face*.226), (.181, .015, .01), "cyan", 0)
                if p.level == 0 and face < 0:
                    for side in (-1, 1):
                        centre = (x+side*.088+s*.027, .035+sign*.73, z-.208)
                        p.tube(centre, -Z, [(-.004, .021), (.005, .021), (.008, .016)], 6,
                               "silver", cap_surface="graphite", smooth=False)
    if p.level < 3:
        block(p, (s*1.267, .023, .1), (.134, 1.51, .595), "porcelain", .055, .019)
        block(p, (s*1.331, .025, .1), (.028, 1.18, .352), "graphite", .01)
        if p.level <= 1:
            for i in (-1, 1):
                block(p, (s*1.345, .02, .1+i*.118), (.009, 1.026, .022), "cyan", 0)
    if p.level == 0:
        for y in (-.98, .97):
            for z in (-.13, .33):
                p.tube((s*1.21, y, z), s*X, [(0, .055), (.087, .055), (.103, .042)], 6,
                       "alloy", cap_surface="rubber", smooth=False)


def shoes(p):
    # A divided guide race leaves the charge visible through the spaces between the shoes.
    for n in range(3):
        start = n*tau/3 + .28
        for r0, r1, low, high, tag, last, arc in (
            (.588, .761, -.067, .067, "graphite", 3, .86), (.601, .75, .066, .089, "silver", 1, .91),
            (.601, .75, -.089, -.066, "copper", 1, .91), (.759, .795, -.041, .041, "alloy", 2, .74),
            (.793, .801, -.009, .009, "cyan", 2, .48), (.587, .599, -.067, .067, "cyan", 0, .8)):
            if p.level > last:
                continue
            rings = []
            steps = (7, 5, 3, 2)[p.level]
            for j in range(steps+1):
                a = start + arc*(j/steps-.5)
                rings.append([(r*sin(a), .07+h, r*cos(a)) for r, h in
                              ((r0, low), (r0, high), (r1, high), (r1, low))])
            p.shell(rings, tag, planar_sides=True)
        if p.level == 0:
            for side in (-1, 1):
                for j in range(3):
                    rings = []
                    for a in (start+side*(.266+j*.034)+offset for offset in (0, .016)):
                        rings.append([(r*sin(a), .07+h, r*cos(a)) for r, h in
                                      ((.78, -.063), (.78, .063), (.805, .063), (.805, -.063))])
                    p.shell(rings, "copper", planar_sides=True)


def charge(p):
    # Wrap the convection map continuously around the deformed billet.
    point = len(p.points)
    cols, rows = [(24, 13), (16, 8), (10, 5), (7, 4)][p.level]
    rings = []
    for i in range(rows+1):
        a = pi*(i/rows-.5)*.94
        ring = []
        for j in range(cols):
            b = tau*j/cols
            ripple = .029*sin(3*b+3*a) + .021*cos(6*b-7*a) + .015*sin(11*b+2*a)
            r = (.366+.045*cos(2*b+a)+ripple)*cos(a)
            lift = .023*sin(4*b+3*a)*cos(a)
            ring.append((r*cos(b), .07+.402*sin(a)+lift, -r*sin(b)))
        rings.append(ring)
    first = len(p.faces)
    p.shell(rings, "hot", smooth=True)
    if p.textured:
        for i in range(rows):
            for j in range(cols):
                p.uv[first+i*cols+j] = [((3+506*u/cols)/512, 1-(286-280*v/rows)/512)
                                         for u, v in ((j, i), (j+1, i), (j+1, i+1), (j, i+1))]
        for i in (-1, -2):
            p.uv[i] = [(.5+x*.6, .68+z*.6) for x, y, z in (p.points[k] for k in p.faces[i])]

    if p.level == 0:
        for j in range(10):
            b, r = j*2.4, .009+.006*(j % 4)
            centre = (.448*cos(b), .07 + .26*sin(b*3.37), -.448*sin(b))
            p.tube(centre, Y, [(-r, .35*r), (0, r), (r, .35*r)], 5, "melt")

    # Stow inside the lower pole when the renderer has no free animation joints.
    for i in range(point, len(p.points)):
        p.points[i] = .4*(p.points[i]-AXIS) - .62*Y


def readout(p, y, z, width, height, rect):
    w, h = width/2, height/2
    path = [(-w, h), (w, h), (w, -h), (-w, -h)]
    p.shell([[(x, y+dy, plane) for x, dy in path] for plane in (z+.005, z)], "rubber")
    p.surfaces[-1] = "hot" if p.on else "dark"
    l, t, r, b = rect
    p.uv[-1] = [(u/512, 1-v/512) for u, v in ((r, t), (l, t), (l, b), (r, b))]


def operator(p):
    # The console overlooks a stepped throat for drawing out finished bars.
    block(p, (0, -1.107, -1.108), (1.23, .81, .31), "graphite", .106, .024)
    block(p, (0, -1.229, -1.219), (1.036, .364, .19), "rubber", .06)
    if p.level <= 2:
        block(p, (0, -1.428, -1.232), (1.09, .071, .23), "silver", .032, .009)
        block(p, (0, -1.089, -1.315), (.885, .012, .025), "melt", 0)
    block(p, (0, -.877, -1.265), (.963, .307, .128), "alloy", .042, .018)
    block(p, (0, -.877, -1.323), (.896, .255, .034), "glass", .01)
    if p.textured:
        readout(p, -.877, -1.344, .858, .226, (4, 375, 508, 506))
    if p.level == 0:
        for i in range(3):
            y = -1.168 - .082*i
            p.tube((0, y, -1.31), X, [(-.471, .038), (.471, .038)], 10, "alloy")
        for i in range(9):
            block(p, ((i-4)*.094, -1.418, -1.346), (.061, .019, .008), "graphite", 0)
        for s in (-1, 1):
            block(p, (s*.508, -1.352, -1.24), (.064, .158, .218), "alloy")
            block(p, (s*.713, -1.116, -.93), (.222, .511, .36), "porcelain", .06, .021)
            for j in range(4):
                block(p, (s*.713, -1.212+j*.064, -1.112), (.142, .026, .022), "rubber", 0)
    block(p, (0, 1.221, -.941), (1.03, .209, .198), "alloy", .062, .018)
    block(p, (0, 1.221, -1.036), (.85, .129, .028), "glass", .01)
    if p.textured:
        readout(p, 1.221, -1.055, .806, .119, (145, 304, 498, 358))


def optics(p):
    for i, tag in enumerate(p.surfaces):
        if tag not in ("cyan", "melt"):
            continue
        p.surfaces[i] = ("hot" if p.textured else tag) if p.on else "dark"
        if p.textured:
            y = 314 if tag == "cyan" else 352
            p.uv[i] = [(.09+.04*u, 1-(y+5*v)/512) for u, v in p.uv[i]]


for lit in (False, True):
    for lod in range(4):
        m = Machine(lod, SKINS)
        m.on = lit
        furnace(m)
        for side in (-1, 1):
            stanchion(m, side)
        shoes(m)
        if lit and lod < 3:
            charge(m)
        operator(m)
        optics(m)
        m.build("forge_tek_lit" if lit else "forge_tek")
