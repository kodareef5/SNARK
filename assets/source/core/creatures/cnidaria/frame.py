"""Place the dome over the trailing tendrils."""
import numpy as np


def place(p):
    return p+[0, 0, .0105]


def chart(p, n):
    x, y, z = p
    if y > .89:
        return 'dome' if n.z > -.24 else 'lining'
    return 'front' if n.y < 0 else 'rear'


def regions(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    dome = y > .9
    labels[dome & (y < .96)] = 1
    labels[dome & (r > g*.86)] = 2
    labels[~dome] = 3
    labels[~dome & ((abs(x) > .203) | (y < .54) | (abs(z) > .135))] = 4
    labels[(g > .59) & (g > 1.16*r)] = 5
    return labels
