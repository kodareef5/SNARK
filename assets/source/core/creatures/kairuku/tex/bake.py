"""Preserve the orange eyebrow and ivory bib. Keep eyes and tongue undyed."""
from pathlib import Path
import sys
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex')]
from frame import place
import bake
sys.path.insert(0, str(HERE.parents[1]))
from theropod_paint import feather

COLOURS = [[49, 54, 57], [36, 40, 42], [244, 206, 172], [218, 130, 43], [62, 68, 72], [64, 59, 55]]
GAIN = [1.29, 1.36, 1.09, 1.13, 1.29, 1.24]
WOUNDS = [(1, .37, .026, .084, 1), (-1, .26, -.052, .081, 2), (1, .5, -.021, .078, 3)]


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    labels[y > .757-.32*z+.012*np.cos(57*x)] = 1
    labels[(abs(x) > .165-.152*(y-.4)) & (y < .647-8*z*z)] = 4
    labels[(g > .427) & (r > .92*b)] = 2
    labels[(r > 1.27*g) & (g > 1.12*b) & (y > .86)] = 3
    labels[((y < .094) & (abs(x) < .14)) | ((z > .142) & (y > .78))] = 5
    eye = ((z-.113)/.021)**2+((y-.915)/.018)**2 < 1
    mouth = (z > .118) & (y > .77) & (r > 1.36*g) & (b > .77*g)
    labels[eye | mouth | (y < .008)] = 6
    return labels


if __name__ == '__main__':
    bake.SIZE = 1024
    bake.bake(HERE, place, region, COLOURS, GAIN, WOUNDS, feather)
