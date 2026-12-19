"""Fit a close riding tree over the withers. The pack frame carries a floating deck."""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from rig import B

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from castoroides.saddle import Leather, power
from tack import uv

RIDER = json.loads((HERE/'rider.json').read_text())


class Tack(Leather):
    def __init__(self, name):
        super().__init__(name, ['tack'])
        self.reduced = name.endswith('_LOD1')

    def panel(self, piece, shape, m, n, thickness, lining='welt'):
        if self.reduced:
            if piece == 'sole':
                return
            m, n = max(1, m//2), max(2, n//2)
        super().panel(piece, shape, m, n, thickness, lining)

    def loft(self, piece, sections, sides, point, finish=None):
        if self.reduced:
            if piece in ('bronze', 'iron'):
                return
            sides //= 2
        super().loft(piece, sections, sides, point, finish)


def harness(s, hull, platform):
    def fit(z, a, lift):
        ray = Vector((math.sin(a), math.cos(a), 0))
        center = Vector((0, 3.43, z))
        return center+ray*(hull.ray_cast(B(center), B(ray))[3]+lift)

    def dress(u, v, depth, inset=0):
        a, b = 2*u-1, 2*v-1
        z = 1.69+(.94-inset)*a*(1-.15*b**6)-.45*b*b
        return fit(z, b*(1.15-inset-.19*a**4-.22*a), .068+inset*.38-depth)
    s.panel('quilt', dress, 10, 14, .069)
    if not s.reduced:
        s.panel('skirt', lambda u, v, d: dress(u, v, d, .11), 9, 12, .047)

    def girth(u, v, depth):
        angle = 1.02+(math.tau-2.04)*v
        z = channel+.07*math.cos(angle)+(u-.5)*(.185+.072*math.cos(angle)**2)
        return fit(z, angle, .049-depth)

    for channel in (.72, 1.112):
        s.panel('girth', girth, 1, 26, .052)
    if platform:
        start = len(s.points)
        def cradle(u, v, depth):
            a, b = 2*u-1, 2*v-1
            return fit(-1.275+1.75*a*(1-.21*b**6), b*(1.13-.36*a**4+.14*a), .118-depth)
        s.panel('skirt', cradle, 10, 12, .13)
        for channel in (-1.13, -.65):
            s.panel('girth', girth, 1, 26, .052)
        for i in range(start, len(s.points)):
            hip = max(0, min(1, (s.points[i].y-.6)/1.1))
            s.weights[i] = {'pelvis': hip, 'chest': 1-hip}


def saddle(s):
    _, y, z = RIDER['seat']
    def tree(row, a):
        fwd, width, high, thickness, arch = row
        x = power(math.sin(a), .8)
        h = power(math.cos(a), .61)
        return (x*width, y+high-thickness*(1+h)*.5-arch*x*x, z+fwd)
    s.loft('tree', [(-.336,.249,.036,.205,.088), (-.29,.356,.026,.211,.126),
                    (-.14,.349,-.018,.173,.108), (.015,.316,-.033,.152,.094),
                    (.188,.31,-.015,.174,.115), (.282,.302,.044,.218,.128),
                    (.385,.246,.019,.179,.111)], 16, tree)

    def seat(u, v, depth):
        a, b = 2*u-1, 2*v-1
        width = .255-.054*b-.012*b**6
        rise = .047*b*b-.013*b+.023*b**6
        return (a*width, y+rise-(.07+.033*b*b)*a*a-depth, z+.318*b*(1-.235*a**4))
    s.panel('seat', seat, 10, 8, .041)
    def horn(row, a):
        x, r = row
        return (x, y+.352+.022*(x/.232)**2+r*math.cos(a), z+.398-.035*(x/.232)**2+r*math.sin(a))
    if not s.reduced:
        s.loft('tree', [(-.216,.016), (-.204,.026), (-.167,.027), (-.142,.018), (0,.021),
                        (.142,.018), (.167,.027), (.204,.026), (.216,.016)], 8, horn,
               lambda i: ('bronze' if i in (1,6) else 'grip', i/8, (i+1)/8))
    for sign in (-1, 1):
        fittings(s, sign)


def fittings(s, sign):
    gx, gy, gz = RIDER['grip']
    sx, sy, sz = RIDER['sole']
    def grip(row, a):
        h, d, r, angle = row
        t = math.radians(angle)
        q = r*math.sin(a)
        return (sign*(gx+r*math.cos(a)), gy+h-q*math.sin(t), gz+d+q*math.cos(t))
    bow = [(-.285,0,.038,0), (-.13,0,.035,0), (-.094,0,.023,0), (-.078,0,.019,0),
           (.082,0,.019,0), (.096,.006,.024,28), (.106,.027,.022,83), (.102,.061,.021,120),
           (.076,.086,.021,163), (-.13,.086,.021,180), (-.31,.044,.032,194)]
    s.loft('grip', bow, 8, grip,
           lambda i: ('grip' if i == 3 else 'bronze' if i in (1,2,4,9) else 'iron', 0, 1))

    def apron(u, v, depth):
        a = 2*u-1
        x = .196+.325*math.sin(v*1.38)-.023*a*a
        y = 4.946-.31*v**1.63-.036*a**4
        z = 2.105+.255*v+a*(.198-.132*v+.041*math.sin(math.pi*v))
        return (sign*(x-.65*depth), y-.76*depth, z)
    s.panel('fender', apron, 6, 6, .054)
    def rivet(row, a):
        h, r = row
        x, y, z = apron(.5, .18, 0)
        return (x+sign*(.73*h-.68*r*math.sin(a)), y+.68*h+.73*r*math.sin(a), z+r*math.cos(a))
    s.loft('bronze', [(-.023,.038), (.01,.039), (.017,.027), (.021,.019)], 8, rivet,
           lambda i: ('iron' if i == 1 else 'bronze', 0, 1))

    def tread(u, v, depth):
        a, b = 2*u-1, 2*v-1
        return (sign*(sx+.094*a*(1-.1*b**6)), sy-depth, sz-.013+.129*b*(1-.09*a**6))
    s.panel('sole', tread, 3, 4, .034, 'bronze')
    def iron(row, a):
        h, w = row
        return (sign*(sx-.076+w*power(math.cos(a), .48)), sy+h, sz-.063+.066*power(math.sin(a), .48))
    s.loft('iron', [(-.028,.038), (.023,.029), (.078,.019), (.147,.028)], 8, iron)


def beam(s, start, end, width, height, material, grain=0, bevel=0):
    """Cut a chamfer on the long edges, wrapping the growth rings over each corner."""
    a, b = Vector(start), Vector(end)
    axis = (b-a).normalized()
    side = axis.cross(Vector((0, 1, 0))).normalized()
    up = side.cross(axis)
    w, h = width/2, height/2
    c = 0 if s.reduced else min(bevel, w*.56, h*.56)
    profile = [(w,h-c), (w-c,h), (-w+c,h), (-w,h-c),
               (-w,-h+c), (-w+c,-h), (w-c,-h), (w,-h+c)] if c else [(w,h),(-w,h),(-w,-h),(w,-h)]
    v = .014+.165*(grain%6)
    rings = []
    for p in (a, b):
        row = [s.v(p+side*x+up*y, 'deck') for x, y in profile]
        rings.append(row)
        for j in range(1, len(row)-1):
            ids = [0, j, j+1]
            coords = [uv(material, .5+.42*profile[k][0]/w, v+.072*(1+profile[k][1]/h)) for k in ids]
            s.f([row[k] for k in ids], coords, 0)
    left, right = rings
    for i in range(len(left)):
        j = (i+1)%len(left)
        s.quad([left[i], right[i], right[j], left[j]], material, .01, v, .99, v+.14)


def platform(s):
    start = len(s.points)
    # End grain is protected by iron shoes. The outer band lies flush with the boards.
    count = 10 if s.reduced else 22
    for i in range(count):
        z = -4.32+5.64*(i+.5)/count
        wood = 'flap' if i in (2,7,8,15,18) else 'pocket'
        beam(s, (-2.833,5.81,z), (2.833,5.81,z), 5.64/count-.002, .13, wood, i*5+i//3, .011)
    for sign in (-1, 1):
        x = sign*2.91
        z = -1.5+sign*2.91
        beam(s, (x,5.738,-4.5), (x,5.738,1.5), .18, .274, 'iron', bevel=.018)
        beam(s, (-2.825,5.738,z), (2.825,5.738,z), .18, .274, 'iron', bevel=.018)
        beam(s, (sign*2.74,5.854,-4.3), (sign*2.74,5.854,1.3), .047, .055, 'bronze')
        for x in (.83, 2.19):
            beam(s, (sign*x,5.63,-4.39), (sign*x,5.63,1.39), .17, .248, 'flap', 3)
        for z in (-3.5,-1.5,.5):
            beam(s, (.88*sign,4.89,z), (2.65*sign,5.64,z), .195, .192, 'flap', 4)
            beam(s, (1.13*sign,4.99,z), (1.46*sign,5.14,z), .219, .232, 'iron')
            beam(s, (sign*2.2,5.69,z), (sign*3.01,5.69,z), .22, .33, 'iron')
        beam(s, (sign*1.1,4.982,-3.63), (sign*1.1,4.982,.66), .274, .297, 'tree')
        for end in (-1, 1):
            z = -1.5+2.91*end
            beam(s, (sign*2.45,5.73,z), (sign*3.001,5.73,z), .208, .293, 'bronze', bevel=.014)
            beam(s, (sign*2.91,5.73,z-.11*end), (sign*2.91,5.73,z-.48*end), .209, .293, 'bronze', bevel=.014)
        if s.reduced:
            continue
        for i in range(7):
            z = -4.08+i*.86
            def bolt(row, a):
                h, r = row
                return (sign*(2.984+h), 5.73+r*math.sin(a), z+r*math.cos(a))
            s.loft('bronze', [(0,.051), (.043,.051), (.061,.034)], 6, bolt)
    for z in (-3.5,-1.5,.5):
        beam(s, (-2.86,5.6,z), (2.86,5.6,z), .18, .209, 'iron')
    for i in range(start, len(s.points)):
        s.weights[i] = {'deck': 1}


def build():
    body = bpy.data.objects['bronto_body'].data
    hull = BVHTree.FromPolygons([v.co for v in body.vertices], [f.vertices[:] for f in body.polygons])
    for name in ('saddle', 'platform', 'platform_LOD1'):
        s = Tack(name)
        harness(s, hull, name != 'saddle')
        saddle(s)
        if name != 'saddle':
            platform(s)
        obj = s.done('bronto')
        if name != 'saddle':
            for poly in obj.data.polygons:
                if all(s.weights[j].get('deck') for j in poly.vertices):
                    poly.use_smooth = False


if __name__ == '__main__':
    build()
