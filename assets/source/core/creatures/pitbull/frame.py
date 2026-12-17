"""Place generator glTF coordinates in the dog's Blender rest frame."""

import numpy as np

# The sole centroids at y=.015 give -53.5 degrees, parallel to the hip-to-chest chord.
YAW = np.deg2rad(-53.5)
# Midway between the axles, centred laterally between the rib walls at y=.38 to .53.
ORIGIN = np.array([.0392, 0., -.1101])
# The dorsal ridge over the shoulder blades peaks at .589 before the neck rises.
SCALE = .50 / .589
# The lowest point shared by the standing soles is y=0.
FLOOR = 0.


def place_normals(normals):
    x, y, z = np.asarray(normals).T
    s, c = np.sin(YAW), np.cos(YAW)
    return np.column_stack((c*x - s*z, -s*x - c*z, y))


def place(points):
    return place_normals(np.asarray(points) - ORIGIN - [0, FLOOR, 0]) * SCALE
