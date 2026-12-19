"""Place the standing feet on either side of the origin."""
import numpy as np


def ramp(a, b, t):
    x = np.clip((t-a)/(b-a), 0., 1.)
    return x*x*(3-2*x)


def place(points):
    return points*6.25 + [0, 0, .35]
