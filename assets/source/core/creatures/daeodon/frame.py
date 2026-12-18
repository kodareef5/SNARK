"""Place the ground under the hooves and centre the stride on the origin in metres."""

import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return (points + [.00014, 0, .20]) * (4.1 / 1.17407)
