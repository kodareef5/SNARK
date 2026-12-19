"""Hold a linen roll in brass cuffs over the field medic's green cross."""
from math import cos, sin
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from field_skirts import make, escutcheon


def kit(s, sign, cut):
    escutcheon(s, sign, cut)

    def roll(row, a):
        z, radius = row
        return sign*(.384+radius*cos(a)), 1.991+radius*sin(a)-.073*z, -.544+z
    sections = [(-.152,.034),(-.145,.049),(-.114,.049),(-.109,.054),(-.078,.054),(-.073,.049)]
    s.loft('linen', sections+[(-z,r) for z,r in reversed(sections)], 10, roll,
           lambda i: ('girth' if i in (3, 7) else 'bronze' if i in (2,4,6,8) else 'linen', 0, 1))


make(HERE, kit)
