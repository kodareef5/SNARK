"""Set a low brass eye into each turquoise scale guard."""
from math import cos, sin
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from field_skirts import make, escutcheon
from castoroides.saddle import power


def crest(s, sign, cut):
    shield = escutcheon(s, sign, cut)

    def stud(row, a):
        height, radius = row
        return shield(.5+.41*radius*cos(a), .5+.31*radius*power(sin(a), 1.54), -height)
    s.loft('bronze', [(-.019,1.),(.009,1.),(.016,.88),(.012,.77),(.023,.56),(.032,.18)],
           14, stud, lambda i: ('bronze' if i < 2 else 'iron' if i == 2 else 'pocket', 0, 1))

    def pupil(row, a):
        height, radius = row
        return shield(.5+.048*radius*cos(a), .5+.185*radius*sin(a), -height)
    s.loft('iron', [(.014,1.),(.032,1.),(.037,.3)], 8, pupil)


make(HERE, crest)
