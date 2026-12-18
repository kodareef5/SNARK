"""Centre the posed sculpt for a forward stride in metres, with the paddle trailing the hips."""

import numpy as np


def ramp(a, b, t):
    w = np.clip((t-a)/(b-a), 0., 1.)
    return w*w*(3-2*w)


def place(points):
    a, y, b = points.T*3
    x = .8660254*a + .5*b + .12
    z = -.5*a + .8660254*b
    # The sculpt looks to its left and rests its paddle beside the raised hind foot.
    x -= .34*np.maximum(z-1.02, 0)
    z += .33*ramp(.67, 1.43, z)*x
    # Move the left web back to its stance, then use that hind leg on both sides.
    w = ramp(.36, .5, x)*ramp(.59, .44, z)*ramp(.45, .10, y)
    z -= .33*w
    x -= .048*w
    y -= .04*ramp(.48, .92, z)*ramp(.4, .1, y)
    # Unroll the tail around the inside corner and keep the paddle itself flat.
    s = np.arctan2(-z-.89, .64-x)
    centre = np.hypot(z+.89, .64-x)
    w = ramp(.76, .41, y) * ramp(0., .53, s)
    u = .59 - centre
    v = -.89-.62*s
    side = x + w*(u-x)
    back = z + w*(v-z)
    side -= .09*ramp(.95, 1.25, -back)*ramp(1.7, 1.37, -back)
    side += .095*ramp(1.22, 1.71, -back)*ramp(2.26, 2., -back)
    return 1.045*np.stack([side, y, back], 1)
