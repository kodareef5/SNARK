"""Oak boards, stamped harness leather and polished gunmetal share one atlas."""
from pathlib import Path
import sys

import numpy as np
from scipy.ndimage import gaussian_filter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from castoroides.tex import tack_maps as leather

leather.COLORS.update({
    'quilt': (40, 61, 64), 'skirt': (103, 55, 28), 'seat': (105, 55, 31),
    'bronze': (179, 131, 65), 'iron': (58, 60, 57), 'fender': (96, 42, 22),
    'girth': (70, 41, 30), 'tree': (72, 38, 27),
})
cut = leather.pattern


def tooling(w, h, rng):
    base, normal, packed = cut('skirt', w, h, rng)
    y, x = np.mgrid[:h, :w]
    inset = np.minimum(np.minimum(y, h-y), np.minimum(x, w-x))
    edge = np.exp(-((inset-33)/1.5)**2)+.65*np.exp(-((inset-28)/1.1)**2)
    # Brass rivets follow the girths. A split feather is pressed along the border.
    dy = np.minimum(y, h-y)
    stud = np.hypot(np.minimum(abs(x-88), abs(x-184)), (dy-51)*1.62)
    head = np.clip(7-stud, 0, 1)
    rgb = (1+.25*np.cos(.48*stud))[..., None]*[191, 141, 75]
    base = base*(1-head[..., None])+rgb*head[..., None]
    vein = abs((x-164)%37-18.5)+.81*abs(dy-51)
    motif = np.exp(-((vein-12)/2.1)**2)*np.clip((x-198)/21, 0, 1)*np.clip((463-x)/12, 0, 1)
    relief = .96*head-.65*edge-.89*motif-.9*np.exp(-((stud-8)/1.6)**2)
    base *= (1+.24*edge-.34*motif-.61*np.exp(-((stud-8)/1.75)**2))[..., None]
    gy, gx = np.gradient(gaussian_filter(relief, .78))
    n = normal/127.5-1
    n[..., 0] -= gx
    n[..., 1] += gy
    packed[..., 2] += 203*head
    packed[..., 1] -= 61*head
    return base, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), packed


def timber(name, w, h, rng):
    if name == 'skirt':
        return tooling(w, h, rng)
    if name not in ('pocket', 'flap'):
        return cut(name, w, h, rng)
    y, x = np.mgrid[:h, :w]
    def noise(scale):
        a = gaussian_filter(rng.standard_normal(x.shape), scale)
        return a/a.std()
    pore, line, wear = noise(.55), noise((.66, 19)), noise((6, 29))
    rings = y*.75+2*np.sin(.018*x+.06*y)+.46*wear+.22*line
    burl = np.zeros_like(rings)
    for cx, cy in [(47, 106), (135, 189), (182, 25)]:
        r = np.hypot((x-cx)*.26, y-cy)
        rings += np.sign(y-cy)*4*np.exp(-(r/9)**2)
        burl += np.exp(-(r/4)**2)+.35*np.exp(-((r-6)/1.5)**2)
    late = np.maximum(0, np.cos(rings))**6
    value = 1+.054*pore+.074*line+.072*wear-.13*late-.4*burl
    color = [149, 100, 59] if name == 'pocket' else [114, 70, 40]
    relief = .037*pore+.074*line-.12*late-.35*burl
    dv, du = np.gradient(relief)
    n = np.stack([-du, dv, np.ones_like(x)], 2)
    packed = np.stack([.97-.19*burl, .58+.07*wear-.05*line, np.zeros_like(x)], 2)
    return value[..., None]*color, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), 255*packed


if __name__ == '__main__':
    leather.HERE = HERE
    leather.pattern = timber
    leather.make()
