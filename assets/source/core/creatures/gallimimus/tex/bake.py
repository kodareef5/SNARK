"""Keep the chevrons continuous across UV seams and the face markings intact."""
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex'), str(HERE.parents[1])]
from frame import place
from theropod_paint import feather
from bake import bake

COLOURS = [[206, 126, 67], [95, 56, 17], [240, 204, 168], [147, 79, 39], [157, 85, 58], [86, 65, 31]]
GAIN = [1.14, 1.28, 1.07, 1.26, 1.19, 1.21]
WOUNDS = [(1, 2.29, .34, .23, 1), (-1, 2.02, -.01, .17, 2), (1, 2.12, .84, .17, 3)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    arm = (abs(x) > .256) & (z > .945) & (y < 2.345)
    legs = (y < 1.55+.075*np.cos(12*z)) & (z < .6)
    labels[arm] = 4
    labels[(g < .368) & ~arm] = 1
    labels[(b > .46) & (g > .51)] = 2
    labels[(y > 3.04-.53*(1.74-z)) & (r > 1.4*g) & (z > 1.46) & (z < 2.158)] = 3
    labels[legs | (arm & (z > 1.61))] = 5
    mask = (y > 3.27) & ((z > 2.069) | (b > .82*r) | ((r > 1.46*g) & (b > .62*g)))
    labels[mask | ((legs | arm) & (r < .241))] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS, feather)
