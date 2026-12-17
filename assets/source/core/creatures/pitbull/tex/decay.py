"""Paint the drying coat, hollow sockets and patches of bare hide in metres."""

import numpy as np
from scipy.ndimage import map_coordinates

from frame import place
from landmarks import EYES

EYE_CENTRES = place([eye[0] for eye in EYES.values()])
GRAIN = np.random.default_rng(1453).uniform(-1, 1, (64, 64, 64)).astype('f4')

# Neighbouring lobes describe one torn patch across the short fur.
PATCHES = [
    ((.105, -.074, .395), (.049, .061, .031), -.36),
    ((.103, -.044, .408), (.045, .037, .024), .56),
    ((.102, -.104, .381), (.050, .034, .017), .82),
    ((.124, .206, .407), (.050, .035, .048), -.39),
    ((.135, .229, .387), (.048, .016, .030), .43),
    ((-.089, .013, .387), (.051, .051, .032), .56),
    ((-.061, .070, .369), (.046, .038, .019), -.12),
    ((-.083, -.225, .363), (.049, .029, .051), .27),
    ((.145, -.177, .211), (.023, .025, .030), -.24),
    ((-.078, .259, .137), (.026, .019, .034), .55),
    ((.200, -.365, .492), (.029, .027, .014), -.34),
]


def noise(p, frequency, offset):
    return map_coordinates(GRAIN, p.T * frequency + offset, order=1, mode='grid-wrap', prefilter=False)


def ramp(lo, hi, value):
    t = np.clip((value - lo) / (hi - lo), 0, 1)
    return t*t*(3-2*t)


def mix(a, b, amount):
    return a + (b-a) * amount[:, None]


def hide(pos, chip, hair, colour):
    x, y, z = pos.T
    edge = np.full(len(x), -4.)
    for (cx, cy, cz), (rx, ry, rz), angle in PATCHES:
        dy, dz = y-cy, z-cz
        u = (np.cos(angle)*dy + np.sin(angle)*dz) / ry
        v = (-np.sin(angle)*dy + np.cos(angle)*dz) / rz
        distance = np.sqrt(((x-cx)/rx)**2 + u*u + v*v)
        edge = np.maximum(edge, 1-distance)
    edge += chip
    fringe = ramp(-.38, -.07, edge) * (1-ramp(.02, .23, edge))
    bare = ramp(-.03, .14, edge)
    rim = np.array([.26, .179, .139]) + (.052*hair)[:, None]
    colour = mix(colour, rim, .86*fringe)

    # The rib tips catch the light above the hollow between each pair.
    rib_axis = y - .12*(z-.40) + 1.8*(z-.41)**2
    ribs = np.cos(rib_axis*2*np.pi/.032 + .18*hair)
    rib_area = (ramp(-.15, -.11, y) * (1-ramp(-.015, .045, y)) *
                ramp(.315, .363, z) * (1-ramp(.435, .476, z)))
    exposed = np.array([.51, .363, .28]) + np.array([.092, .100, .086]) * (
        .9*chip + .4*hair + rib_area*(.57*ribs + .22*np.maximum(0, ribs)) )[:, None]
    return mix(colour, exposed, bare), bare, rib_area*ribs


def paint(pos, normal, base, role):
    colour = np.array(base, dtype='f4', copy=True)
    alpha = np.zeros(len(base), dtype='u1')
    fur = np.isin(role, ('coat', 'lid', 'eye_rim'))
    p = pos[fur]
    x, y, z = p.T
    coarse = noise(p, 16., 13.)
    medium = noise(p, 54., 37.)
    fine = noise(p, 171., 15.)
    hair = noise(p * [1.7, .75, 1.4], 244., 31.)
    chip = .45*medium + .28*coarse + .21*fine + .065*hair

    eye_distance = np.minimum.reduce([
        np.sum(((p-center)/[.032, .035, .023])**2, axis=1) for center in EYE_CENTRES])
    sockets = np.exp(-.9*eye_distance)
    flat = np.abs(normal[fur, 0])
    tuck = np.exp(-((y-.090)/.068)**2 - ((z-.383)/.058)**2) * flat
    throat = np.exp(-((y+.237)/.080)**2 - ((z-.328)/.063)**2)
    belly = (1-ramp(.25, .365, z)) * ramp(-.30, -.20, y) * (1-ramp(.11, .19, y))
    belly *= np.maximum(.12, -normal[fur, 2])
    pooled = np.clip(.88*sockets + .80*tuck + .63*belly + .38*throat, 0, 1)
    scale = .83 + .085*coarse + .039*medium - .32*pooled
    neutral = np.einsum('ij,j->i', base[fur], [.2126, .7152, .0722])
    old_coat = (.47*base[fur] + .53*neutral[:, None]) * scale[:, None]
    old_coat *= np.array([1.025, 1.015, .86])
    old_coat = mix(old_coat, old_coat*[1.1, .85, .98], .75*pooled)
    result, bare, ribs = hide(p, chip, hair, old_coat)
    result *= 1 + (.10*ribs*(1-bare))[:, None]
    colour[fur] = np.clip(result, 0, 1)

    # The hollowed coat shows first, followed by bare hide as the margins dry.
    timing = 108. + 139*coarse + 43*medium + 16*fine + 150*pooled
    timing = np.maximum(timing, 175*sockets + 35)
    bare_timing = 91 + 28*coarse + 23*medium + 48*ramp(.12, .265, y)
    timing += bare*(bare_timing-timing)
    alpha[fur] = np.uint8(np.rint(np.clip(timing, 29, 245)))

    eyes = (role == 'eye_l') | (role == 'eye_r')
    grey = np.einsum('ij,j->i', base[eyes], [.2126, .7152, .0722])[:, None]
    colour[eyes] = .25*base[eyes] + .36*grey + [.216, .235, .227]
    alpha[eyes] = 113
    return colour, alpha
