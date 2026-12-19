"""Spend extra triangles on the feathers, open jaws and claws."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    face = .038*ramp(.86, 1.08, z)
    hand = .022*ramp(.28, .39, x)*ramp(.22, .53, z)
    return face + hand + .047*ramp(.33, .17, y)


if __name__ == '__main__':
    build(HERE, place, detail, 5140, .0078, 3)
