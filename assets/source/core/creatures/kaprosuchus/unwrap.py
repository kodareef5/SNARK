"""Separate mouth lining and underside from the outer hide."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    panel = 'in' if x*normal.x < 0 else 'out'
    if y < -1.14:
        if z < .898-.19*(-y-1.34):
            return 'face_jaw' + side + ('mouth' if normal.z > .45 else 'lower')
        return 'face' + side + ('palate' if normal.z < -.53 else 'upper')
    if z < .105:
        return ('fore' if y < 0 else 'hind') + side + ('sole' if normal.z < -.4 else 'top')
    if z < .409 or abs(x) > .49 and z < .88:
        return ('arm' if y < 0 else 'leg') + side + panel
    if y > .947:
        return 'tail' + side
    return ('back' if z > 1.157 else 'body') + side


if __name__ == '__main__':
    export(HERE, chart)
