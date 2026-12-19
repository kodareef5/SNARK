"""Bake the feathered coat, with separate stripe, mantle and crest colours."""

from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex')]
from frame import place
from bake import bake

COLOURS = [[156, 165, 174], [62, 68, 72], [212, 207, 196], [91, 99, 105], [92, 98, 110], [170, 40, 44]]
GAIN = [1.12, 1.16, 1.06, 1.21, 1.12, 1.19]
WOUNDS = [(1, 2.20, 1.12, .47, 1), (-1, 2.35, .21, .44, 2),
          (1, 1.78, -.05, .39, 3), (-1, 2.55, 2.23, .36, 1)]


def region(p, colour):
    x, y, z = p.T
    x = abs(x)
    r, g, b = colour.T
    light = .3*r + .59*g + .11*b
    labels = np.zeros(len(p), 'u1')
    labels[(y < 1.96+.14*np.sin(2*z)) & (light > .55)] = 2
    labels[(z > 1.28) & (z < 3.49) & (light > .65)] = 2
    labels[(y > 2.85) & (z > -.42) & (z < 3.51)] = 3
    labels[(light < .46) & (b > r)] = 1
    labels[(z > 3.53) | (y < 1.06) | ((z > 2.0) & (x > .6) & (y < 2.25))] = 4
    labels[(r > 1.62*g) & (z > 3.23)] = 5
    eye = ((z-3.75)/.12)**2+((y-3.56)/.097)**2 < 1
    mouth = (z > 3.46) & (y < 3.42) & ((g > .57) | (r > 1.12*g))
    claw = ((y < .19) | ((z > 2.4) & (y < 1.91))) & (light < .25)
    labels[eye | mouth | claw] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS)
