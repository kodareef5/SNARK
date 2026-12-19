"""A forest canvas field kit with a stitched ivory cross and brass trim."""
from pathlib import Path
import sys
import numpy as np
from scipy.ndimage import gaussian_filter

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1])]
import tack
from castoroides.tex import tack_maps as leather

leather.COLORS.update({
    'quilt': (33, 83, 68), 'pocket': (42, 76, 61),
    'seat': (119, 55, 36), 'tongue': (122, 57, 26), 'fender': (93, 40, 23),
    'bronze': (222, 162, 80), 'linen': (214, 193, 148),
})
cut = leather.pattern


def field_kit(name, w, h, rng):
    if name != 'flap':
        base, normal, packed = cut(name, w, h, rng)
        if name == 'linen':
            y, x = np.mgrid[:h, :w]
            base *= (1+.066*np.sin(2*x)*np.cos(2.5*y)-.22*np.exp(-((x+y*.6)%36-18)**2/2))[..., None]
        return base, normal, packed
    base, normal, packed = cut('pocket', w, h, rng)
    y, x = np.mgrid[:h, :w]
    dx, dy = abs(x-w/2), abs(y-h*.67)
    d = np.maximum(np.minimum(dx, dy)-15, np.maximum(dx, dy)-45)
    r = np.hypot(dx, dy)
    weave = np.cos(2.1*x)*np.sin(2.6*y)
    seam = np.exp(-((d+3)/1.4)**2)*(.62+.38*np.cos((x+y)*1.35))
    rim = np.exp(-((r-54)/1.8)**2)
    cloth = np.clip(1-d, 0, 1)
    value = (base[..., 1]/76)**.5+.057*weave
    base = (1-cloth[..., None])*base*([.89,1.34,1.3])+cloth[..., None]*[244,233,189]
    base = base*(value-.36*seam)[..., None]+rim[..., None]*[158,110,35]
    relief = 1.56*cloth-.83*seam+.62*rim+.11*weave
    gy, gx = np.gradient(gaussian_filter(relief, .62))
    n = normal/127.5-1
    n[..., 0] -= gx
    n[..., 1] += gy
    packed[..., 1] += 45
    return base, 127.5*(1+n/np.linalg.norm(n, axis=2, keepdims=True)), packed


if __name__ == '__main__':
    leather.CUT = tack.CUT
    leather.HERE = HERE
    leather.pattern = field_kit
    leather.make(fitted=True, trim=('flap',))
