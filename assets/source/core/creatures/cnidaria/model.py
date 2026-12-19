"""Eight sliding ribs squeeze the bell above four frills and six pairs of threads."""
from math import cos, sin, tau
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reef_rig import make, ramp


# The two longest threads on each corner share a root under the rim.
RIBS = [(cos(i*tau/8), sin(i*tau/8)) for i in range(8)]
BONES = {'bell': (None, (0, .995, 0))}
for i, (dx, dz) in enumerate(RIBS):
    BONES[f'rib_{i}'] = ('bell', (.22*dx, .99, .18*dz))
TRAILS = {}
for sign, side in [(1, 'l'), (-1, 'r')]:
    for z, end in [(1, 'fore'), (-1, 'aft')]:
        key = end+'_'+side
        TRAILS[key] = [(.215*sign, .904, .15*z), (.186*sign, .68, .13*z), (.156*sign, .37, .117*z)]
    TRAILS['edge_'+side] = [(.272*sign, .903, 0), (.29*sign, .7, 0), (.316*sign, .49, 0)]
    TRAILS['outer_'+side] = [(.149*sign, .88, 0), (.164*sign, .745, 0)]
    TRAILS['inner_'+side] = [(.052*sign, .88, 0), (.07*sign, .694, 0)]
for key, path in TRAILS.items():
    parent = 'bell'
    for j, at in enumerate(path):
        name = f'{key}_{j}'
        BONES[name] = (parent, at)
        parent = name


def weights(p):
    x, y, z = p.T
    angle = np.arctan2(z/.30, x/.39)*8/tau
    skirt = ramp(1.18, .962, y)*ramp(.087, .274, np.hypot(x, z))
    hanging = ramp(.921, .831, y)
    w = {'bell': (1-skirt)*(1-hanging)}
    for i in range(8):
        arc = abs((angle-i+4) % 8-4)
        w[f'rib_{i}'] = np.maximum(0, 1-arc)*skirt*(1-hanging)
    threads = (y < .54) | (np.hypot(x, z) > .212) | (abs(z) > .13)
    edge = (abs(x) > .25) & threads
    outer = (abs(x) > .109) & ~threads
    for key, path in TRAILS.items():
        group, side = key.split('_')
        lane = {
            'fore': threads & ~edge & (z >= 0), 'aft': threads & ~edge & (z < 0),
            'edge': edge, 'outer': outer, 'inner': ~threads & ~outer,
        }[group]
        blend = hanging*lane*((x >= 0) == (side == 'l'))
        for j in range(len(path)):
            if j == len(path)-1:
                w[f'{key}_{j}'] = blend
            else:
                joint = path[j+1][1]
                lower = blend*ramp(joint+.12, joint-.12, y)
                w[f'{key}_{j}'] = blend-lower
                blend = lower
    return w


if __name__ == '__main__':
    make(__file__, BONES, weights, [2870, 1340])
