"""Spend the fine triangles on the bill and tail spikes."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    bill = .062*ramp(1.04, 1.55, z)
    points = .023*ramp(.35, .768, x)
    return bill + points + .018*ramp(.3, .07, y) + .02*ramp(-.9, -2.1, z)


if __name__ == '__main__':
    build(HERE, place, detail, 13200, .0075, 2)
