"""Project the ochre hide, rust crests and darker bars onto the game mesh."""

from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex')]
from frame import place
from bake import bake

COLOURS = [[119, 82, 55], [71, 50, 37], [173, 140, 100], [100, 67, 39], [116, 88, 60], [134, 59, 36]]
GAIN = [1.36, 1.29, 1.18, 1.24, 1.24, 1.46]
WOUNDS = [(1, 1.91, .85, .37, 1), (-1, 1.72, .18, .34, 2),
          (1, 2.08, -.33, .39, 3), (-1, 2.34, 1.86, .35, 1)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    light = .3*r + .59*g + .11*b
    labels = np.zeros(len(p), 'u1')
    labels[light < .245] = 1
    labels[(light > .41) & (y < 2.05 + .17*z)] = 2
    ridge = np.interp(z, [-5, -3, -1.5, -.3, .8, 1.5, 2.35],
                       [1.75, 2.16, 2.29, 2.51, 2.58, 2.47, 2.81])
    labels[(abs(x) < .14) & (y > ridge) & (z < 2.45)] = 3
    hand = (z > 1.15) & (y < 1.43) & (abs(x) > .48)
    labels[hand | (y < .78)] = 4
    labels[(r > 1.57*g) & (z > 2.66) & (y > 2.78)] = 5
    claw = (hand | (y < .19)) & (light < .245)
    eye = ((z-2.886)/.112)**2+((y-2.784)/.087)**2 < 1
    mouth = (z > 2.45) & (y < 2.58) & ((b > .82*g) | (r > 1.57*g) | (g > .61))
    labels[eye | mouth | claw] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS)
