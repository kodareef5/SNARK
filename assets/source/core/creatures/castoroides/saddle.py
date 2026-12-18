"""A trail saddle cut to the Castoroides back. Coordinates are metres in the rig's rest pose."""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from rig import B
from tack import uv

HERE = Path(__file__).resolve().parent
sys.path.append(str(HERE.parent/'carbonemys'))
from mesh import Surface

RIDER = json.loads((HERE/'rider.json').read_text())
PI = math.pi


def power(v, p):
    return math.copysign(abs(v)**p, v)


class Leather(Surface):
    def quad(self, ids, piece, u, v, r, b):
        self.f(ids, [uv(piece, x, y) for x, y in [(u, v), (r, v), (r, b), (u, b)]], 0)

    def panel(self, piece, shape, m, n, thickness, lining='welt'):
        """Turn the edge of a padded panel back onto its lining."""
        rings = []
        for side in (0, 1):
            grid = []
            for j in range(n+1):
                row = []
                for i in range(m+1):
                    u, v = i/m, j/n
                    edge = i in (0, m) or j in (0, n)
                    row.append(self.v(shape(u, v, thickness*(side+(.18-.36*side)*edge)), 'chest'))
                grid.append(row)
            for j in range(n):
                for i in range(m):
                    a, b = grid[j], grid[j+1]
                    self.quad([a[i], a[i+1], b[i+1], b[i]], lining if side else piece,
                              i/m, j/n, (i+1)/m, (j+1)/n)
            rings.append(grid[0][:-1]+[row[-1] for row in grid[:-1]]+
                         grid[-1][:0:-1]+[row[0] for row in grid[:0:-1]])
        a, b = rings
        for i in range(len(a)):
            j = (i+1) % len(a)
            self.quad([a[i], a[j], b[j], b[i]], lining, (i % 4)/4, 0, (i % 4+1)/4, 1)

    def loft(self, piece, sections, sides, point, finish=None):
        """Wrap a continuous hide around a carved profile, with the seam underneath."""
        rings = []
        for row in sections:
            rings.append([self.v(point(row, 2*PI*j/sides), 'chest') for j in range(sides)])
        for i, (a, b) in enumerate(zip(rings, rings[1:])):
            part, v, end = finish(i) if finish else (piece, i/(len(rings)-1), (i+1)/(len(rings)-1))
            for j in range(sides):
                k = (j+1) % sides
                self.quad([a[j], a[k], b[k], b[j]], part, j/sides, v, (j+1)/sides, end)
        for i in (0, -1):
            center = sum((self.points[j] for j in rings[i]), Vector())/sides
            mid = self.v((center.x, center.z, -center.y), 'chest')
            mat = finish(i if i == 0 else len(sections)-2)[0] if finish else piece
            for j in range(sides):
                k = (j+1) % sides
                coords = [uv(mat, .5+.32*math.sin(t*2*PI/sides), .5+.32*math.cos(t*2*PI/sides)) for t in (j, k)]
                self.f([mid, rings[i][j], rings[i][k]], [uv(mat, .5, .5), *coords], 0)


def foundation(s, hull):
    def back(z, angle, lift):
        d = Vector((math.sin(angle), math.cos(angle), 0))
        base = Vector((0, .77, z))
        return base+d*(hull.ray_cast(B(base), B(d))[3]+lift)

    def quilt(u, v, depth):
        a, b = 2*u-1, 2*v-1
        z = .045+.517*a*(1-.13*b**8)-.05*b*b
        angle = b*(1.29-.20*a**6-.055*a)
        return back(z, angle, .058-depth)

    def skirt(u, v, depth):
        a, b = 2*u-1, 2*v-1
        z = .055+.45*a*(1-.17*b**6)-.046*b*b
        angle = b*(1.13-.19*a**4-.08*a+.07*math.cos(4*a))
        return back(z, angle, .091-depth)

    s.panel('quilt', quilt, 9, 16, .062)
    s.panel('skirt', skirt, 8, 12, .037)

    # The girth runs under the skirt. Its sides widen where they meet the ribs.
    def girth(u, v, depth):
        a = .94+(2*PI-1.88)*v
        z = .123+(u-.5)*(.138+.093*math.cos(a/2)**4)
        return back(z, a, .029-depth)
    s.panel('girth', girth, 2, 24, .032)


def seat(s):
    # Height at the middle, height at the sides and fullness of the cantle change independently.
    _, sy, sz = RIDER['seat']
    def carve(row, a):
        z, width, base, top, bow = row
        x, y = power(math.sin(a), .78), -power(math.cos(a), .64)
        return (x*width, base+(top-base)*(.5+.5*y)-.065*x*x, z+bow*x*x)
    tree = [(-.224, .152, 1.382, 1.49, .045), (-.181, .256, 1.37, 1.501, .07),
            (-.055, .262, 1.31, 1.51, .012), (.13, .22, 1.27, 1.49, 0),
            (.31, .23, 1.27, 1.52, 0), (.427, .261, 1.29, 1.59, -.024),
            (.474, .21, 1.345, 1.58, -.01)]
    s.loft('tree', tree, 14, carve)
    cushion = [(-.288, .13, 1.582, 1.649, .019), (-.278, .202, 1.532, 1.674, .048),
               (-.251, .256, 1.48, 1.693, .079),
               (-.212, .272, 1.455, 1.683, .092), (-.165, .269, 1.435, 1.623, .070),
               (-.09, .25, 1.416, 1.56, .038), (.01, .23, 1.396, sy+.005, .016),
               (sz, .205, 1.394, sy, 0), (.224, .18, 1.411, sy+.015, 0),
               (.31, .166, 1.446, sy+.077, -.02), (.365, .184, 1.46, sy+.103, -.04)]
    s.loft('seat', cushion, 20, carve)
    swell = [(.315, .184, 1.41, 1.61, -.015), (.351, .244, 1.404, 1.684, -.018),
             (.413, .259, 1.422, 1.708, -.018), (.47, .25, 1.428, 1.699, -.014),
             (.503, .212, 1.436, 1.66, 0), (.516, .137, 1.465, 1.61, 0)]
    s.loft('tree', swell, 20, carve)


