"""The two sides of the frill each fold on three rays behind the jaw."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
SPECIES = HERE.name
sys.path.insert(0, str(HERE.parent))
from theropod_rig import B


def joints():
    yield 'pelvis', None, (0, .596, 0)
    yield 'chest', 'pelvis', (0, .612, .211)
    yield 'neck_1', 'chest', (0, .65, .416)
    yield 'neck_2', 'neck_1', (0, .74, .596)
    yield 'head', 'neck_2', (0, .824, .779)
    yield 'jaw', 'head', (0, .828, .819)
    for i, z in enumerate((-.141, -.359, -.575, -.822, -1.09, -1.405)):
        yield f'tail_{i+1}', f'tail_{i}' if i else 'pelvis', (0, .59+.034*z, z)
    for s, side in [(1, 'l'), (-1, 'r')]:
        yield 'arm_'+side, 'chest', (.117*s, .611, .39)
        yield 'forearm_'+side, 'arm_'+side, (.184*s, .495, .403)
        yield 'hand_'+side, 'forearm_'+side, (.205*s, .451, .532)
        yield 'thigh_'+side, 'pelvis', (.104*s, .596, 0)
        yield 'shank_'+side, 'thigh_'+side, (.109*s, .437, .091)
        yield 'hock_'+side, 'shank_'+side, (.116*s, .206, -.056)
        yield 'toes_'+side, 'hock_'+side, (.122*s, .043, .006)
        for ray in ('high', 'mid', 'low'):
            yield 'frill_'+ray+'_'+side, 'head', (.066*s, .836, .77)


PARENT = {name: parent for name, parent, _ in joints()}
AT = {name: B(point) for name, _, point in joints()}
