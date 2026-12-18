"""Place the generated Argentavis in metres: Blender forward is -Y, up is +Z, the feet's centre at the origin."""

import numpy as np

# The two wing tips, at raw x, set the 7.5 m span.
TIP_L, TIP_R = .59765512, -.59600943
SPAN = 7.5
SCALE = SPAN / (TIP_L - TIP_R)
# The talons' lowest points stand on raw y=0. The two feet's centres agree on x and z.
ORIGIN = np.array([.00082, 0., -.03555])


def place_normals(normals):
    x, y, z = np.moveaxis(np.asarray(normals), -1, 0)
    return np.stack((x, -z, y), axis=-1)


def place(points):
    return place_normals(np.asarray(points) - ORIGIN) * SCALE
