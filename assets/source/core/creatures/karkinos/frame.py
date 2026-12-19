"""Centre the carapace and bring all eight feet to the same ground."""
import numpy as np


def ramp(a, b, t):
    x = np.clip((t-a)/(b-a), 0., 1.)
    return x*x*(3-2*x)


def place(points):
    p = points*10.5+[0, 0, 1.61]
    x, y, z = p.T
    drop = np.select([z < -.84, z < .73, z < 3.21], [.068, .271, .176])
    y -= drop*ramp(1.96, .32, y)*ramp(2.64, 3.24, abs(x))
    return p
