"""Burnish the eye guards, oil the leather and dye the saddlecloth deep turquoise."""

from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from castoroides.tex import tack_maps as leather

leather.COLORS.update({
    'quilt': (24, 86, 76), 'pocket': (31, 172, 139), 'flap': (30, 85, 81), 'skirt': (106, 50, 32),
    'seat': (109, 51, 30), 'fender': (108, 56, 32), 'tree': (53, 26, 18),
    'bronze': (222, 166, 79), 'iron': (37, 42, 46),
})

cut = leather.pattern


def scales(name, w, h, rng):
    base, normal, packed = cut(name, w, h, rng)
    if name not in ('flap', 'tree'):
        return base, normal, packed
    y, x = np.mgrid[:h, :w]
    border = np.minimum(np.minimum(x, w-x), np.minimum(y, h-y))
    inside = np.clip((border-leather.BORDER-16)/8, 0, 1)
    u = abs((x-w*.5+18) % 36-18)/18
    lozenge = abs((y+14) % 28-14)/14+u
    line = inside*np.exp(-((lozenge-1)/.12)**2)
    gold = .65*inside*np.exp(-((lozenge-.78)/.076)**2)
    base *= (1-.33*line)[..., None]
    base += ([211, 157, 76]-base)*gold[..., None]
    packed[..., 1] += 21*line-45*gold
    packed[..., 2] += 190*gold
    gy, gx = np.gradient(.66*gold-.91*line)
    n = normal/127.5-1
    n[..., 0] -= gx
    n[..., 1] += gy
    return base, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), packed


if __name__ == '__main__':
    leather.pattern = scales
    leather.HERE = HERE
    leather.make(fitted=True, trim=('flap', 'pocket'))
