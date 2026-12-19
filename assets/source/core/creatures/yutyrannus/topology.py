"""Use a smoother shell under the plumage, with finer triangles on the crest, jaws and claws."""

from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent/'baryonyx')]
from frame import place, ramp
sys.path.insert(0, str(HERE.parent/'baryonyx'))
from topology import build


def detail(x, y, z):
    face = .078*ramp(3.1, 3.76, z)
    hand = .03*ramp(.63, .81, x)*ramp(1.98, 2.35, z)
    return face + hand + .026*ramp(.94, .32, y)


if __name__ == '__main__':
    build(HERE, place, detail, 12960, .023, 8)
