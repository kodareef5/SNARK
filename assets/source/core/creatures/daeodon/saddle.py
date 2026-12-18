"""Fit a field medic's saddle behind the mane, with mirrored roll-top kits and flasks."""
from pathlib import Path
import math
import sys
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from rig import B

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from castoroides.saddle import Leather, seat, hardware


def pad(s, hull):
    def surface(z, theta, lift):
        ray = Vector((math.sin(theta), math.cos(theta), 0))
        spine = Vector((0, 1.61, z))
        return spine+ray*(hull.ray_cast(B(spine), B(ray))[3]+lift)

    def blanket(u, v, depth):
        a, b = 2*u-1, 2*v-1
        z = -.324+.658*a*(1-.135*b**6)-.043*b*b
        return surface(z, b*(1.477-.29*a**6-.09*a), .073-depth)
    s.panel('quilt', blanket, 9, 12, .077)

    def guard(u, v, depth):
        a, b = 2*u-1, 2*v-1
        z = -.31+.566*a*(1-.12*b**6)-.048*b*b
        return surface(z, b*(1.31-.265*a**4-.105*a), .109-depth)
    s.panel('skirt', guard, 7, 8, .051)

    def girth(u, v, depth):
        a = 1.04+(2*math.pi-2.08)*v
        return surface(-.09+(u-.5)*(.155+.096*math.cos(a/2)**4), a, .034-depth)
    s.panel('girth', girth, 2, 22, .041)


def kit(s, sign):
    def place(z, down, out):
        return (sign*(.363+.361*down+.933*out), 2.051-.933*down+.361*out, -.671+z-.025*down)

    def bag(u, v, depth):
        a, b = 2*u-1, 2*v-1
        return place(a*.238*(1-.104*b**6), .226+.224*b*(1-.10*a**6),
                     .199+.021*(1-a*a)*(1-b*b)-depth)
    s.panel('pocket', bag, 4, 4, .225)

    def lid(u, v, depth):
        a = 2*u-1
        bend = min(math.pi/2, v*4.5)
        down = .02-.054*math.cos(bend)+max(0, v-.349)*(.443-.052*a**4)
        out = .009+.213*math.sin(bend)+.025*(1-a*a)*v
        return place(.24*a*(1-.061*v**7), down, out-depth)
    s.panel('flap', lid, 6, 7, .033)

    for side in (-1, 1):
        def tab(u, v, depth):
            return place(.167*side+.039*(2*u-1), .24+.158*v, .244-.032*v-depth)
        s.panel('tongue', tab, 2, 3, .036)

        def clasp(row, a):
            h, r = row
            return place(.167*side+r*math.cos(a), .345+r*math.sin(a), h)
        s.loft('bronze', [(.21, .029), (.235, .032), (.245, .021)], 8, clasp)

    # Two embossed cuffs clamp a linen dressing roll to the top of each kit.
    def roll(row, a):
        z, r = row
        return place(z, -.108+r*math.sin(a), .097+r*math.cos(a))
    sections = [(-.23,.055),(-.219,.079),(-.17,.079),(-.164,.086),(-.117,.086),(-.11,.079)]
    s.loft('linen', sections+[(-z,r) for z,r in sections[::-1]], 8, roll,
           lambda i: ('girth' if i in (3, 7) else 'bronze' if i in (2,4,6,8) else 'linen', 0, 1))

    def cradle(u, v, depth):
        # The leather cradle joins the flask to the pocket between its two brass rings.
        a = -1.35+3.88*u
        return place(.27+(.105-depth)*math.cos(a), .226+.111*v, .085+(.098-depth)*math.sin(a))
    s.panel('girth', cradle, 5, 2, .026)

    def flask(row, a):
        down, r = row
        return place(.303+r*math.cos(a), down, .087+r*math.sin(a))
    s.loft('bottle', [(.007,.039),(.052,.039),(.059,.03),(.107,.03),(.138,.072),
                      (.21,.072),(.218,.078),(.346,.078),(.367,.065)], 8, flask,
           lambda i: ('bronze' if i in (0, 1, 5, 7) else 'tree' if i == 6 else 'bottle', 0, 1))


def build():
    body = bpy.data.objects['daeodon_body'].data
    hull = BVHTree.FromPolygons([v.co for v in body.vertices], [f.vertices[:] for f in body.polygons])
    s = Leather('saddle', ['tack'])
    seat(s)
    for sign in (1, -1):
        hardware(s, sign)
    # The grip, tree and tread profile fit the same rider on both saddles.
    for point in s.points:
        point.x += math.copysign(.02*max(0, min(1, (abs(point.x)-.26)/.16)), point.x)
        point += B((0, .83, -.42))
    pad(s, hull)
    for sign in (1, -1):
        kit(s, sign)
    s.done('daeodon')


if __name__ == '__main__':
    build()
