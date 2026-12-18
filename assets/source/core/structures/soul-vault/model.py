"""Cryogenic storage. The carousel exposes nine charging sockets. Tek uses two banks of cassettes."""

from math import cos, pi, sin
from pathlib import Path
import sys

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tek-energy"))
from precision import FINISH, Machine
from hand_geometry import X, Y, Z, profile, rounded_outline

SKINS = {**FINISH, "porcelain": (.48, (218, 220, 216)), "active": (1, (142, 205, 235)),
         "standby": (1, (23, 43, 53)), "aqua": (1, (114, 220, 218))}


def plate(p, x, y, back, front, w, h, tag, clip=.012):
    border = rounded_outline(w, h, clip) if clip else [(-w/2, h/2), (w/2, h/2), (w/2, -h/2), (-w/2, -h/2)]
    p.shell([[(x+u, y+v, z) for u, v in border] for z in (back, front)], tag)


def casting(p, centre, axis, w, h, cut, steps):
    u = Z if axis.x else X
    v = u.cross(axis)
    layers = [(d, inset, tag) for d, inset, tag, last in steps if p.level <= last]
    rings = []
    for depth, inset, tag in layers:
        outline = rounded_outline(w-2*inset, h-2*inset, cut-.58*inset)
        rings.append([Vector(centre) + depth*axis + a*u + b*v for a, b in outline])
    p.shell(rings, layers[0][2], band_surfaces=[r[2] for r in layers[1:]], cap_surface=layers[-1][2],
            planar_sides=True)


def fascia(p, x, y, w, h, cut, steps):
    casting(p, (x, y, 0), -Z, w, h, cut, steps)


def shell(p, w, d, cut, steps, x=0, z=0):
    casting(p, (x, 0, z), Y, w, d, cut, steps)


def turn(p, origin, axis, steps, sides, cap):
    stations = [(y, r, tag) for y, r, tag, last in steps if p.level <= last]
    p.tube(origin, axis, [(y, r) for y, r, tag in stations], sides[p.level], stations[0][2],
           band_surfaces=[tag for y, r, tag in stations[1:]], cap_surface=cap)


def side_panel(p, s, height, depth, tek):
    casting(p, (0, .02, .018), s*X, depth, height, .093, [
        (.508, .023, "graphite", 3), (.542, .002, "rubber", 2), (.556, .002, "rubber", 1),
        (.567, .008, "alloy", 0), (.582, .011, "porcelain", 3), (.593, .022, "porcelain", 1)
    ])
    if p.level == 0:
        for z in (-.17, .206):
            for y in (height*.5-.074, -.5*height+.113):
                p.tube((s*.588, y, z), s*X, [(0, .011), (.006, .011), (.008, .007)], 6, "alloy", cap_surface="rubber")
        for j in range(6):
            p.shell([[(s*x, -.292+j*.032+s*v, z+.028+.009*j) for z, v in
                      ((-.142, .007), (.142, .007), (.142, -.007), (-.142, -.007))]
                     for x in (.588, .598)], "graphite")
        if tek:
            casting(p, (0, .288, .036), s*X, .288, .33, .04, [
                (.578, 0, "graphite", 0), (.594, 0, "graphite", 0), (.596, .009, "vent", 0)
            ])
            for j in range(-3, 4):
                casting(p, (0, .288, .036+j*.033), s*X, .014, .24-.017*abs(j), .004,
                        [(.593, 0, "silver", 0), (.599, 0, "alloy", 0)])


def housing(p, glow):
    shell(p, 1.174, .816, .125, [
        (-1, .067, "rubber", 3), (-.955, .067, "rubber", 2), (-.93, .035, "alloy", 1),
        (-.899, .012, "graphite", 3), (-.88, .012, "graphite", 0), (-.879, .034, "rubber", 1),
        (-.861, .034, "rubber", 1), (-.836, 0, "porcelain", 2), (-.559, 0, "porcelain", 3),
        (-.515, .037, "porcelain", 1), (-.499, .037, "silver", 2), (-.484, .041, "graphite", 3)
    ])
    shell(p, 1.174, .816, .131, [
        (.552, .041, "graphite", 3), (.58, .041, "graphite", 2), (.591, .024, "silver", 1),
        (.618, 0, "porcelain", 1), (.861, 0, "porcelain", 3), (.921, .057, "porcelain", 3),
        (.926, .084, "rubber", 0), (.942, .084, "graphite", 1), (.97, .109, "silver", 2),
        (.98, .118, "porcelain", 3)
    ])
    shell(p, 1.072, .368, .112, [(-.54, 0, "graphite", 3), (.60, 0, "graphite", 3)], z=.248)
    if p.level <= 1:
        shell(p, .627, .368, .066, [(.97, 0, "graphite", 1), (.994, .01, "vent", 1)])
        for j in range(-3, 4):
            plate(p, 0, .992, j*.039+.006, j*.039-.006, .533, .014, "alloy", 0)
    for s in (-1, 1):
        shell(p, .158, .657, .052, [
            (-.512, .002, "graphite", 3), (-.446, .002, "graphite", 1), (-.4, .028, "alloy", 0),
            (.474, .028, "graphite", 3), (.513, .006, "alloy", 1), (.56, .006, "graphite", 3)
        ], x=s*.485, z=.025)
        side_panel(p, s, .919, .568, False)
        if p.level <= 1:
            plate(p, s*.392, .034, -.216, -.241, .066, 1.056, "graphite")
            plate(p, s*.392, .034, -.23, -.247, .011, .98, glow, 0)
        if p.level == 0:
            for y in (-.807, -.598, .647, .835):
                p.tube((s*.414, y, -.4), -Z, [(0, .011), (.01, .011), (.012, .008)], 6, "alloy", cap_surface="rubber")


