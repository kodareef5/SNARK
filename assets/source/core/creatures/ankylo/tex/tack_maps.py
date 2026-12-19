"""Dye the quilt indigo and work a brass lozenge into each flap."""
from pathlib import Path
import sys

import numpy as np
from scipy.ndimage import gaussian_filter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from castoroides.tex import tack_maps as leather

leather.COLORS.update({
    'quilt': (43, 63, 88), 'pocket': (85, 44, 24), 'flap': (132, 63, 32),
    'seat': (113, 50, 25), 'tongue': (68, 37, 24), 'fender': (103, 48, 23),
    'bronze': (213, 153, 76), 'iron': (64, 68, 72),
})
cut = leather.pattern


def lozenge(name, w, h, rng):
    base, normal, packed = cut(name, w, h, rng)
    if name != 'flap':
        return base, normal, packed
    y, x = np.mgrid[:h, :w]
    d = abs(x-w*.5)+abs(y-h*.428)
    edge = np.exp(-((d-52)/2.1)**2)+np.exp(-((d-44)/1.3)**2)
    face = np.clip((35-d)/2, 0, 1)
    ridge = face*np.sign(x-w*.5)*np.sign(y-h*.428)
    inlay = edge+face
    gold = (1+.066*ridge+.065*np.sin(.7*x+.1*y))[..., None]*[215,156,79]
    base = base*(1-inlay[..., None])+gold*inlay[..., None]
    relief = edge+1.4*face+.087*ridge
    gy, gx = np.gradient(gaussian_filter(relief, .75))
    n = normal/127.5-1
    n[..., 0] -= gx
    n[..., 1] += gy
    packed[..., 1] -= 31*inlay
    packed[..., 2] += 188*inlay
    return base, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), packed


if __name__ == '__main__':
    leather.HERE = HERE
    leather.pattern = lozenge
    leather.make(fitted=True, trim=('flap',))
