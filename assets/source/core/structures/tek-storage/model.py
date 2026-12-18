"""A solid-state archive and an axial storage cartridge. Both open toward -Z."""

from math import cos, sin, tau
from pathlib import Path
import sys

from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "items"))
from hand_geometry import Y, Z, rounded_outline

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tek-energy"))
from precision import Machine, FINISH

CASE, TRIM, LENS = "graphite", "alloy", "current"
GLASS, RUBBER, COPPER = "glass", "rubber", "copper"
STEEL, VENT = "silver", "vent"
SIDES = (-1, 1)


def front(x, y, d):
    return (x, y, -d)


def back(x, y, d):
    return (-x, y, d)


def cheek(x, y, d):
    return (d, y, x)


def rect(x, y, w, h, cut=0):
    if cut:
        return [(x+u, y+v) for u, v in rounded_outline(w, h, cut)]
    return [(x+u*w/2, y+v*h/2) for u, v in ((-1, 1), (1, 1), (1, -1), (-1, -1))]


def casting(p, outline, start, end, skin, bevel=0, at=front):
    """The chamfer follows the edge bisector so a long panel keeps a constant rim."""
    pts = list(map(Vector, outline))
    if sum(a.cross(b) for a, b in zip(pts, pts[1:]+pts[:1])) > 0:
        pts.reverse()
    rings = [[at(*point, start) for point in pts]]
    if bevel:
        rings.append([at(*point, end-bevel) for point in pts])
        dirs = [(v-pts[i-1]).normalized() for i, v in enumerate(pts)]
        offsets = [(a+b)*(bevel/(1+a.dot(b))) for a, b in zip(dirs, dirs[1:]+dirs[:1])]
        pts = [v + Vector((d.y, -d.x)) for v, d in zip(pts, offsets)]
    rings.append([at(*point, end) for point in pts])
    p.shell(rings, skin, planar_sides=True)


def block(p, x, y, width, height, rear, nose, skin, cut=0, bevel=0):
    casting(p, rect(x, y, width, height, cut), rear, nose, skin, bevel)


def display(p, x, y, w, h, depth, surface):
    outline = rect(x, y, w, h)
    p.shell([[(u, v, -d) for u, v in outline] for d in (depth-.006, depth)],
            GLASS, cap_surface=surface if p.textured else GLASS, planar_sides=True)
    if not p.textured:
        if surface == "meter":
            block(p, x, y, w*.72, h*.18, depth-.002, depth+.003, LENS)
        else:
            # The stack on the display stays legible after the lettering disappears.
            for offset in (-.088, 0, .088):
                ring = [(0, .10), (.208, 0), (0, -.10), (-.208, 0)]
                casting(p, [(x+a, y+b+offset) for a, b in ring], depth-.003, depth+.002+offset*.012,
                        LENS if offset == .088 else "cold")


def fastener(p, x, y, d, r):
    p.tube((x, y, 0), -Z, [(d-.003, r), (d+.002, r*.88)], 6, TRIM, smooth=False)
    p.tube((x, y, 0), -Z, [(d, r*.47), (d+.003, r*.47)], 6, RUBBER, smooth=False)


def yoke(p):
    l = p.level
    # The runners take the weight of the next cartridge, clear of the drum.
    for x in SIDES:
        for y in SIDES:
            block(p, x*.426, y*.458, .148, .084, -.5, .466, CASE,
                  .009 if l < 2 else 0, .004 if l == 0 else 0)
            if l < 2:
                block(p, x*.426, y*.476, .141, .022, -.49, .471, TRIM)
                block(p, x*.426, y*.445, .086, .023, .464, .472, RUBBER)
            if l == 0:
                fastener(p, x*.426, y*.445, .473, .008)

    for d in (-.375, .319):
        for s in SIDES:
            block(p, 0, s*.442, .842, .068 if l < 3 else .093, d-.05, d+.05, CASE)
            block(p, s*.456, 0, .041, .85, d-.04, d+.04, TRIM)
            if l < 3:
                for y in SIDES:
                    stay = [(.396, .422), (.461, .422), (.461, .254),
                            (.367, .153), (.208, .302)]
                    casting(p, [(x*s, h*y) for x, h in stay], d-.029, d+.029, CASE,
                            .006 if l == 0 else 0)
    if l < 3:
        for a in range(4):
            angle = tau*(a+.5)/4
            x, y = .492*cos(angle), .492*sin(angle)
            tie = [(-.396, .016), (.37, .016)]
            if l == 1:
                tie = [(-.396, .016), (.345, .016), (.39, .031)]
            if l == 2:
                tie = [(-.396, .016), (.39, .025)]
            p.tube((x, y, 0), -Z, tie, (8, 5, 4)[l], TRIM)
            if l == 0:
                p.tube((x, y, 0), -Z, [(.345, .032), (.378, .032), (.392, .022)], 8, CASE)


