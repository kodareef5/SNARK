"""Where the scanned greatsword lies in the game.

Scan units: x runs from the pommel to the tip, y from the cutting edge up to the notched spine, z through the flats.
The grip is turned onto the blade's axis and lengthened by whole diamonds of its leather wrap. Then the grip's centre
is put at the origin, and the sword is scaled to metres: game = SCALE * (-z, y, x).
"""
import numpy as np

SCALE = 6.74
# The grip's axis in the scan, fitted to the middles of the leather's cross-sections: y = AXIS[0] + AXIS[1] * x.
AXIS = (0.13317, -0.09026)
# The plane the two flats mirror across.
MIRROR_Z = -0.0001
# The ferrule faces at either end of the leather wrap.
LEATHER = (-0.4532, -0.3292)
# Where the guard-side ferrule meets the crossguard. The ferrule takes the bend that lines the grip up with the blade.
PIVOT_X = -0.3135
# One whole diamond of the wrap. It follows on from itself without a seam, and COPIES more of it are added.
SLAB = (-0.3922, -0.3754)
COPIES = 6

TILT = np.arctan(-AXIS[1])
PIVOT = np.array([PIVOT_X, AXIS[0] + AXIS[1] * PIVOT_X])
RAMP = PIVOT_X - LEATHER[1]


def turn(points, normals=None):
    """The grip, ferrules and pommel turned about PIVOT so the grip's axis runs along x. Returns new arrays."""
    p = np.array(points, dtype='f8')
    angle = TILT * np.clip((PIVOT_X - p[:, 0]) / RAMP, 0, 1)
    c, s = np.cos(angle), np.sin(angle)
    dx, dy = p[:, 0] - PIVOT[0], p[:, 1] - PIVOT[1]
    p[:, 0], p[:, 1] = PIVOT[0] + dx * c - dy * s, PIVOT[1] + dx * s + dy * c
    if normals is None:
        return p
    n = np.array(normals, dtype='f8')
    n[:, 0], n[:, 1] = n[:, 0] * c - n[:, 1] * s, n[:, 0] * s + n[:, 1] * c
    return p, n


def along(x):
    """Where a point of the grip's axis at scan x lies along x once turned."""
    return float(turn(np.array([[x, AXIS[0] + AXIS[1] * x, 0.]]))[0, 0])


CUT = along(SLAB[0])
PERIOD = along(SLAB[1]) - CUT
SHIFT = COPIES * PERIOD
GRIP = (along(LEATHER[0]) - SHIFT, along(LEATHER[1]))
CENTRE = np.array([(GRIP[0] + GRIP[1]) / 2, PIVOT[1], MIRROR_Z])


def game(points):
    """Turned and lengthened scan points in the game's frame, metres."""
    q = np.asarray(points, dtype='f8') - CENTRE
    return SCALE * np.column_stack([-q[:, 2], q[:, 1], q[:, 0]])


def game_vectors(vectors):
    v = np.asarray(vectors, dtype='f8')
    return np.column_stack([-v[:, 2], v[:, 1], v[:, 0]])


def grip_metres():
    return SCALE * (GRIP[1] - GRIP[0])
