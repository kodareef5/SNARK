"""Place the ground under the feet and centre the stride on the origin in metres."""

import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return (points + [.0024, 0, 0]) * 9.3 - [0, 0, .44]
