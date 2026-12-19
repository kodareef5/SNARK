"""Spend extra triangles on the paired crests, open jaws and claws."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    face = .048*ramp(2.2, 2.65, z)
    hand = .03*ramp(.48, .64, x)*ramp(.9, 1.15, z)
    return face + hand + .026*ramp(.46, .17, y)


if __name__ == '__main__':
    build(HERE, place, detail, 11540, .014, 3)