def cartridge(p):
    l = p.level
    yoke(p)
    # Turn the barrel and its two shoulders from one continuous section.
    sections = [(-.472, .246, CASE, 3), (-.472, .31, TRIM, 1), (-.446, .353, CASE, 2),
                (-.415, .402, CASE, 3), (-.381, .402, TRIM, 1), (-.355, .389, CASE, 2),
                (-.277, .401, TRIM, 2),
                (-.252, .326, CASE, 3), (-.224, .318, RUBBER, 1),
                (-.182, .318, COPPER, 0), (-.164, .318, CASE, 0),
                (-.044, .318, COPPER, 1), (-.023, .318, CASE, 1),
                (.096, .318, COPPER, 0), (.114, .318, CASE, 0), (.171, .318, COPPER, 3),
                (.193, .333, RUBBER, 1), (.215, .388, CASE, 2), (.222, .395, TRIM, 0),
                (.245, .395, TRIM, 1), (.298, .389, CASE, 1),
                (.315, .412, CASE, 3), (.357, .412, CASE, 2), (.364, .406, TRIM, 0),
                (.374, .387, TRIM, 1), (.39, .386, CASE, 2), (.418, .36, CASE, 3),
                (.418, .295, CASE, 1), (.403, .283, RUBBER, 2), (.403, .275, LENS, 2),
                (.427, .252, CASE, 3), (.436, .249, TRIM, 1), (.448, .231, TRIM, 2),
                (.448, .215, CASE, 0), (.433, .198, RUBBER, 1), (.377, .174, CASE, 3)]
    profile = [(d, r, skin) for d, r, skin, last in sections if l <= last]
    p.tube((0, 0, 0), -Z, [(d, r) for d, r, _ in profile], (30, 20, 14, 12)[l], CASE,
           band_surfaces=[skin for _, _, skin in profile[1:]], cap_surface=GLASS)
    if l < 2:
        for i in range(6):
            a = i*tau/6
            x, y = cos(a), sin(a)
            block_face = [(.301, -.018), (.324, -.029), (.384, -.029),
                          (.384, .029), (.324, .029), (.301, .018)]
            casting(p, [(r*x-t*y, r*y+t*x) for r, t in block_face], .36, .434,
                    CASE, .004 if l == 0 else 0)
            if l == 0:
                fastener(p, x*.326, y*.326, .434, .012)
    if l == 0:
        for i in range(10):
            a = i*tau/10
            x, y = .326*cos(a), .326*sin(a)
            p.tube((x, y, 0), -Z, [(-.266, .009), (.231, .009)], 6, CASE)
        p.tube((0, 0, 0), -Z, [(-.478, .143), (-.471, .162)], 24, TRIM)
    display(p, 0, 0, .292, .162, .386, "meter")


def plinth(p):
    l = p.level
    # A cast shoe with a rubber sole carries the two uprights.
    steps = [(-.95, 1.244, .376, RUBBER), (-.931, 1.244, .376, RUBBER),
             (-.926, 1.30, .40, CASE), (-.883, 1.30, .40, CASE),
             (-.874, 1.282, .382, TRIM), (-.867, 1.202, .32, RUBBER),
             (-.795, 1.202, .32, CASE), (-.77, 1.164, .284, TRIM)]
    if l == 2:
        steps = [steps[i] for i in (0, 2, 3, 5, 7)]
    if l == 3:
        steps = [(-.95, 1.30, .40, CASE), steps[-1]]
    p.shell([[(x, y, z) for x, z in rounded_outline(w, d, .037)]
             for y, w, d, _ in steps], CASE, planar_sides=True,
            band_surfaces=[s for _, _, _, s in steps[1:]])
    for x in (-.39, .41):
        block(p, x, -.724, .175, .266, -.092, .128, TRIM, .01 if l < 2 else 0)
        if l < 2:
            block(p, x, -.709, .125, .211, -.121, .133, RUBBER, .007)
            for s in SIDES:
                casting(p, [(-.146, -.794), (-.092, -.61), (.046, -.61),
                            (.114, -.741), (.114, -.794)], x+s*.07-.011, x+s*.07+.011,
                        TRIM, .004 if l == 0 else 0, cheek)
                if l == 0:
                    fastener(p, x+s*.04, -.735, .134, .012)
    if l < 2:
        block(p, 0, -.821, .508, .067, .155, .163, VENT)
        for x in (-.55, .55):
            block(p, x, -.82, .062, .044, .154, .17, CASE, .005)
            block(p, x, -.82, .04, .006, .168, .172, LENS)


