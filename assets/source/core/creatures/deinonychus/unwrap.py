"""Pack the scales, face and limbs into a single atlas."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y > .88:
        return 'tail' + side
    if y < -.87 and abs(x) < .22:
        return 'face' + side
    if y < -.24 and (abs(x) > .21 or z < .64):
        return 'arm' + ('outer' if normal.x*x > 0 else 'inner') + side
    if z < .61 and y > -.24:
        return 'leg' + ('outer' if abs(x) > .16 else 'inner') + side
    return ('hips' if y > -.25 else 'chest') + side


if __name__ == '__main__':
    export(HERE, chart)
