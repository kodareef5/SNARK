"""Retain the tusks, knobby scutes and claws."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    jaw = .067*ramp(.95, 1.62, z)
    plates = .021*ramp(1., 1.2, y)
    return jaw + plates + .022*ramp(.24, .104, y) + .009*ramp(-.8, -2, z)


if __name__ == '__main__':
    build(HERE, place, detail, 12100, .0062, 2)
