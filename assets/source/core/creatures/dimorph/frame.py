"""Place the open wings in metres with the hips over the origin."""
import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return points*1.4 + [0., 0., .125]
