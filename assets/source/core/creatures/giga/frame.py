"""Place the hip joint over the origin."""
import numpy as np


def ramp(a, b, t):
    x = np.clip((t-a)/(b-a), 0., 1.)
    return x*x*(3-2*x)


def place(points):
    return points*21 + [0, 0, 1.58]
