"""Cut the skirt on the back itself and forge the irons around the rider contacts."""
import json
from math import cos, pi, radians, sin
from pathlib import Path
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from rig import B

sys.path.append(str(Path(__file__).resolve().parent/'castoroides'))
from castoroides.saddle import Leather


def skirt(s, hull, light, seat):
    _, sy, sz = seat
    axis = .84 if light else 1.47

    def surface(z, a, lift):
        d = Vector((sin(a), cos(a), 0))
        o = Vector((0, axis, z))
        return o+d*(hull.ray_cast(B(o), B(d))[3]+lift)

    def pattern(u, v, layer, depth):
        a = (2*u-1)*(1-.088*layer)
        b = (2*v-1)*(1-.117*layer)
        if light:
            # Cut the tail end up and forward to free the feathered hip.
            z = sz+.389*a*(1-.205*b**4)+.076*b*b
            angle = b*(1.19+.27*a-.34*a**4)
            lift = .021+.015*layer
        else:
            z = sz+.493*a*(1-.21*b**6)-.019*b*b
            angle = b*(1.267-.14*a-.32*a**6+.083*cos(4.5*a))
            lift = .038+.022*layer
        point = surface(z, angle, lift-depth)
        if layer:
            back, front = max(0, -a), max(0, a)
            rise = (.012*back+.091*front) if light else (.034*back+.119*front)
            roll = (.091 if light else .294)*b*b
            # Blend the shaped seat into its skirt before reaching the rolled edge.
            rim = (a/.87)**6+(b/(.7 if light else .57))**6
            t = min(1, max(0, 1-rim))
            point.y += t*t*(3-2*t)*(sy+rise-roll-depth-point.y)
        return point

    s.panel('quilt', lambda u, v, d: pattern(u, v, 0, d),
            8 if light else 10, 10 if light else 16, .029 if light else .048)
    s.panel('skirt', lambda u, v, d: pattern(u, v, 1, d),
            12 if light else 14, 12 if light else 18, .036 if light else .049)

    def girth(u, v, depth):
        a = .92+(2*pi-1.84)*v
        z = .208-.053*cos(a/2)**2 if light else -.296+.055*cos(a/2)**2
        width = (.074 if light else .124)*(1+.41*cos(a/2)**4)
        return surface(z+(u-.5)*width, a, (.016 if light else .026)-depth)
    s.panel('girth', girth, 1 if light else 2, 20 if light else 30, .025 if light else .039)


def pommel(s, rider, light, extension=0):
    gx, gy, gz = rider['grip']

    def fork(u, v, depth):
        a, b = 2*u-1, 2*v-1
        x = (gx+.049)*a*(1-.132*b**6)
        y = .046*a*a+.023*b*b
        return (x, gy-.1-y-depth, gz+.078*b+.04*(1-a*a))

    if light:
        s.panel('tree', fork, 8, 4, .074)
    # One bow joins the two handholds across the withers.
    edge = [(-.235-extension, -.032, .044, 0), (-.129, -.01, .034, 11), (-.107, -.005, .029, 8),
            (-.081, 0, .018, 0), (.08, 0, .018, 0), (.096, -.006, .021, 36),
            (.108, -.022, .019, 78), (.104, -.044, .016, 111),
            (.087, -.088, .016, 109)]

    def shape(row, a):
        x, y, z, r, tilt = row
        t = radians(tilt)
        return (x+r*cos(a)*cos(t), y+r*cos(a)*sin(t), z+1.12*r*sin(a))

    half = [(gx+x, gy+y, gz+.062*min(1, max(0, -x/.108)), r, tilt) for y, x, r, tilt in edge]
    bar = half+[(0, gy+.076, gz+.067, .018, 90)]
    bar.extend((-x,y,z,r,180-tilt) for x,y,z,r,tilt in reversed(half))

    def trim(i):
        i = min(i, len(bar)-2-i)
        if i in (3, 8):
            return 'grip', 0, 1
        if i in (1, 4, 7):
            return 'bronze', 0, 1
        return ('tree' if i == 0 else 'iron'), 0, 1
    s.loft('iron', bar, 8 if light else 12, shape, trim)


def stirrup(s, rider, light, sign, fender=None):
    x, y, z = rider['sole']
    _, sy, sz = rider['seat']
    # The fender folds over the shoulder and narrows into a billet at the iron.
    def panel(u, v, depth):
        a = 2*u-1
        if fender:
            side, height, ahead, width = fender(v)
        elif light:
            side = .131+.194*sin(v*pi*.642)-.004*v
            height = sy-.017-.497*v
            ahead = sz+.127+.18*v
            width = .096-.061*v+.028*sin(2*pi*v)*min(1, 2*(1-v))
        else:
            side = .142+.555*sin(v*pi*.415)
            height = sy+.012-.242*v**1.26
            ahead = sz+.209+.185*v
            width = .133-.084*v+.051*sin(pi*v)
        return (sign*(side-depth-.012*a*a), height-depth*(1-v)-.04*a*a*(1-v)**4,
                ahead+a*width*(1-.24*(2*v-1)**6))
    s.panel('fender', panel, 4 if light else 6, 7 if light else 10, .024 if light else .03)

    def concho(row, a):
        t, r = row
        px, py, pz = panel(.5, .318 if light else .463, 0)
        tilt = 1.033 if light else .374
        return (px+sign*(t*sin(tilt)+r*cos(a)*cos(tilt)), py+t*cos(tilt)-r*cos(a)*sin(tilt), pz+r*sin(a))
    radius = .021 if light else .031
    s.loft('bronze', [(-.022,radius), (.004,radius), (.008,radius*.72), (.012,radius*.44)],
           6 if light else 12, concho, lambda i: ('iron' if i == 1 else 'bronze', 0, 1))

    def tread(u, v, depth):
        a, b = 2*u-1, 2*v-1
        if fender:
            # Bring each turned corner back up to the sole plane.
            lip = .18*.023*abs(a*b)**6
            return (sign*(x+(.091-.014*b**6)*a), y-depth+lip, z+(.113-.016*a**6)*b)
        return (sign*(x+.09*a*(1-.14*b**6)), y-depth, z+.111*b*(1-.08*a**6))
    s.panel('sole', tread, 3 if light else 4, 2 if light else 4, .023, 'iron')

    def arch(row, a):
        dx, dy, dz, tilt, r = row
        t = radians(tilt)
        return (sign*(x+dx+r*cos(a)*cos(t)), y+dy-r*cos(a)*sin(t), z+dz+1.63*r*sin(a))

    rows = [(-.082,-.014,-.006,0,.018), (-.104,.052,.005,0,.012),
            (-.096,.146,.031,24,.011), (-.062,.18,.043,70,.014),
            (.055,.18,.043,105,.013), (.092,.147,.031,147,.011),
            (.104,.061,.007,180,.011), (.08,-.013,-.006,197,.017)]
    s.loft('iron', rows, 6, arch, lambda i: ('bronze' if i in (2, 4) else 'iron', 0, 1))


def make(folder):
    rider = json.loads((folder/'rider.json').read_text())
    light = folder.name == 'deinonychus'
    body = bpy.data.objects[folder.name+'_body'].data
    hull = BVHTree.FromPolygons([v.co for v in body.vertices], [p.vertices[:] for p in body.polygons])
    s = Leather('saddle', ['tack'])
    skirt(s, hull, light, rider['seat'])
    pommel(s, rider, light)
    for sign in (-1, 1):
        stirrup(s, rider, light, sign)
    s.done(folder.name)
