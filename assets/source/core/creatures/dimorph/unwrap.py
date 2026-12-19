"""Cut the wings along the leading and trailing edges."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if abs(x) > .088 and z > .14:
        if z > .224:
            return 'finger' + side + ('front' if normal.y < 0 else 'back')
        return 'wing' + side + ('up' if normal.z > 0 else 'down')
    if y < -.32:
        return ('face_jaw' if y < -.4 and z < .22 else 'face') + side
    if z < .126:
        return 'leg' + side + ('front' if normal.y < 0 else 'back')
    if y > .13:
        return 'tail' + side
    return 'body' + side


if __name__ == '__main__':
    export(HERE, chart)
