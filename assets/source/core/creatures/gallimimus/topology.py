"""Spend the fine triangles on the bill, fingers and long toes."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    bill = .046*ramp(3.27, 3.53, y) + .045*ramp(1.95, 2.26, z)
    fingers = .041*ramp(.27, .42, x)*ramp(1.07, 1.43, z)
    return bill + fingers + .022*ramp(.42, .14, y) + .009*ramp(-.5, -2, z)


if __name__ == '__main__':
    build(HERE, place, detail, 8120, .0085, 2)
