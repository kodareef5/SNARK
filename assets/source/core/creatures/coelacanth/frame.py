"""The trunk sits on the origin and the nose points along positive Z."""
import numpy as np


def place(p):
    return .7*(p+[0, 0, .113])


def chart(p, n):
    x, y, z = p
    if abs(x) > .082 and z > 0 and y < .17:
        return ('left' if x > 0 else 'right')+('in' if x*n.x < 0 else 'out')
    if abs(x) > .055 and z < 0 and y < .09:
        return ('pelvic_l' if x > 0 else 'pelvic_r')+('in' if x*n.x < 0 else 'out')
    if z > .28 and abs(n.z) > .6:
        return 'lips'
    return 'flank' if x > 0 else 'far'


def regions(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    fins = (abs(x) > .091) | (y > .25) | (y < .068)
    fins |= (abs(x) > .053) & (y < .109) & (z < .04)
    labels[(y < .145) & (r > .28)] = 1
    labels[fins] = 2
    labels[z < -.205] = 3
    labels[(fins | (z < -.205)) & (r > .45)] = 4
    labels[(z < -.34) & (r > .38)] = 5
    labels[(r > .44) & (b-r < .13) & (z > -.203) & (y > .11) & ~fins] = 5
    eye = (z-.351)**2+(y-.196)**2 < .014**2
    labels[eye | ((z > .28) & (r > .9*b))] = 6
    return labels
