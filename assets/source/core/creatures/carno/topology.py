"""Spend extra triangles on the paired horns, open jaws and claws."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    face = .048*ramp(2.14, 2.47, z)
    hand = .03*ramp(.28, .36, x)*ramp(1.12, 1.31, z)
    return face + hand + .026*ramp(.46, .17, y)


if __name__ == '__main__':
    build(HERE, place, detail, 10240, .0136, 3)
