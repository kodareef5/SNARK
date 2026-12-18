"""The Argentavis's joints and flight feathers in metres, measured on the placed sculpt (var/argentavis/grid-*.png).

Blender frame: +x is the bird's left, -y forward, +z up, the feet's centre at the origin. Left-side values only; the
right side mirrors x. Every flight feather is its own card on its own bone, so a folding wing stacks its feathers.
"""

import numpy as np

# name, parent, head, tail. The left wing and leg are written once and mirrored by `bones()`.
BODY = [
    ('pelvis', None, (0, .10, .95), (0, .50, 1.02)),
    ('tail', 'pelvis', (0, .50, 1.02), (0, .82, 1.05)),
    ('spine', 'pelvis', (0, .10, .95), (0, -.30, 1.00)),
    ('chest', 'spine', (0, -.30, 1.00), (0, -.62, 1.05)),
    ('neck_1', 'chest', (0, -.62, 1.05), (0, -.80, 1.13)),
    ('neck_2', 'neck_1', (0, -.80, 1.13), (0, -.95, 1.21)),
    ('neck_3', 'neck_2', (0, -.95, 1.21), (0, -1.07, 1.27)),
    ('head', 'neck_3', (0, -1.07, 1.27), (0, -1.45, 1.30)),
    ('jaw', 'head', (0, -1.18, 1.28), (0, -1.63, 1.16)),
]
SIDE = [
    ('thigh', 'pelvis', (.22, .06, .80), (.27, -.12, .62)),
    ('shin', 'thigh', (.27, -.12, .62), (.30, .27, .46)),
    ('tarsus', 'shin', (.30, .27, .46), (.31, .08, .19)),
    ('toes', 'tarsus', (.31, .08, .19), (.31, -.22, .05)),
    ('hallux', 'tarsus', (.31, .08, .19), (.31, .40, .10)),
    ('humerus', 'chest', (.42, -.50, 1.13), (1.20, -.55, 1.15)),
    ('forearm', 'humerus', (1.20, -.55, 1.15), (2.15, -.60, 1.15)),
    ('hand', 'forearm', (2.15, -.60, 1.15), (2.80, -.58, 1.13)),
]

# Flight feathers. Secondaries are evenly spaced along the arm, rooted under the greater coverts, tips on the trailing
# edge. Primaries fan from the hand at the angles of the sculpt's separate fingers (0 is straight out, 90 straight
# back), found by scanning arcs about (2.55, -.45). The tail fans about its root.
SECONDARIES = 12
SECONDARY_X = (.62, 2.50)
SECONDARY_ROOT_Y = -.22
SECONDARY_WIDTH = .25
PRIMARY_ANGLES = (114, 100.7, 78.6, 59.2, 40.4, 20.6, 5.4, -10.4, -30.4, -44)
PRIMARY_ROOTS = ((2.22, -.40), (2.84, -.50))
PRIMARY_PIVOT = (2.55, -.45)
PRIMARY_WIDTH = .2
TAIL = 10
TAIL_ROOT = (0, .76)
TAIL_SPREAD = 27.
TAIL_WIDTH = .17

# Card build: mid-surface between the sculpt's top and bottom, lens thickness at the shaft, shingle bank in degrees.
CARD_THICKNESS = (.008, .022)
CARD_BANK = 5.


def mirror(point):
    return (-point[0], point[1], point[2])


def bones():
    """Every bone but the feathers: (name, parent, head, tail)."""
    out = list(BODY)
    for side, flip in (('l', False), ('r', True)):
        for name, parent, head, tail in SIDE:
            p = parent if parent in ('pelvis', 'chest') else f'{parent}_{side}'
            out.append((f'{name}_{side}', p, mirror(head) if flip else head, mirror(tail) if flip else tail))
    return out


def along(name, t):
    """A point t of the way along a left-side bone."""
    for n, _, head, tail in SIDE:
        if n == name:
            return np.asarray(head) + t * (np.subtract(tail, head))
    raise KeyError(name)


def feather_plan():
    """Left-side feathers: (name, parent bone, root xy, direction xy, width), inner to outer, then the tail."""
    plan = []
    elbow_x = SIDE[5][3][0]
    for i, x in enumerate(np.linspace(*SECONDARY_X, SECONDARIES)):
        lean = .04 + .06 * i / (SECONDARIES - 1)
        parent = 'humerus' if x < elbow_x else 'forearm'
        plan.append((f'sec_{i + 1:02d}', parent, (x, SECONDARY_ROOT_Y), (lean, 1.), SECONDARY_WIDTH))
    for i, angle in enumerate(PRIMARY_ANGLES):
        t = i / (len(PRIMARY_ANGLES) - 1)
        root = np.add(PRIMARY_ROOTS[0], t * np.subtract(PRIMARY_ROOTS[1], PRIMARY_ROOTS[0]))
        a = np.radians(angle)
        plan.append((f'pri_{i + 1:02d}', 'hand', tuple(root), (np.cos(a), np.sin(a)), PRIMARY_WIDTH))
    return plan


def tail_plan():
    """Tail feathers left to right: (name, root xy, direction xy, width)."""
    plan = []
    for i, a in enumerate(np.linspace(TAIL_SPREAD, -TAIL_SPREAD, TAIL)):
        r = np.radians(a)
        root = (TAIL_ROOT[0] + .045 * np.sin(r) / np.sin(np.radians(TAIL_SPREAD)), TAIL_ROOT[1])
        plan.append((f'tail_{i + 1:02d}', root, (np.sin(r), np.cos(r)), TAIL_WIDTH))
    return plan
