"""Drape two thin hides over the back and lay the irons out from each rider."""
import json
from math import cos, pi, sin

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from rig import B
from field_tack import Leather, pommel, stirrup

# Rib height, half length, sweep angle, rake and girth positions use metres and radians.
CUTS = {
    'castoroides': (.77, .47, 1.29, -.061, (.123,)),
    'daeodon': (1.61, .56, 1.453, -.045, (-.09,)),
    'baryonyx': (1.96, .512, 1.33, -.104, (.67,)),
    'yutyrannus': (2.55, .697, 1.22, -.126, (1.316,)),
    'allosaur': (2.08, .532, 1.37, -.086, (.785,)),
    'carno': (1.73, .486, 1.29, -.033, (.755,)),
    'ankylo': (1.095, .681, 1.23, -.022, (-.158, .226)),
    'basilisk': (.403, .482, 1.4, -.079, (-.358, .171)),
    'basilosaurus': (1.36, .78, 1.15, -.13, (.842, 1.59)),
}


def irons(s, rider, light=False):
    pommel(s, rider, False, .078 if light else 0)
    _, sy, sz = rider['seat']
    x, y, z = rider['sole']
    spread = min(1, max(0, (x-.51)/.25))

    def fender(v):
        # A straight billet hangs from a broad leather shoulder on the narrower mounts.
        bend = v+(.145-.137*spread)*sin(pi*v)
        side = .154+(x-.205)*bend
        start = .104 if light else .209
        rise = -.088 if light else -.012
        height = sy+rise+(y+.179-sy-rise)*v**(1.24+.16*spread)
        ahead = sz+start+(z-sz+.043-start)*(1-(1-v)**1.84)
        width = .109-.071*v+.023*sin(1.37*pi*v)*(1-v)
        return side, height, ahead, width

    for sign in (1, -1):
        stirrup(s, rider, light, sign, fender)


def hollow(point, depth, rider):
    # Ease the seat into the leather at a constant hip width across all sizes.
    _, sy, sz = rider['seat']
    dz = point.z-sz
    rim = (dz/.335)**4+(point.x/.282)**4
    t = min(1, max(0, 1-rim))
    rise = (.91 if dz > 0 else .54)*dz*dz
    target = sy+rise-.93*point.x*point.x-depth
    point.y += t*t*(3-2*t)*(target-point.y)
    return point


def make(folder, badge=None):
    name = folder.name
    rider = json.loads((folder/'rider.json').read_text())
    scale = rider.get('scale', 1)
    axis, span, arc, rake, stations = CUTS[name]
    body = bpy.data.objects[name+'_body'].data
    faces = [p.vertices[:] for p in body.polygons
             if name != 'basilisk' or body.vertices[p.vertices[0]].groups[0].group < 28]
    hull = BVHTree.FromPolygons([v.co*scale for v in body.vertices], faces)
    s = Leather('saddle', ['tack'])
    _, _, sz = rider['seat']
    wide = span > .6
    thick = .059 if name == 'yutyrannus' else .046 if wide else .033

    def surface(z, angle, lift):
        ray = Vector((sin(angle), cos(angle), 0))
        base = Vector((0, axis, z))

        def radius(a, dz):
            direction = (sin(a), cos(a), 0)
            return hull.ray_cast(B((0, axis, z+dz)), B(direction))[3]

        r = radius(angle, 0)
        # Bridge small gaps between feathers and scutes so the cut edge stays fair.
        if name == 'yutyrannus':
            nearby = sorted(radius(angle+i*.037, j*.048) for i in range(-2, 3) for j in range(-2, 3))
            r = sum(nearby[7:24])/17+.013
            # The centre quill sweeps back over the longer flank feathers.
            crest = max(0, 1-abs(angle)/.186)*min(1, max(0, (sz-z-.293)/.226))
            r += .118*crest
        elif name in ('ankylo', 'basilisk'):
            nearby = [radius(angle+t, dz) for t, dz in ((-.051, 0), (.051, 0), (0, -.035), (0, .035))]
            r = .3*r+.7*sorted([r, *nearby])[3]
        return base+ray*(r+lift)

    def cut(u, v, layer, depth):
        a = (2*u-1)*(1-.092*layer)
        b = (2*v-1)*(1-.104*layer)
        z = sz+span*a*(1-.186*b**6)+rake*b*b
        angle = b*(arc-.27*a**6-.111*a+.067*cos(4.2*a))
        lift = thick*(1+.73*layer)
        point = surface(z, angle, lift-depth)
        return hollow(point, depth+thick*.73*(1-layer), rider)

    for layer, piece in enumerate(('quilt', 'skirt')):
        s.panel(piece, lambda u, v, d: cut(u, v, layer, d),
                (10 if wide else 8)+2*layer, (16 if wide else 12)+2*layer, thick*1.26)

    for station in stations:
        def band(u, v, depth):
            a = .906+(2*pi-1.812)*v
            width = .091+.12*cos(a)**2 if name == 'ankylo' else .119+.067*cos(a/2)**4
            return surface(station+width*(u-.5), a, .72*thick-depth)
        s.panel('girth', band, 1 if len(stations) == 2 else 2, 24, thick)

    if badge:
        for sign in (-1, 1):
            badge(s, sign, cut)
    irons(s, rider)
    if scale != 1:
        for point in s.points:
            point /= scale
    s.done(name)


def escutcheon(s, sign, cut, piece='flap'):
    """Turn the tooled patch around the same curve as the backing."""
    def shield(u, v, depth):
        a, b = 2*u-1, 2*v-1
        x = .278+.155*a*(1-.22*b**4)
        y = .5+sign*(.348+.112*b*(1-.31*a*a))
        return cut(x, y, 1, depth-.036)
    s.panel(piece, shield, 6, 6, .049, 'bronze')
    return shield
