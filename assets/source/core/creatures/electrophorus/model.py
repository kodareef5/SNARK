"""A stiff braincase leads a long flexible spine, with gill covers behind the jaw."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reef_rig import make, ramp

BONES = {
    'trunk': (None, (0, .217, 1.14)),
    'head': ('trunk', (0, .217, 1.24)),
    'jaw': ('head', (0, .182, 1.36)),
}
for s, side in [(1, 'l'), (-1, 'r')]:
    BONES['pectoral_'+side] = ('trunk', (.09*s, .184, 1.207))
    BONES['gill_'+side] = ('head', (.079*s, .21, 1.34))

START, STEP, LAST = 1.064, .16, 16
for i in range(LAST+1):
    parent = 'trunk' if i == 0 else f'spine_{i-1}'
    BONES[f'spine_{i}'] = (parent, (0, .217, START-i*STEP))


def weights(p):
    x, y, z = p.T
    head = ramp(1.173, 1.305, z)
    jaw = ramp(1.318, 1.424, z)*ramp(.21, .183, y)
    w = {'head': head-jaw, 'jaw': jaw}
    # Blend around the pivot of each pair of successive vertebrae.
    along = (START-z)/STEP
    previous = ramp(-.65, .65, along)
    w['trunk'] = 1-head-previous
    for i in range(LAST+1):
        after = ramp(i+.35, i+1.65, along) if i < LAST else 0
        w[f'spine_{i}'] = previous-after
        previous = after
    sides = {}
    for s, side in [(1, 'l'), (-1, 'r')]:
        sides['pectoral_'+side] = ramp(.09, .113, s*x)*ramp(.23, .16, y)*ramp(1.07, 1.115, z)*ramp(1.24, 1.18, z)
        sides['gill_'+side] = ramp(.054, .083, s*x)*ramp(1.205, 1.269, z)*ramp(1.356, 1.304, z)
    rest = 1-sum(sides.values())
    return {**{key: value*rest for key, value in w.items()}, **sides}


if __name__ == '__main__':
    make(__file__, BONES, weights)
