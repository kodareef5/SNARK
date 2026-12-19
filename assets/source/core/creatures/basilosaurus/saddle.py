"""Sink a compass rose into each flap of the diving saddle."""
from math import cos, sin
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from field_skirts import make, escutcheon


def dial(s, sign, cut):
    shield = escutcheon(s, sign, cut, 'pocket')

    def rim(row, a):
        depth, radius = row
        return shield(.5+radius*cos(a), .5+radius*sin(a)*.795, depth)
    s.loft('bronze', [(.019,.39),(-.011,.39),(-.014,.379),(-.014,.34),(-.01,.321),(.019,.321)],
           20, rim, lambda i: ('iron' if i == 0 else 'bronze', 0, 1))


make(HERE, dial)
