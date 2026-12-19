"""Spend the fine triangles on the bill, fingers and long toes."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    bill = .063*ramp(1.35, 1.95, z)
    fingers = .068*ramp(.27, .42, x)*ramp(.59, .99, z)
    return bill + fingers + .022*ramp(.42, .14, y) + .009*ramp(-1., -3, z)


if __name__ == '__main__':
    build(HERE, place, detail, 10600, .009, 2)
