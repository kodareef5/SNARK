"""Trace the dorsal bars and orange cheek patches on the supplied sculpt."""
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex'), str(HERE.parents[1])]
from frame import place
from theropod_paint import feather
from bake import bake
from iris import paint

COLOURS = [[124, 132, 53], [65, 78, 31], [221, 198, 156], [205, 126, 44], [114, 101, 54], [131, 90, 54]]
GAIN = [1.1, 1.18, 1.06, 1.14, 1.17, 1.11]
WOUNDS = [(1, 1.74, -.39, .22, 1), (-1, 1.63, -.22, .21, 2), (1, 2.02, .2, .14, 3)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    labels[g < .393] = 1
    labels[(b > .36) & (g > .55)] = 2
    labels[(z > .54) & (y > 1.74) & (r > g*1.15) & (b < .41)] = 3
    hand = (z > .8) & (y < 1.19)
    labels[(y < .77+.062*np.sin(11*z)) | hand] = 4
    lip = (z > 2.17) & (r > g*1.24) & (g < .47)
    labels[lip | (((y < .19) | hand) & ((r > 1.2*g) | (b > .38)))] = 5
    eye = ((z-1.92)/.068)**2+((y-2.37)/.075)**2 < 1
    mouth = (z > 1.83) & (r > 1.56*g) & (y < 2.26)
    labels[eye | mouth] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS, feather)
    paint(HERE)
