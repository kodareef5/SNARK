"""Follow the orange armour and faded gold bands along the flanks."""
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex'), str(HERE.parents[1])]
from frame import place
from theropod_paint import feather
from bake import bake

COLOURS = [[89, 82, 55], [164, 108, 51], [205, 172, 118], [175, 84, 32], [91, 73, 48], [103, 75, 55]]
GAIN = [1.21, 1.18, 1.06, 1.19, 1.18, 1.16]
WOUNDS = [(1, .824, -.02, .18, 1), (-1, .82, -.32, .25, 2), (1, .718, .623, .18, 3)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    labels[(r > 1.33*g) & (r > .46)] = 1
    labels[(b > .23) & (g > .427) & (y < .83)] = 2
    labels[(r > 1.74*g) & (r > .43)] = 3
    labels[y < .275+.033*np.sin(21*z)] = 4
    labels[(z > 1.169) & (y > .82) & (r < .53)] = 5
    eye = ((z-1.514)/.064)**2+((y-1.076)/.053)**2 < 1
    mouth = (z > 1.33) & (y < 1.01) & ((r > 1.52*g) | (b > .41))
    labels[eye | mouth | ((y < .13) & (r < .275))] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS, feather)
