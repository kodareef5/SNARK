"""Place the hips over the origin in metres."""

import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return points * (8 / 1.16821492) + [0, 0, .62]
