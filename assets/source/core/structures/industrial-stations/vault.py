"""An armoured door with a graduated lock, a four-bolt rack and a key override."""

from math import cos, sin, tau

from hand_geometry import X, Y, Z
from secure import _case, _front, _outline

PLATE = "blued"
STEEL = "satin"
ATLAS = "lockwork"


def body(prop):
    level = prop.level
    # Two raised collars surround the skin and stop short of the projecting door.
    sections = [(-1.25, 0 if level == 2 else .025, PLATE, 3), (-1.215, 0, PLATE, 1),
                (-1.105, .012 if level == 2 else 0, STEEL, 3), (-1.085, .026, PLATE, 1),
                (-1.047, .026, STEEL, 0), (-1.034, .012, PLATE, 1),
                (1.056, .012, STEEL, 1), (1.070, .026, PLATE, 0),
                (1.103, .026, STEEL, 1), (1.125, .012 if level == 2 else 0, PLATE, 3),
                (1.22, 0, PLATE, 1), (1.25, 0 if level == 2 else .034, PLATE, 3)]
    rows = [row for row in sections if level <= row[3]]
    rings = [[(x, y, z + .134) for x, z in _outline(prop, 1.5 - 2*d, .982 - 2*d, .073 if level < 3 else 0)]
             for y, d, _, _ in rows]
    bands = [row[2] for row in rows[:-1]]
    if level >= 2:
        bands = [PLATE, PLATE, PLATE]
    prop.shell(rings, PLATE, planar_sides=True, band_surfaces=bands)
    if level <= 2:
        for side in (-1, 1):
            lo, hi = sorted((side * .72, side * .75))
            for z in (-.208, .472):
                _case(prop, (lo, -1.033, z-.042), (hi, 1.056, z+.042), PLATE, cut=.009 if level == 0 else 0)
            if level == 0:
                lo, hi = sorted((side * .72, side * .747))
                for y in (-.68, .70):
                    _case(prop, (lo, y-.045, -.17), (hi, y+.045, .44), PLATE)
                    for z in (-.11, .38):
                        prop.tube((0, y, z), side*X, [(.746, .029), (.750, .024)], 6, STEEL, smooth=False)
        for x in (-.50, .50):
            _case(prop, (x-.046, -1.033, .598), (x+.046, 1.056, .625), PLATE)


def door(prop):
    level = prop.level
    # The exposed steel lips step down to the dark seal and back up to the door face.
    profile = [(.325, .686, PLATE, 3), (.400, .686, STEEL, 3),
               (.425, .661, PLATE, 1), (.425, .615, PLATE, 3),
               (.389, .593, PLATE, 1), (.389, .565, PLATE, 3),
               (.463, .565, STEEL, 1), (.475, .550, PLATE, 3),
               (.475, .522, PLATE, 1), (.457, .503, PLATE, 3)]
    rows = [row for row in profile if level <= row[3]]
    rings = [[(x, y + .01, -z) for x, y in _outline(prop, 2*w, 2*w + .75, .069 if level < 3 else 0)]
             for z, w, _, _ in rows]
    prop.shell(rings, PLATE, planar_sides=True, band_surfaces=[row[2] for row in rows[:-1]])

    cap(prop, 0, .01, 294, 512, 548)
    if level <= 1:
        for y, width, height, v, scale in ((.427, .322, .101, 520, 1280), (-.493, .246, .076, 670, 1500)):
            _front(prop, (.238-width/2, y-height/2, -.465), (.238+width/2, y+height/2, -.451),
                   STEEL, cut=.005)
            cap(prop, .238, y, 800, v, scale)
    if level == 0:
        for x in (-.443, .443):
            for y in (-.83, -.507, -.09, .183, .565, .85):
                bolt(prop, x, y, .457, .016)


def cap(prop, x, y, u, v, scale):
    if not prop.textured:
        return
    prop.surfaces[-1] = ATLAS
    prop.uv[-1] = [((u-(prop.points[i].x-x)*scale)/1024, 1-(v-(prop.points[i].y-y)*scale)/1024)
                   for i in prop.faces[-1]]


def bolt(prop, x, y, depth, r):
    prop.tube((x, y, -depth), -Z, [(-.004, r), (.006, r), (.009, r*.86)], 6, STEEL, smooth=False)
    cap(prop, x, y, 922, 866, 71/r)


def lathe(prop, centre, axis, profile, sides):
    rows = [row for row in profile if prop.level <= row[3]]
    prop.tube(centre, axis, [(z, r) for z, r, _, _ in rows], sides[prop.level], PLATE,
              band_surfaces=[s for _, _, s, _ in rows[:-1]], cap_surface=rows[-1][2])


