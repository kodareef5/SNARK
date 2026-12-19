"""Weight the moving fingertips and the pointed feet."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    finger = .016*ramp(4.77, 5.37, z)
    face = .028*ramp(.83, 1.28, z)*ramp(1.11, .82, x)
    return finger+face+.022*ramp(1.93, .25, y)


if __name__ == '__main__':
    build(HERE, place, detail, 17680, .015, 2)
