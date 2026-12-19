"""Nest the tree inside three moving leaves over the chest plates."""
import json
from math import cos, sin
from pathlib import Path
import sys

from rig import PLATES, center

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from field_skirts import Leather, hollow, irons
from mathutils import Vector


def base(s, rider):
    def pad(u, v, depth):
        a, b = 2*u-1, 2*v-1
        x = .299*b*(1-.13*a**6)
        z = .627+.423*a*(1-.17*b**6)-.035*b*b
        p = Vector((x,.707-.176*b*b-depth,z))
        return hollow(p, depth, rider)

    for i in (5, 6, 7):
        start = len(s.points)

        def leaf(u, v, depth):
            a, b = 2*u-1, 2*v-1
            x = b*(.378-.043*a**6)
            z = center(i)+.137*a-.072*b*b
            return x, .653-.223*b*b+.018*(1-a*a)-depth, z
        s.panel('quilt', leaf, 4, 10, .049, 'bronze')

        for sign in (-1, 1):
            def buckle(row, a):
                h, r = row
                x, y, z = leaf(.5, .5+.425*sign, 0)
                along = sin(a)*r
                return x+sign*(.65*along+.76*h), y-.76*along+.65*h, z+r*cos(a)
            s.loft('bronze', [(-.025,.033),(.009,.033),(.017,.027),(.019,.018)], 8, buckle,
                   lambda i: ('iron' if i == 1 else 'bronze', 0, 1))
        for j in range(start, len(s.points)):
            s.weights[j] = {PLATES[i]: 1}

    s.panel('skirt', pad, 10, 12, .068)


rider = json.loads((HERE/'rider.json').read_text())
s = Leather('saddle', ['tack'])
base(s, rider)
irons(s, rider)
s.done(HERE.name)
