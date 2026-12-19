"""Preserve the serrated ridge, teeth and claws during reduction."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    head = .031*ramp(5.4, 6.6, z)+.019*ramp(7.5, 8.1, z)
    claws = .025*ramp(1.3, .49, y)+.023*ramp(3.78, 4.37, z)*ramp(4.7, 3.8, y)
    return head+claws+.006*ramp(.27, .11, x)


if __name__ == '__main__':
    build(HERE, place, detail, 15960, .037, 2)
