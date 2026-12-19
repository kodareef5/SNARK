"""Follow the shoulder seam and open the two sides of each flipper."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from unwrap import export


def chart(p, normal):
    x, y, z = p
    side = 'L' if x > 0 else 'R'
    if z > .796:
        return ('face_lower' if y < -.15 and z < .875 else 'face') + side
    if abs(x) > .167 and z < .63:
        return 'blade' + side + ('inner' if normal.x*x < 0 else 'outer')
    if z < .102 and y < .05 and abs(x) < .145:
        return 'foot' + side + ('sole' if normal.z < -.45 else 'top')
    return 'body' + side


if __name__ == '__main__':
    export(HERE, chart)
