"""Keep the thin beak, webbed toes and blade-like flippers."""
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    bill = .054*ramp(.79, .89, y) + .066*ramp(.095, .21, z)*ramp(.79, .82, y)
    web = .042*ramp(.12, .05, y)
    return bill + web + .019*ramp(.139, .2, x)


if __name__ == '__main__':
    build(HERE, place, detail, 3430, .0034, 2)
