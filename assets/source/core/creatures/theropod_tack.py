"""Emboss the field saddle's leather and metal with a compass, claw marks or a feather crest."""
import numpy as np
from scipy.ndimage import gaussian_filter

from castoroides.tex import tack_maps as leather


def make(folder):
    river = folder.parent.name == 'baryonyx'
    carno = folder.parent.name == 'carno'
    hunt = folder.parent.name == 'allosaur'
    leather.HERE = folder
    leather.COLORS.update({
        'quilt': (24, 91, 92) if river else (126, 29, 40),
        'tree': (57, 35, 26), 'skirt': (97, 54, 29) if river else (59, 41, 38),
        'seat': (134, 66, 32) if river else (122, 49, 35),
        'bronze': (215, 153, 74) if river else (219, 166, 84),
        'pocket': (33, 96, 93) if river else (139, 28, 37),
        'flap': (29, 68, 67) if river else (115, 29, 31),
        'iron': (49, 74, 73) if river else (69, 70, 83),
    })
    if hunt:
        leather.COLORS.update({
            'quilt': (35, 81, 61), 'tree': (61, 30, 21), 'skirt': (103, 50, 23),
            'seat': (145, 67, 34), 'fender': (118, 52, 29), 'bronze': (215, 145, 69),
            'pocket': (84, 43, 29), 'flap': (31, 69, 54), 'iron': (45, 53, 51),
        })
    if carno:
        leather.COLORS.update({
            'quilt': (35, 56, 76), 'tree': (60, 29, 20), 'skirt': (97, 56, 42),
            'seat': (130, 62, 35), 'fender': (115, 52, 31), 'bronze': (217, 168, 95),
            'iron': (51, 62, 67),
        })
    cut = leather.pattern

    def emboss(name, w, h, rng):
        base, normal, packed = cut(name, w, h, rng)
        if name not in ('flap', 'pocket', 'skirt'):
            return base, normal, packed
        y, x = np.mgrid[:h, :w]
        dx, dy = (x-w*.5)/(w*.5-7), (y-h*.5)/(h*.5-7)
        r, a = np.hypot(dx, dy), np.arctan2(dx, -dy)
        if name == 'skirt' and carno:
            # A tooled border frames the mirrored panels on either side of the tree.
            d = np.minimum(w/2-abs(x-w/2), h/2-abs(y-h/2))
            border = np.minimum(abs(d-26)-1.6, abs(d-32)-.78)
            line = np.where(d == w/2-abs(x-w/2), y, x)
            dots = np.hypot((line+4)%8-4, d-21)-1.12
            u = (x-131)/69
            v = (abs(y-h/2)-108)/31
            # The horn tapers away from the socket in a long, rising arc.
            tip = (abs(u)-.09)/.85
            curve = v+.34-.32*np.sin(3.3*tip)-.75*tip**4
            horn = np.maximum.reduce([abs(curve)-.17*(1-tip), -tip, tip-1])
            mark = np.minimum(horn, abs(abs(u)+.35*abs(v+.42)-.125)-.034)
            shape = np.minimum(np.minimum(border, dots), np.maximum(40-d, mark*38))*1.1
        elif name == 'flap':
            if hunt:
                # Three curved, tapered cuts inside a broken sun ring.
                shape = np.maximum(abs(r-.68)-.028, .31-abs(dx+.39*dy))
                for i in (-1, 0, 1):
                    z = dx-.26*i+.27*dy-.14*dy*dy
                    mark = np.maximum(abs(z)-.089*(.83-dy), abs(dy+.108*i)-.68+.165*abs(i))
                    shape = np.minimum(shape, mark)
                shape *= 54
            elif river:
                needles = np.maximum(0, np.cos(8*a))**6
                marks = np.cos(a*48)**8
                edge = np.maximum(.68-r, r-.83)
                shape = np.minimum(18*edge+2.1*(1-marks), 12*(r-.14-.53*needles))
                shape = np.minimum(shape, 36*abs(r-.9)-1.2)
            else:
                # Three feather shafts meet at the base of the crest.
                shaft = abs(dx)-.036
                wing = abs(abs(dx)-.58+.53*(dy+.53))-.055
                barbs = abs((dy+.63-.84*abs(dx))%.266-.133)-.079
                feather = np.maximum.reduce([barbs, abs(dx)-.54+.27*dy, .048-abs(dx)])
                shape = 39*np.maximum(np.minimum.reduce([shaft, wing, feather]), abs(dy)-.74+.33*abs(dx))
        elif name == 'skirt':
            # Keep the seat smooth and run the wave along the skirt's hem.
            d = np.minimum(w/2-abs(x-w/2), h/2-abs(y-h/2))
            shape = 1.2*abs(d-35-2.3*np.cos(.19*x+.25*y))-.95
        else:
            u, v = x/22, y/17
            outer = np.minimum(w/2-abs(x-w/2), h/2-abs(y-h/2))
            scallop = (v-np.cos(u*np.pi)*.37)%1.6
            shape = np.maximum(21-outer, 13*abs(scallop-.8)-1.05)
        trim = np.clip(1-shape, 0, 1)
        shade = 1-.38*np.exp(-((shape-1.8)/1.9)**2)
        grain = (.56+.44*base[..., 0]/leather.COLORS[name][0])*shade
        gold = np.array([251, 192, 93]) if name == 'flap' else np.array([181, 119, 52])
        if name == 'skirt' and carno:
            gold = np.array([229, 168, 82])
        opacity = trim[..., None]*(.98 if name == 'flap' else .83 if carno else .43)
        base = base*shade[..., None]*(1-opacity)+grain[..., None]*gold*opacity
        packed[..., 1] -= trim*34
        packed[..., 2] += trim*(140 if name == 'flap' else 48)
        gy, gx = np.gradient(gaussian_filter(.95*trim+shade, .96))
        n = normal/127.5-1
        n[..., 0] -= gx
        n[..., 1] += gy
        return base, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), packed

    leather.pattern = emboss
    leather.make(fitted=True, trim=() if carno else ('flap',))
