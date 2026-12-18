"""A forest canvas field kit with a stitched ivory cross and brass trim."""
from pathlib import Path
import sys
import numpy as np
from scipy.ndimage import gaussian_filter

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1])]
from tack import CUT, SIZE
from PIL import Image
from castoroides.tex import tack_maps as leather

leather.COLORS.update({
    'quilt': (33, 83, 68), 'pocket': (42, 76, 61),
    'seat': (119, 55, 36), 'tongue': (122, 57, 26), 'fender': (93, 40, 23),
    'bronze': (222, 162, 80), 'linen': (214, 193, 148), 'bottle': (34, 142, 105),
})
cut = leather.pattern


def field_kit(name, w, h, rng):
    if name != 'flap':
        base, normal, packed = cut(name, w, h, rng)
        if name == 'bottle':
            packed[..., 1] = 43
            packed[..., 2] = 65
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
    rng = np.random.default_rng(2865)
    maps = {name: np.zeros((SIZE, SIZE, 3), 'u1') for name in ('base', 'normal', 'packed')}
    for key, (x, y, w, h) in CUT.items():
        for dest, tile in zip(maps.values(), field_kit(key, w, h, rng)):
            dest[y:y+h, x:x+w] = np.rint(tile).clip(0, 255)
    for key, data in maps.items():
        target = HERE/f'tack_{key}.png'
        tmp = target.with_suffix('.tmp.png')
        Image.fromarray(leather.repair(data) if key == 'normal' else data).save(tmp)
        tmp.replace(target)
