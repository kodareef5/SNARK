"""Pack the scales, face and limbs into a single atlas."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y > 1.9:
        return 'tail' + side
    if y < -2.32:
        return 'face' + side
    if y < -.93 and (abs(x) > .52 or z < 1.48):
        return 'arm' + ('outer' if normal.x*x > 0 else 'inner') + side
    if z < 1.34 and y > -.72:
        return 'leg' + ('outer' if abs(x) > .475 else 'inner') + side
    return ('hips' if y > -.5 else 'chest') + side


if __name__ == '__main__':
    export(HERE, chart)
