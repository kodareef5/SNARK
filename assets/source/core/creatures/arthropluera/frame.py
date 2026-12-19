"""Metrics for the upright head, arched back and wider stance."""
import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    return points * [6., 8.2, 5.15]
