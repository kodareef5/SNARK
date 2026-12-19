"""World metres from the sculpt, widening the trunk slightly under the saddle."""

import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    x, y, z = ((points - [0, .0239, .103])*16.7).T
    shoulder = ramp(2.48, .72, z) * ramp(-8., -2., z)
    return np.column_stack((x*(1+.39*shoulder), y*(1+.3*shoulder), z))
