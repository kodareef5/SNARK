"""A twenty-four metre sauropod stands with its soles on the ground."""
import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0, 1)
    return w*w*(3-2*w)


def place(points):
    return points*20.5
