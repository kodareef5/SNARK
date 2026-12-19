"""Trace the plates, ivory spike tips and flecks between the dark bars."""
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex'), str(HERE.parents[1])]
from frame import place
from theropod_paint import feather
from bake import bake

COLOURS = [[64, 81, 60], [145, 65, 21], [190, 136, 72], [229, 160, 78], [38, 44, 41], [191, 146, 81]]
GAIN = [1.16, 1.26, 1.17, 1.14, 1.17, 1.1]
WOUNDS = [(1, 1.14, -.48, .17, 1), (-1, .99, .02, .195, 2), (1, .832, .32, .161, 3)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    labels[g < .234] = 4
    labels[(r > 1.19*g) & (r > .475)] = 5
    labels[(r > 1.28*g) & (r > .617) & (y > .9)] = 3
    plates = (r > 1.67*g) & (r > .36) & (y > 1.228) & (z > -.238) & (abs(x) < .264)
    labels[plates] = 1
    spike = (r > g*1.17) & (r > .341) & ((z < -.41) | ((y > 1.017) & (abs(x) > .43)))
    labels[spike] = 2
    eye = ((z-1.56)/.051)**2+((y-1.192)/.046)**2 < 1
    labels[eye | (z > 1.70) | ((y < .145) & (r < .4))] = 6
    return labels


if __name__ == '__main__':
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS, feather)
