"""Pack the plumage, face and limbs into a single atlas."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y > 2.55:
        return 'tail' + side
    if y < -3.23:
        return 'face' + side
    if y < -1.57 and (abs(x) > .81 or z < 2.17):
        return 'arm' + ('outer' if normal.x*x > 0 else 'inner') + side
    if z < 1.2:
        return 'leg' + ('outer' if abs(x) > .5 else 'inner') + side
    return ('hips' if y > -.83 else 'chest') + side


if __name__ == '__main__':
    export(HERE, chart)