def drives(p):
    l = p.level
    # Each removable blade ends in a captive release key and an optical index.
    block(p, -.38, .126, .326, 1.526, -.098, .086, RUBBER, .011 if l < 2 else 0)
    for i in range(5):
        x = -.506 + i*.063
        block(p, x, .167, .053, 1.36, .081, .109, CASE if i % 2 else TRIM,
              .005 if l < 2 else 0, .003 if l == 0 else 0)
        if l < 3:
            block(p, x, .236, .033, 1.12, .105, .114, RUBBER if i % 2 == 0 else VENT)
            block(p, x, -.423, .045, .162, .107, .133, STEEL, .004 if l < 2 else 0)
        if l < 2:
            block(p, x, -.423, .026, .095, .131, .136, CASE, .005)
            block(p, x, .737, .007, .078 if i != 2 else .022, .111, .118, LENS)
            block(p, x, -.262, .009, .096, .11, .119, COPPER)
            block(p, x, .824, .021, .014, .107, .113, RUBBER)
            if l == 0:
                for s in SIDES:
                    fastener(p, x, -.423+s*.065, .134, .009)
                for k in range(3):
                    block(p, x, -.155+.027*k, .023, .008, .112, .119, TRIM)
                block(p, x, .68, .009, .012, .112, .118, LENS)
    if l < 2:
        for y in (-.56, .872):
            block(p, -.38, y, .321, .036, .084, .11, CASE, .003)
            if l == 0:
                for x in (-.518, -.242):
                    fastener(p, x, y, .111, .01)
        block(p, -.38, -.604, .244, .009, .084, .092, COPPER)


def cooling(p):
    l = p.level
    # Fins stop short of each header to expose the heat pipes on the return.
    block(p, -.573, .12, .06, 1.56, -.08, .08, VENT)
    for y in (-.59, .846):
        block(p, -.59, y, .101, .128, -.11, .117, CASE, .009 if l < 2 else 0)
    if l < 2:
        for z in (-.053, .013, .063):
            p.tube((-.618, 0, z), Y, [(-.561, .017), (.814, .017)], 10 if l == 0 else 6, COPPER)
    if l == 0:
        for i in range(36):
            y = -.458 + .033*i
            p.panel((-.594, y, 0), rounded_outline(.112, .191, .011),
                    [(0, 1), (.008, 1)], CASE if i % 6 else TRIM)
    elif l < 3:
        for i in range(18 if l == 1 else 5):
            block(p, -.594, -.438+(.066 if l == 1 else .275)*i, .112,
                  .033 if l == 1 else .161, -.095, .095, CASE)
    else:
        block(p, -.595, .124, .11, 1.24, -.095, .095, CASE)


def vault(p):
    l = p.level
    plinth(p)
    pivot = len(p.points)
    block(p, .04, .138, 1.214, 1.624, -.093, .071, CASE, .031, .008 if l < 2 else 0)
    block(p, .212, .144, .843, 1.581, .067, .094, TRIM, .014 if l < 2 else 0)
    block(p, .212, .154, .827, 1.543, .09, .103, RUBBER, .01 if l < 2 else 0)
    block(p, .212, .173, .801, 1.441, .101, .11, GLASS, .007 if l < 2 else 0)
    display(p, .212, .184, .78, 1.3, .113, "console")
    if l < 3:
        block(p, .21, -.582, .803, .048, .1, .118, CASE)
        block(p, .02, -.583, .358, .007, .117, .12, LENS)
        block(p, -.21, .13, .012, 1.552, .066, .118, STEEL)
        block(p, .046, .14, 1.133, 1.514, -.12, -.086, CASE, .022 if l < 2 else 0)
    if l < 2:
        block(p, .489, -.571, .199, .093, .109, .131, TRIM, .009, .004)
        block(p, .489, -.571, .146, .057, .128, .135, RUBBER, .005)
        block(p, .489, -.571, .112, .012, .132, .138, LENS)
        block(p, .342, -.584, .046, .009, .116, .124, COPPER)
        block(p, .212, .867, .28, .017, .109, .115, VENT)
        for y in (-.475, .766):
            casting(p, rect(-.039, y, .96, .123, .012), .117, .127, VENT, at=back)
        for x in (-.418, .36):
            casting(p, rect(x, .139, .077, 1.03, .012), .118, .131, TRIM, .004, back)
        if l == 0:
            for y in (-.583, .872):
                for x in (-.16, .585):
                    fastener(p, x, y, .119 if y < 0 else .111, .007)
            for i in range(14):
                y = .393 + i*.025
                casting(p, rect(0, y, .131, .009), .644, .65, RUBBER, at=cheek)
        for x in (-.365, .33):
            for y in (-.201, .351):
                casting(p, rect(x, y, .137, .077, .007 if l == 0 else 0),
                        .124, .137, CASE, .004 if l == 0 else 0, back)
    drives(p)
    cooling(p)
    # Lean the panel back without tilting the ground plane.
    for pt in p.points[pivot:]:
        pt.z += .063*pt.y


for name, build in (("tek_vault", vault), ("tek_dedicated_storage", cartridge)):
    for level in range(4):
        prop = Machine(level, FINISH)
        build(prop)
        prop.build(name)
