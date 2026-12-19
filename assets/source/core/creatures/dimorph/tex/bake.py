"""Keep the pale bar and dark trailing fringe distinct from the membrane."""
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex')]
from frame import place
from bake import bake

COLOURS = [[127, 53, 15], [81, 43, 25], [166, 93, 53], [200, 157, 110], [65, 36, 21], [91, 47, 26]]
GAIN = [1.4, 1.4, 1.19, 1.17, 1.44, 1.19]
WOUNDS = [(1, .18, .135, .069, 1), (-1, .158, .03, .06, 2), (1, .173, .04, .074, 3)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    wing = (abs(x) > .084) & (y > .139)
    labels = np.zeros(len(p), 'u1')
    labels[z > .36] = 1
    labels[wing] = 2
    labels[wing & (g > .496)] = 3
    labels[wing & (r < .378)] = 4
    labels[(z < -.092) | (y < .12)] = 5
    eye = ((z-.428)/.021)**2+((y-.282)/.019)**2 < 1
    mouth = (z > .399) & (y < .245) & ((b > .68*g) | (g > .58))
    labels[eye | mouth | (y < .055) | (wing & (y > .229))] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS)
