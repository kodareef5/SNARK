from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex'), str(HERE.parents[1])]
from frame import place
from bake import bake
from theropod_paint import feather

COLOURS = [[52, 48, 51], [151, 83, 52], [195, 169, 147], [58, 53, 57], [142, 79, 51], [44, 41, 47]]
GAIN = [1.62, 1.32, 1.16, 1.53, 1.31, 1.51]
WOUNDS = [(1, .81, .195, .17, 1), (-1, .72, -.05, .155, 2),
          (1, .78, -.28, .18, 3), (-1, .97, .64, .15, 1)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    labels[z < -.45+.07*np.sin(41*y+21*x)-.21*abs(x)] = 5
    wing = (z > .26) & (abs(x) > .205)
    labels[wing] = 3
    markings = (r > 1.36*g) & (r > .26)
    labels[markings] = 4
    labels[markings & (z > .49) & ~wing] = 1
    labels[(g > .39) & (r < 1.4*g)] = 2
    eye = ((z-1.125)/.039)**2+((y-1.227)/.034)**2 < 1
    mouth = (z > 1.05) & (y < 1.16) & ((b > .84*g) | (r > 1.46*g))
    claw = (y < .25) | (wing & (z > .905))
    labels[eye | mouth | claw] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS, feather)
