"""Fit a one-piece saddle to a rest surface in the game's metre coordinates."""
from math import sin, cos, pi, radians
from pathlib import Path
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.append(str(Path(__file__).parent / 'castoroides'))
from castoroides.saddle import Leather


def smooth(x):
    x = min(1., max(0., x))
    return x*x*(3-2*x)


def mix(a, b, t):
    return a+(b-a)*t


class Trail(Leather):
    def __init__(self, body, bone, material, seat, axis, *, scale=1., name='saddle', light=False, compact=False):
        super().__init__(name, [material])
        self.bone, self.seat, self.axis, self.scale = bone, Vector(seat), axis, scale
        obj = bpy.data.objects[body]
        self.arm = obj.find_armature()
        mesh = obj.data
        points = [(p.co.x*scale, p.co.z*scale, -p.co.y*scale) for p in mesh.vertices]
        self.hull = BVHTree.FromPolygons(points, [p.vertices[:] for p in mesh.polygons])
        self.light = light
        self.small = light or compact

    def finish(self):
        if self.scale != 1:
            self.points = [p/self.scale for p in self.points]
        self.weights = [{self.bone: 1} for p in self.points]
        self.done(self.arm.name)

    def cast(self, z, angle, lift):
        d = Vector((sin(angle), cos(angle), 0))
        hit = self.hull.ray_cast((0, self.axis, z), d)[0]
        if hit is None:
            raise ValueError(f'No flank at {z}, {angle}')
        return hit+d*lift

    def skirt(self, length, arc, sweep=0., slope=0., peak=0., reach=1., follow_rise=False):
        # Cut the upper hide and the wider underlay from the same radial samples.
        def pattern(u, v, depth, top):
            a = (2*u-1)*(.91 if top else 1)
            b = (2*v-1)*(.9 if top else 1)
            z = self.seat.z+length*(a*(1-.17*b**6)+sweep*b*b)
            angle = arc*b*(1-.22*a**6-.086*a+.054*cos(a*4))
            lift = (.036 if self.light else .064)*(.58+.42*top)
            point = self.cast(z, angle, lift)
            # Span the narrow ridge of a spine without copying its sharp edge into the hide.
            if peak:
                point.y = min(point.y, self.seat.y-peak)
            if top:
                pitch = (z-self.seat.z)*slope
                roll = (abs(point.x)/.28)**2
                bed = self.seat.y+pitch+(.044 if self.light else .071)*a*a-.07*roll
                if follow_rise:
                    bed = max(point.y, bed)
                weight = smooth(1-(a/.81)**6-(b/(.60*reach))**6)
                point.y = mix(point.y, bed, weight)
            return point-Vector((sin(angle), cos(angle), 0))*depth
        self.panel('quilt', lambda u,v,d: pattern(u,v,d,0),
                   6 if self.small else 8, 10 if self.small else 14, .026 if self.light else .048)
        self.panel('skirt', lambda u,v,d: pattern(u,v,d,1),
                   10 if self.small else 14, 12 if self.small else 18, .034 if self.light else .057)

    def belt(self, z, width, arc, rake=0., ellipse=None, clearance=0.):
        def band(u, v, depth):
            angle = arc+(2*pi-2*arc)*v
            forward = z+rake*sin(angle/2)**2+(u-.5)*width*(1+.23*cos(angle/2)**4)
            if ellipse:
                # Bridge gaps near feathers or legs without following their moving surfaces.
                w,h,axis = ellipse
                rounded = 1+.073*sin(angle*2)**2
                return (sin(angle)*(w*rounded-depth), axis+cos(angle)*(h*rounded-depth), forward)
            lift = (.013 if self.light else .023)+clearance*sin(angle)**2
            return self.cast(forward, angle, lift-depth)
        self.panel('girth', band, 1 if self.small else 2, 24 if self.light else 36,
                   .019 if self.light else .032)

    def bow(self, grip, base, radius=.019, span=(-.085, .085), right=None):
        # A fork braces the paired handholds, leaving the view between them open.
        gx,gy,gz = grip
        low, high = span
        def fork(u, v, depth):
            a,b = 2*u-1,2*v-1
            roll = .042*(1-a*a)+.014*b*b
            y = gy+low-.05-roll-depth
            return ((gx+.032)*a*(1-.12*b**6), y, gz-.016+.062*b+.033*(1-a*a))
        self.panel('tree', fork, 6, 3, .047)

        for sign,(x,y,z) in [(1, grip), (-1, right or grip)]:
            r = radius
            # A short brass ferrule seats the wrapped grip in the fork.
            stem = [(x*.697, base, z-.044, .045),
                    (x*.912, y+low-.067, z-.018, .037),
                    (x, y+low-.028, z-.004, r+.009),
                    (x, y+low-.016, z, r+.010),
                    (x, y+low, z, r), (x, y+high, z, r),
                    (x, y+high+.004, z, r+.005),
                    (x-.002, y+high+.013, z, r+.004),
                    (x-.003, y+high+.021, z, r*.694)]
            def point(row, a):
                x,y,z,r = row
                return sign*(x+r*cos(a)), y, z+r*sin(a)
            def trim(i):
                return ('tree','iron','bronze','iron','grip','iron','bronze','iron')[i], 0, 1
            self.loft('iron', stem, 8 if self.small else 10, point, trim)

    def irons(self, foot, top, middle, half=(.084,.106), right=None):
        for sign, sole in [(1,foot), (-1,right or foot)]:
            x, y, z = sole
            w, h = half
            end = Vector((x-.018, y+.149, z+.045))
            # The wide leather fender narrows as it turns into the billet.
            def flap(u, v, depth):
                a = 2*u-1
                p = Vector(top).lerp(Vector(middle), v).lerp(Vector(middle).lerp(end, v), v)
                width = (.095+.045*sin(pi*v)-.065*v)*(1-.19*(2*v-1)**6)
                return (sign*(p.x-depth*v-.008*a*a), p.y-(1-v)*(.03*a*a+depth), p.z+width*a)
            self.panel('fender', flap, 4 if self.small else 6, 7 if self.small else 9, .025)

            def stud(row, a):
                t,r = row
                p = Vector(flap(.5,.45,0))
                tangent = (Vector(flap(.5,.46,0))-p).normalized()
                normal = Vector((-tangent.y, tangent.x, 0)).normalized()*sign
                return p+t*normal+r*(cos(a)*tangent+sin(a)*normal.cross(tangent))
            self.loft('bronze', [(-.012,.025), (.008,.025), (.012,.017), (.016,.011)],
                      8, stud, lambda i: ('iron' if i == 1 else 'bronze', 0, 1))

            # Keep the whole contact rectangle flat, including all four corners.
            def tread(row, a):
                offset, size = row
                dx, dz = round(cos(a+pi/4)*1.414), round(sin(a+pi/4)*1.414)
                return (sign*(x+dx*w*size), y+offset, z+dz*h*size)
            self.loft('sole', [(-.028,.90),(-.019,1.04),(0,1.)], 4, tread,
                      lambda i: ('bronze' if i == 0 else 'iron',0,1))

            def arch(row, a):
                dx,dy,dz,t,r = row
                return (sign*(x+dx*w+r*cos(a)*cos(radians(t))),
                        y+dy-r*cos(a)*sin(radians(t)), z+dz+1.65*r*sin(a))
            rows = [(-.91,-.012,0,0,.014), (-1.09,.047,.012,0,.012),
                    (-1.01,.133,.031,23,.011), (-.66,.156,.046,72,.013),
                    (.66,.156,.046,108,.013), (1.01,.133,.031,157,.011),
                    (1.09,.047,.012,180,.012), (.91,-.012,0,180,.014)]
            self.loft('iron', rows, 6, arch, lambda i: ('bronze' if i in (2,4) else 'iron',0,1))
