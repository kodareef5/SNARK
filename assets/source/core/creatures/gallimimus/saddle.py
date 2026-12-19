"""One continuous underlay and three scalloped saddletrees on a single back."""
import json
from math import cos, sin
from rig import HERE
from trail_tack import Trail


def tack():
    riders = json.loads((HERE/'riders.json').read_text())
    s = Trail('gallimimus_body', 'chest', 'tack', riders[0]['seat'], 2.382, light=True)

    def pad(u, v, depth):
        a, b = 2*u-1, 2*v-1
        z = .139+1.097*a*(1-.117*b**6)
        arc = b*(1.32-.29*a**6+.087*cos(7*a))
        return s.cast(z, arc, .024-depth)

    s.panel('quilt', pad, 16, 10, .031)
    s.belt(.699, .096, 1.093, -.034)
    for place in riders:
        _, y, z = place['seat']
        rear = place['prefix'] == 'rear_'

        def bed(u, v, depth):
            a, b = 2*u-1, 2*v-1
            angle = b*(1.163-.303*a**6)
            p = s.cast(z+.365*a*(1-.13*b**4), angle, .054-depth)
            # Roll the raised back of the cantle into the skirt at the edge of each seat.
            back = max(0, a if rear else -a)
            edge = min(1., (a/.998)**8 + (b/.768)**4)
            h = y+.049*a*a+.054*back**4-.058*b*b-depth
            p.y += (h-p.y)*(1-edge)
            return p

        s.panel('skirt', bed, 8, 8, .042)
        start = len(s.points)
        gx, gy, gz = place['grip']
        x, drop, ahead = place['sole']
        s.bow((gx, y+gy, z+gz), y-(.121 if rear else .074), .018, (-.069, .075))
        s.irons((x, y+drop, z+ahead), (.109, y-.014, z+.074),
                (x+.024, y-.104, z+ahead-.057))
        if rear:
            for point in s.points[start:]:
                point.x = -point.x
                point.y = -2*z-point.y
    s.finish()
