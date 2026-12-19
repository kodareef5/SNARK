"""Give the lobed fins independent wrists and a flexible tail fan."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from reef_rig import make, ramp

BONES = {
    'trunk': (None, (0, .163, .062)),
    'head': ('trunk', (0, .163, .208)),
    'jaw': ('head', (0, .157, .298)),
    'spine': ('trunk', (0, .16, .035)),
    'tail': ('spine', (0, .157, -.09)),
    'fan': ('tail', (0, .156, -.201)),
    'tip': ('fan', (0, .155, -.314)),
    'dorsal': ('trunk', (0, .236, .125)),
    'dorsal_rear': ('tail', (0, .211, -.084)),
    'anal': ('tail', (0, .086, -.083)),
}
for s, side in [(1, 'l'), (-1, 'r')]:
    BONES['pectoral_'+side] = ('trunk', (.074*s, .121, .224))
    BONES['wrist_'+side] = ('pectoral_'+side, (.119*s, .092, .188))
    BONES['pelvic_'+side] = ('spine', (.047*s, .081, .045))
    BONES['gill_'+side] = ('head', (.064*s, .16, .283))


def weights(p):
    x, y, z = p.T
    a = abs(x)
    chest = ramp(-.06, .124, z)
    head = ramp(.145, .245, z)
    spine = ramp(-.17, -.013, z)
    tail = ramp(-.28, -.125, z)
    fan = ramp(-.37, -.255, z)
    w = {'trunk': chest-head, 'head': head, 'spine': spine-chest,
         'tail': tail-spine, 'fan': fan-tail, 'tip': 1-fan}
    fins = {
        'dorsal': ramp(.24, .264, y)*ramp(.03, .06, z),
        'dorsal_rear': ramp(.213, .237, y)*ramp(.016, -.04, z)*ramp(-.223, -.163, z),
        'anal': ramp(.09, .06, y)*ramp(-.038, -.065, z)*ramp(-.193, -.166, z),
        'jaw': ramp(.171, .147, y)*ramp(.292, .366, z),
    }
    for s, side in [(1, 'l'), (-1, 'r')]:
        fin = ramp(.072, .099, x*s)*ramp(.164, .122, y)*ramp(.075, .118, z)
        wrist = ramp(.105, .15, a)
        fins['pectoral_'+side] = fin*(1-wrist)
        fins['wrist_'+side] = fin*wrist
        fins['pelvic_'+side] = ramp(.042, .074, x*s)*ramp(.113, .071, y)*ramp(.101, .066, z)
        fins['gill_'+side] = ramp(.047, .078, x*s)*ramp(.211, .245, z)*ramp(.303, .253, z)
    rest = 1-sum(fins.values())
    return {**{key: value*rest for key, value in w.items()}, **fins}


if __name__ == '__main__':
    make(__file__, BONES, weights)