def carousel(p, glow):
    drum = profile((0, 0, -.034), Y, [(-.496, .212), (.565, .212)], (24, 16, 12, 8)[p.level])
    p.shell(drum, "vent", planar_sides=True, smooth=True)
    for y in (-.294, .034, .362):
        turn(p, (0, y, -.034), Y, [
            (-.19, .259, "graphite", 3), (-.161, .321, "alloy", 1), (-.153, .346, "graphite", 2),
            (-.14, .349, "silver", 0), (-.133, .349, glow, 1), (-.12, .349, "graphite", 3),
            (-.11, .342, "alloy", 1), (-.105, .317, "silver", 0),
        ], (16, 12, 10, 8), "graphite")
        for angle in (-.83, 0, .83):
            axis = Vector((sin(angle), 0, -cos(angle)))
            root = Vector((0, y, -.034))
            # The socket surrounds a ceramic dome with a brass gasket and recessed optical contact.
            turn(p, root, axis, [
                (.183, .109, "graphite", 3), (.268, .12, "graphite", 2),
                (.279, .117, "silver", 1), (.283, .103, "alloy", 3), (.29, .094, "rubber", 0),
                (.291, .086, "copper", 1), (.307, .085, "porcelain", 0), (.329, .076, "porcelain", 2),
                (.353, .056, "porcelain", 3), (.358, .044, "porcelain", 1),
                (.366, .04, "copper", 2), (.368, .03, "silver", 0), (.367, .016, "glass", 1),
            ], (12, 8, 6, 5), glow)
            if p.level == 0:
                p.tube(root+axis*.246, Y, [(-.122, .058), (-.074, .058)], 6, "rubber")
                # Four inset tracks follow the meridians of the seated ball.
                across = axis.cross(Y)
                for radial in (Y, across, -Y, -across):
                    tangent = axis.cross(radial)
                    rings = []
                    for offset, radius in ((.29, .086), (.307, .085), (.329, .076), (.353, .056), (.359, .043)):
                        centre = root + axis*offset + radial*radius
                        rings.append([centre + a*radial + b*tangent
                                      for a, b in ((-.002, -.007), (.003, 0), (-.002, .007))])
                    p.shell(rings, "graphite", band_surfaces=["copper", "graphite", "graphite", "copper"])


def condenser(p):
    plate(p, 0, -.707, -.404, -.436, .717, .241, "graphite", .042)
    if p.level < 2:
        plate(p, 0, -.707, -.431, -.44, .682, .209, "vent", .029)
        for j in range(-3, 4):
            plate(p, 0, -.707+.026*j, -.436, -.442, .644, .007, "alloy", 0)
    for s in (-1, 1):
        if p.level <= 2:
            turn(p, (s*.462, 0, -.324), Y, [
                (-.523, .055, "graphite", 3), (-.451, .055, "graphite", 1), (-.435, .042, "silver", 0),
                (-.404, .042, "copper", 2), (-.38, .035, "graphite", 1), (.448, .035, "silver", 3),
                (.456, .04, "alloy", 0), (.484, .04, "copper", 2), (.506, .053, "silver", 1), (.582, .053, "graphite", 3),
            ], (12, 8, 6), "alloy")
        if p.level <= 1:
            p.cord([(s*.511, -.513, .338), (s*.539, -.39, .352), (s*.549, -.363, .325),
                    (s*.55, -.358, .275), (s*.55, .374, .275), (s*.55, .424, .303),
                    (s*.536, .46, .349), (s*.51, .579, .351)], .022, (9, 6)[p.level], "copper")
            plate(p, s*.402, .037, .437, .381, .094, .874, "alloy", .025)
        if p.level == 0:
            for y in (-.297, .357):
                shell(p, .096, .112, .028, [(y-.015, .002, "graphite", 0), (y+.015, .002, "alloy", 0)],
                       x=s*.462, z=-.313)
                p.tube((s*.462, y, -.353), -Z, [(0, .011), (.02, .011)], 6, "rubber")
    if p.level <= 1:
        plate(p, 0, .02, .439, .406, .667, .885, "vent", .032)
        for y in range(-5, 6):
            plate(p, 0, y*.073+.02, .448, .425, .609, .016, "graphite", 0)


