"""Unfold the jaw separately from the crown and underside of the snout."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if y < -6.14 and z > 4.2:
        if y < -7.02 and z < 6.28+.29*(y+7.2):
            return 'face_jaw'+side+('top' if normal.z > .25 else 'edge')
        return 'face'+side
    if y < -3.25 and z < 5.2 and abs(x) > .7:
        return 'arm'+side+('out' if x*normal.x > 0 else 'in')
    if z < .49 and normal.z < -.34:
        return 'sole'+side
    if z < 3.53 and y > -1.45:
        return 'leg'+side+('out' if abs(x)>1.25 else 'in')
    if y > 1.87:
        return 'tail'+side
    return 'flank'+side


if __name__ == '__main__':
    export(HERE, chart)
