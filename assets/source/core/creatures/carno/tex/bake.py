from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex'), str(HERE.parents[1])]
from frame import place
from bake import bake
from theropod_paint import feather

COLOURS = [[144, 71, 29], [77, 46, 21], [198, 145, 90], [118, 51, 26], [136, 75, 29], [146, 110, 70]]
GAIN = [1.22, 1.28, 1.12, 1.24, 1.23, 1.17]
WOUNDS = [(1, 1.61, .81, .36, 1), (-1, 1.52, .05, .32, 2),
          (1, 1.71, -.27, .3, 3), (-1, 2, 1.92, .26, 1)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    labels[r < .41] = 1
    labels[(g > .39) & (y < 1.8 + .15*z)] = 2
    ridge = np.interp(z, [-4.9, -3, -1.5, -.42, .6, 1.42, 2.18],
                       [1.48, 1.78, 1.94, 2.15, 2.19, 2.07, 2.43])
    labels[(abs(x) < .135) & (y > ridge) & (z < 2.16)] = 3
    hand = (z > 1.28) & (y < 1.36) & (abs(x) > .29)
    labels[hand | (y < .76+.051*np.sin(23*z+13*x)+.076*np.sin(8*z))] = 4
    horn = (z > 2.46) & (z < 2.77) & (y > 2.43) & (abs(x) > .146)
    labels[horn] = 5
    eye = ((z-2.67)/.095)**2+((y-2.36)/.065)**2 < 1
    mouth = (z > 2.4) & (y < 2.22) & ((b > .72*g) | (r > 2.24*g) | (g > .61))
    claw = (hand | (y < .16)) & (r < .34)
    labels[eye | mouth | claw] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS, feather)