def optic_uv(chart, stripe):
    us, vs = zip(*chart)
    w, h = max(us)-min(us), max(vs)-min(vs)
    x, y = (max(us)+min(us))/2, (max(vs)+min(vs))/2
    coords = [(u-x, v-y) if w >= h else (v-y, x-u) for u, v in chart]
    scale = min(1.3, .95/max(w, h), .065/min(w, h))
    return [(.5+u*scale, 1-stripe/512+v*scale) for u, v in coords]


def controller(p, glow, tek):
    y = .797 if tek else .742
    w = .576 if tek else .46
    fascia(p, 0, y, w+.172, .211, .044, [
        (.387, 0, "rubber", 3), (.416, 0, "graphite", 3), (.425, .009, "alloy", 1),
        (.426, .015, "silver", 0), (.434, .022, "glass", 2)
    ])
    if p.textured:
        for s in (-1, 1):
            x = s*(w*.5+.039)
            for j in range(3):
                plate(p, x, y+.026*(j-1), -.429, -.438, .014, .018, glow if j == 2 else "alloy", 0)
        for i, tag in enumerate(p.surfaces):
            if tag in (glow, "aqua"):
                p.surfaces[i] = glow
                stripe = 379 if tag == "aqua" else 327
                p.uv[i] = optic_uv(p.uv[i], stripe)
        for x, cy, width, h, z, top, rows in (
            (0, y, w, .135, -.438, 158 if tek else 8, 122),
            (0, -.826 if tek else -.707, .225, .042, -.445, 414, 85)
        ):
            plate(p, x, cy, z+.015, z, width, h, "graphite", 0)
            p.surfaces[-1] = glow
            p.uv[-1] = [(u/512, 1-(top+v)/512) for u, v in ((496, 0), (16, 0), (16, rows), (496, rows))]
    else:
        plate(p, 0, y, -.411, -.438, w, .1, glow, 0)


def tek_body(p, glow):
    shell(p, 1.08, .67, .108, [
        (-.88, .043, "alloy", 3), (-.69, .015, "graphite", 1),
        (.644, .015, "graphite", 3), (.791, .035, "alloy", 3)
    ], z=.085)
    shell(p, 1.176, .788, .153, [
        (-1, .1, "rubber", 3), (-.959, .1, "rubber", 2), (-.955, .088, "silver", 1),
        (-.934, .088, "graphite", 1), (-.905, .045, "porcelain", 2), (-.877, .023, "porcelain", 1),
        (-.796, .023, "porcelain", 2), (-.757, .045, "porcelain", 3),
        (-.729, .045, "graphite", 1), (-.72, .045, glow, 1), (-.684, .067, "graphite", 3)
    ])
    shell(p, 1.176, .79, .155, [
        (.663, .051, "graphite", 3), (.681, .051, "graphite", 2), (.698, .03, "silver", 1),
        (.721, .016, "porcelain", 1), (.858, .016, "porcelain", 3),
        (.938, .098, "porcelain", 2), (.948, .112, "rubber", 1), (.972, .131, "alloy", 3)
    ])
    fascia(p, 0, -.83, .782, .168, .062, [
        (.356, 0, "graphite", 3), (.417, 0, "porcelain", 3),
        (.435, .018, "silver", 1), (.439, .023, "graphite", 2)
    ])
    if p.level < 2:
        shell(p, .716, .361, .07, [(.955, 0, "alloy", 1), (.989, .018, "vent", 1)])
        for s in (-1, 1):
            for j in range(3):
                plate(p, s*(.181+j*.044), -.829, -.433, -.442, .022, .084, "vent", 0)
        plate(p, 0, -.017, .431, .401, .83, 1.246, "vent", .094)
        for j in range(-6, 7):
            plate(p, 0, j*.084, .446, .428, .704, .018, "alloy", 0)
    for s in (-1, 1):
        side_panel(p, s, 1.296, .517, True)
        # A tapered ceramic vane frames each row of cassettes.
        rings = []
        tags = []
        for y, x, w, front, skin, last in (
            (-.929, .44, .116, .322, "graphite", 3), (-.797, .504, .164, .386, "porcelain", 3),
            (-.716, .508, .172, .397, "porcelain", 1), (-.681, .516, .146, .381, "silver", 0),
            (-.624, .51, .147, .369, "graphite", 1), (-.453, .5, .108, .346, "porcelain", 2),
            (.452, .5, .108, .346, "porcelain", 3), (.62, .51, .146, .369, "porcelain", 1),
            (.675, .507, .146, .381, "graphite", 1), (.718, .504, .154, .395, "silver", 0),
            (.825, .491, .151, .39, "porcelain", 3), (.912, .404, .128, .346, "porcelain", 3)
        ):
            if p.level <= last:
                rings.append([(x*s+u, y, .053-front+v) for u, v in rounded_outline(w, .106, .037)])
                tags.append(skin)
        p.shell(rings, tags[0], band_surfaces=tags[1:], cap_surface=tags[-1])
        if p.level < 2:
            plate(p, .502*s, 0, -.322, -.351, .03, .926, "graphite", .009)
            plate(p, .502*s, 0, -.342, -.354, .009, .89, "aqua", 0)
            p.tube((s*.437, 0, -.281), Y, [(-.785, .022), (.743, .022)], (12, 6)[p.level], "silver")
            for j in (-1, 1):
                plate(p, .498*s, .552*j, -.326, -.371, .043, .083, "alloy")
                plate(p, .498*s, .552*j, -.369, -.375, .021, .036, glow, 0)


