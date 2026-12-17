"""Place the generated fish in its swimming rest frame."""

import numpy as np

# The longest lower lip point lies below raw y=.17 and ahead of z=.24.
JAW = .37672070
# The middle ray of the caudal fan reaches this raw z.
TAIL = -.68879098
# The ventral chin reaches this raw y, below the rib cage and above the pelvic fins.
FLOOR = .01384069
# The midpoint between the outer pectoral tips agrees with the jaw and tail centres.
MID_X = -.00045
# Jaw and tail tip stations span three metres along the swimming axis.
SCALE = 3 / (JAW - TAIL)
# The midpoint of the two tip stations sets the fore-aft origin.
ORIGIN = np.array([MID_X, FLOOR, (JAW + TAIL) / 2])


def place_normals(normals):
    x, y, z = np.moveaxis(np.asarray(normals), -1, 0)
    return np.stack((x, -z, y), axis=-1)


def place(points):
    return place_normals(np.asarray(points) - ORIGIN) * SCALE