def hardware(s, sign):
    gx, gy, gz = RIDER['grip']
    sx, sy, sz = RIDER['sole']

    # A continuous bow leaves clearance for the fingers forward of the grip.
    bow = [(-.228, 0, .043, .034, 0), (-.137, 0, .039, .03, 0), (-.11, 0, .026, .026, 0),
           (-.089, 0, .019, .019, 0), (.078, 0, .019, .019, 0), (.091, .003, .023, .022, 22),
           (.106, .018, .024, .022, 57), (.111, .043, .025, .022, 90), (.103, .075, .026, .02, 122),
           (.078, .096, .027, .016, 154), (.035, .105, .027, .015, 177), (-.026, .101, .027, .015, 192),
           (-.104, .077, .032, .019, 206), (-.144, .055, .042, .026, 211), (-.225, .027, .052, .038, 197)]

    def handle(row, a):
        y, z, width, r, tilt = row
        t = math.radians(tilt)
        cross = r*math.sin(a)
        return (sign*(gx+width*math.cos(a)), gy+y-cross*math.sin(t), gz+z+cross*math.cos(t))

    def finish(i):
        if i == 3:
            return 'grip', 0, 1
        if i in (1, 2, 4, 12):
            return 'bronze', 0, 1
        return 'tree' if i in (0, 13) else 'iron', i/14, (i+1)/14
    s.loft('grip', bow, 10, handle, finish)

    def fender(u, v, depth):
        a = 2*u-1
        x = .188+.267*math.sin(v*PI*.505)-depth-.023*a*a
        y = 1.48-.51*v-.044*a**4*(1-v)**3
        z = .225+.167*v+a*(.126-.067*v+.054*math.sin(PI*v))
        return (sign*x, y, z)
    s.panel('fender', fender, 5, 7, .056)

    def rivet(row, a):
        h, r = row
        x, y, z = fender(.5, .18, 0)
        return (x+sign*(.56*h-.83*r*math.sin(a)), y+.83*h+.56*r*math.sin(a), z+r*math.cos(a))
    s.loft('bronze', [(-.025, .031), (.007, .031), (.009, .022), (.017, .014)], 10, rivet,
           lambda i: ('iron' if i == 1 else 'bronze', 0, 1))

    def tread(u, v, depth):
        a, b = 2*u-1, 2*v-1
        return (sign*(sx+.089*a*(1-.145*b**6)), sy-depth, sz-.02+.133*b*(1-.08*a**6))
    s.panel('sole', tread, 4, 4, .036, 'bronze')

    def shoe(row, a):
        y, z, w, r = row
        return (sign*(sx-.097+w*power(math.cos(a), .46)), y, z+r*power(math.sin(a), .46))
    s.loft('iron', [(sy-.028, .451, .045, .059), (sy+.006, .449, .039, .06),
                    (sy+.045, .411, .026, .059), (sy+.073, .399, .026, .064)], 8, shoe,
           lambda i: ('bronze' if i == 2 else 'iron', 0, 1))


def pannier(s, sign):
    # A bellows pocket with a lid that rolls from the back over the gusset.
    def place(z, down, out):
        return (sign*(.313+.60*down+.80*out), 1.355-.80*down+.60*out, -.215+z-.045*down)

    def bag(u, v, depth):
        a, b = 2*u-1, 2*v-1
        return place(a*.19*(1-.128*b**6), .163+.175*b*(1-.10*a**6),
                     .132+.021*(1-a*a)*(1-b*b)-depth)
    s.panel('pocket', bag, 6, 5, .148)

    def flap(u, v, depth):
        a = 2*u-1
        bend = min(PI/2, v*PI)
        down = .012-.046*math.cos(bend)+max(0, v-.50)*(.331-.071*a*a)+.023*a**6*(1-v)**2
        out = .006+.145*math.sin(bend)+.023*(1-a*a)*v
        return place(.191*a*(1-.124*v**7), down, out-depth)
    s.panel('flap', flap, 6, 6, .031)

    def tab(u, v, depth):
        a = 2*u-1
        return place(.051*a*(1-.16*abs(2*v-1)**6), .10+.186*v-.022*v**6*a*a,
                     .184-.030*v+.004*math.cos((v-.25)*PI)-depth)
    s.panel('tongue', tab, 3, 4, .037)

    def stud(row, a):
        h, r = row
        return place(r*math.cos(a), .216+r*math.sin(a), h)
    s.loft('bronze', [(.156, .034), (.177, .035), (.184, .026), (.19, .021)], 12, stud,
           lambda i: ('iron' if i == 1 else 'bronze', 0, 1))


def build():
    body = bpy.data.objects['castoroides_body'].data
    hull = BVHTree.FromPolygons([v.co for v in body.vertices], [f.vertices[:] for f in body.polygons])
    s = Leather('saddle', ['tack'])
    foundation(s, hull)
    seat(s)
    for sign in (1, -1):
        hardware(s, sign)
        pannier(s, sign)
    s.done('castoroides')


if __name__ == '__main__':
    build()