def cassette(p, s, y, glow):
    x = .272*s
    fascia(p, x, y, .336, .241, .044, [
        (.211, 0, "graphite", 3), (.301, 0, "graphite", 2), (.32, .009, "silver", 1),
        (.325, .015, "alloy", 0), (.325, .022, "rubber", 0), (.34, .026, "glass", 3)
    ])
    if p.level < 3:
        plate(p, x, y-.086, -.329, -.353, .212, .015, "aqua", 0)
    if p.textured:
        for j in range(-1, 2):
            cx = x+.082*j
            plate(p, cx, y+.012, -.334, -.356, .064, .133, "graphite", .012 if p.level == 0 else 0)
            plate(p, cx, y+.047, -.349, -.365, .054, .046, "alloy", 0)
            if p.level == 0:
                plate(p, cx, y-.006, -.353, -.36, .032, .039, glow, 0)
                plate(p, cx, y-.041, -.355, -.359, .046, .009, "silver", 0)
    if p.level == 0:
        p.tube((s*.427, y, -.252), Y, [(-.087, .035), (-.08, .038), (.077, .038), (.084, .035)],
               8, "graphite", band_surfaces=["alloy", "graphite", "silver"])


def transfer(p, glow):
    fascia(p, 0, -.005, .19, 1.455, .061, [
        (.189, 0, "graphite", 3), (.373, 0, "graphite", 2), (.406, .02, "silver", 1),
        (.421, .035, "porcelain", 3)
    ])
    if p.level <= 2:
        for s in (-1, 1):
            plate(p, 0, .442*s, -.41, -.424, .045, .414, "glass", .015)
            plate(p, 0, .442*s, -.419, -.427, .013, .36, "aqua", 0)
    turn(p, (0, 0, 0), -Z, [
        (.228, .178, "graphite", 3), (.346, .178, "graphite", 1), (.359, .181, "alloy", 2),
        (.371, .181, "copper", 1), (.386, .172, "graphite", 3), (.401, .166, "porcelain", 0),
        (.418, .139, "porcelain", 1), (.423, .125, "silver", 0), (.425, .113, "glass", 2),
        (.427, .106, "aqua", 1), (.427, .084, "graphite", 0), (.439, .072, "silver", 1),
        (.446, .058, "glass", 3), (.448, .052, glow, 0), (.449, .034, "glass", 0)
    ], (32, 20, 12, 8), "glass")
    if p.level == 0:
        for j in range(8):
            p.tube((.151*sin(pi*j/4), .151*cos(pi*j/4), -.397), -Z,
                   [(0, .009), (.016, .009)], 6, "alloy", cap_surface="rubber")


for tek in (False, True):
    for lit in (False, True):
        glow = "active" if lit else "standby"
        for level in range(4):
            p = Machine(level, SKINS)
            if tek:
                tek_body(p, glow)
                for s in (-1, 1):
                    for row in range(-2, 3):
                        cassette(p, s, row*.263, glow)
                transfer(p, glow)
                if level >= 2 and not lit:
                    p.surfaces = ["standby" if skin == "aqua" else skin for skin in p.surfaces]
            else:
                housing(p, glow)
                carousel(p, glow)
                condenser(p)
            controller(p, glow, tek)
            p.build("soul_vault" + ("_tek" if tek else "") + ("_lit" if lit else ""))
