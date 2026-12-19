"""Follow the bars down the tail and open each foot at the sole."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if z > 3.35:
        return ('face_bill' if y < -2.1 and z < 3.499 else 'face') + side
    if z > 2.6 and y < -1.27:
        return 'neck' + side
    if y < -.95 and (z < 2.14 or abs(x) > .26):
        return 'wing' + side + ('in' if x*normal.x < 0 else 'out')
    if z < .17:
        return 'foot' + side + ('sole' if normal.z < -.4 else 'top')
    if z < 1.91 and y > -.62:
        return 'leg' + side + ('in' if x*normal.x < 0 else 'out')
    if y > 2.34:
        return 'tailtip' + side
    if y > .66:
        return 'tail' + side
    return 'body' + side


if __name__ == '__main__':
    export(HERE, chart)
