"""Oil the leather and set a compass rose into the deck fittings."""
from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from castoroides.tex import tack_maps as leather

leather.COLORS.update({
    'quilt': (121, 45, 29), 'pocket': (23, 56, 70), 'flap': (42, 84, 94), 'skirt': (43, 62, 75),
    'seat': (133, 62, 34), 'fender': (123, 52, 28), 'tree': (49, 43, 38),
    'bronze': (217, 157, 83), 'iron': (32, 47, 58), 'girth': (114, 59, 35),
})
cut = leather.pattern


def maritime(name, w, h, rng):
    base, normal, packed = cut(name, w, h, rng)
    if name not in ('pocket', 'skirt', 'flap'):
        return base, normal, packed
    y, x = np.mgrid[:h, :w]
    u, v = (x-w/2)/(w-2*leather.BORDER), (y-h/2)/(h-2*leather.BORDER)
    if name == 'pocket':
        r = np.hypot(u, v)
        angle = np.arctan2(u, v)
        star = np.maximum(.274-2.44*np.minimum(abs(u), abs(v)), .19-1.92*abs(abs(u)-abs(v)))
        rose = np.clip((star-r)*150, 0, 1)
        ticks = (r > .242)*(r < .295)*np.clip((np.cos(32*angle)-.68)*3.6, 0, 1)
        edge = np.exp(-((r-.221)/.007)**2)
        gold = np.maximum.reduce([rose, ticks, edge])
        base[:] = [19, 57, 71]
        packed[..., 1] = 64
    else:
        border = .5-np.maximum(abs(u), abs(v))
        wave = .081+.013*np.sin(u*58)*np.cos(v*58)
        gold = .84*np.exp(-((border-wave)/.0042)**2)+.67*np.exp(-((border-.112)/.003)**2)
    base += ([225, 172, 94]-base)*gold[..., None]
    packed[..., 2] += 171*gold
    gy, gx = np.gradient(gold*.85)
    n = normal/127.5-1
    n[..., 0] -= gx
    n[..., 1] += gy
    return base, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), packed


if __name__ == '__main__':
    leather.pattern = maritime
    leather.HERE = HERE
    leather.make(fitted=True, trim=('pocket',))
