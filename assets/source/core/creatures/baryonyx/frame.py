"""Turn the sculpt towards +Z and place the hips over the origin in metres."""

import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return (points + [0.000116, 0, -0.1]) * [-1, 1, -1] * (8.6 / 1.17335045)
