"""Centre the low back between the four feet."""
import numpy as np


def ramp(a, b, t):
    x = np.clip((t-a)/(b-a), 0., 1.)
    return x*x*(3-2*x)


def place(points):
    return points*4.42 + [0, 0, .204]