def hinges(prop):
    level = prop.level
    for y in (-.714, .734):
        if level == 3:
            _front(prop, (.534, y-.178, -.552), (.66, y+.178, -.40), PLATE)
            continue
        _front(prop, (.262, y-.087, -.51), (.641, y+.087, -.392), PLATE,
               cut=.044 if level <= 1 else 0, bevel=.007 if level == 0 else 0)
        # Oil grooves and the pin shoulders catch the light between the painted knuckles.
        shoulders = [(-.216, .034, STEEL, 2), (-.198, .034, PLATE, 0),
                     (-.193, .068, PLATE, 1), (-.18, .074, PLATE, 2),
                     (-.114, .074, STEEL, 0), (-.106, .066, STEEL, 1),
                     (-.094, .066, PLATE, 0), (-.09, .081, PLATE, 1),
                     (.09, .081, PLATE, 1), (.094, .066, STEEL, 0),
                     (.106, .066, STEEL, 1), (.114, .074, PLATE, 0),
                     (.18, .074, PLATE, 2), (.193, .068, PLATE, 1),
                     (.198, .034, STEEL, 0), (.216, .034, STEEL, 2)]
        lathe(prop, (.604, y, -.482), Y, shoulders, (14, 8, 6))
        if level == 0:
            for x in (.325, .467):
                for dy in (-.041,.041):
                    bolt(prop, x, y+dy, .51, .022)
            for offset in (-.152,.152):
                _front(prop, (.556, y+offset-.037, -.448), (.668, y+offset+.037, -.39), PLATE, cut=.01)


def crossbolts(prop):
    level = prop.level
    # The two long bolts run into the jamb. A second pair drives from the same vertical rack.
    for y in (-.714, .734, -.346, .296):
        long = abs(y) > .5
        end = -.074 if long else -.225
        if level >= 2:
            _front(prop, (-.63, y-.043, -.54), (end, y+.043, -.43), STEEL)
            continue
        r = .037 if long else .029
        prop.tube((0, y, -.502), X, [(-.637, r), (end, r)], (14, 8)[level], STEEL)
        for x in ((-.603, -.405, -.110) if long else (-.603, -.405, -.254)):
            _front(prop, (x-.048, y-.077, -.553), (x+.048, y+.077, -.404), PLATE,
                   cut=.018 if not level else 0)
            if level == 0:
                for dy in (-.055, .055):
                    bolt(prop, x, y+dy, .553, .012)
                if x == -.405:
                    prop.tube((x, y, -.502), X, [(-.059, r+.006), (.059, r+.006)], 12, STEEL)
    _front(prop, (-.146, -.787, -.499), (-.074, .808, -.442), STEEL)
    _front(prop, (-.277, -.404, -.495), (-.230, .334, -.446), STEEL)
    if level <= 1:
        for y in (-.346, .296):
            _front(prop, (-.26, y-.026, -.517), (-.097, y+.026, -.476), PLATE, cut=.012)
        for y in (-.534,.603):
            _front(prop, (-.175, y-.036, -.514), (-.045, y+.036, -.451), PLATE, cut=.014)


def wheel(prop):
    level = prop.level
    centre = (-.110, -.05, 0)
    rim = [(.583, .249, 3), (.587, .259, 1), (.595, .266, 0), (.611, .266, 3),
           (.621, .259, 1), (.625, .249, 3), (.621, .237, 0), (.611, .230, 1),
           (.596, .230, 3), (.587, .235, 0)]
    prop.tube(centre, -Z, [(z, r) for z, r, last in rim if level <= last],
              (38, 22, 12, 8)[level], STEEL, closed=True)
    for index in range(3):
        angle = (index + .24)*tau/6
        axis = X*cos(angle) + Y*sin(angle)
        if level == 0:
            profile = [(-.244,.018), (-.203,.012), (-.081,.019), (.081,.019), (.203,.012), (.244,.018)]
        else:
            profile = [(-.244, .016), (.244, .016)]
        prop.tube((centre[0], centre[1], -.601), axis, profile, (8, 6, 4, 4)[level], STEEL)
    hub = [(.445, .177, PLATE, 3), (.513, .177, STEEL, 1), (.52, .171, PLATE, 1),
           (.52, .123, PLATE, 0), (.542, .109, STEEL, 2), (.548, .101, PLATE, 1),
           (.548, .069, STEEL, 3), (.561, .069, PLATE, 0), (.567, .06, PLATE, 1),
           (.618, .06, STEEL, 1), (.625, .054, STEEL, 3)]
    lathe(prop, centre, -Z, hub, (24, 14, 8, 6))
    cap(prop, centre[0], centre[1], 707, 866, 1900)
    if level == 0:
        for i in range(8):
            angle = i*tau/8
            bolt(prop, centre[0]+.145*cos(angle), centre[1]+.145*sin(angle), .52, .014)


def dial(prop):
    level = prop.level
    centre = (-.110, .424, 0)
    bezel = [(.445, .113, PLATE, 3), (.502, .113, STEEL, 1),
             (.511, .104, STEEL, 2), (.511, .094, PLATE, 1), (.507, .091, PLATE, 3)]
    lathe(prop, centre, -Z, bezel, (32, 18, 10, 6))
    cap(prop, centre[0], centre[1], 800, 224, 2100)
    if level <= 2:
        knob = [(.506, .041, STEEL, 2), (.521, .041, PLATE, 0), (.525, .049, PLATE, 1),
                (.558, .049, STEEL, 1), (.564, .041, PLATE, 2)]
        lathe(prop, centre, -Z, knob, (24, 12, 6))
        _front(prop, (-.114, .441, -.568), (-.106, .464, -.56), STEEL)


def vault(prop):
    body(prop)
    door(prop)
    hinges(prop)
    crossbolts(prop)
    wheel(prop)
    dial(prop)
