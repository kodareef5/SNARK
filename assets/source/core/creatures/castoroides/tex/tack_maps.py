"""Cut a single leather, cloth and metal atlas for the trail saddle."""
from pathlib import Path
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'pitbull/tex'), str(HERE.parents[1]/'carbonemys/tex')]
from normal_mips import repair
from tack import SIZE, CUT, BORDER

COLORS = {
    'quilt': (45, 75, 79), 'skirt': (93, 49, 31), 'seat': (127, 66, 38), 'fender': (117, 60, 32),
    'girth': (66, 40, 30), 'tongue': (76, 39, 24), 'pocket': (112, 62, 37), 'flap': (144, 79, 44),
    'welt': (52, 31, 23), 'tree': (72, 39, 26), 'bronze': (197, 144, 79), 'iron': (79, 66, 52),
    'grip': (66, 36, 26), 'sole': (45, 38, 35),
}


def bell(x, width):
    return np.exp(-np.square(x/width))


def pattern(name, w, h, rng):
    y, x = np.mgrid[:h, :w].astype('f4')+.5-BORDER
    w, h = w-2*BORDER, h-2*BORDER
    u, v = x/w, y/h
    dx, dy = np.minimum(x, w-x), np.minimum(y, h-y)
    d = np.minimum(dx, dy)
    along = np.where(dx < dy, y, x)
    def noise(size):
        grain = gaussian_filter(rng.standard_normal(x.shape), size)
        return grain/grain.std()

    freckles, oil, fold, scuff = noise(.56), noise(15), noise(4), noise((1, 11))
    value = 1+.045*freckles+.069*oil+.044*fold+.026*scuff
    base = value[..., None]*COLORS[name]
    relief = .085*freckles+.13*fold+.075*scuff
    ao = .97+.014*fold
    rough = .52+.046*freckles+.046*oil
    metal = np.zeros_like(x)

    def stain(color, amount):
        t = np.clip(amount, 0, 1)[..., None]
        base[:] = base*(1-t)+color*t

    if name in ('iron', 'bronze'):
        patina = np.clip((oil+.4*fold-.7)*.53, 0, .85)
        stain((59, 57, 37) if name == 'bronze' else (37, 30, 25), patina)
        rough = .385+.044*freckles+.036*scuff+.21*patina
        metal = .87-.28*patina
        relief = .037*freckles+.058*scuff
    elif name == 'quilt':
        # Stitched channels pinch the cloth down through the filling.
        warp = x+.68*fold
        cross = np.minimum(abs((warp+y+28) % 56-28), abs((warp-y+28) % 56-28))
        quilt = bell(cross, 4)*np.clip((d-18)/5, 0, 1)
        weave = np.sin(2.3*x)*np.cos(2.8*y)
        base *= (1-.38*quilt+.072*weave)[..., None]
        stain((179, 141, 84), .89*bell(d-16, 2.2)+.54*bell(d-22, 1.05))
        relief += -.92*quilt+.088*weave
        rough += .29
    elif name in ('sole', 'grip'):
        channel = abs((y+.32*x) % 13-6.5)
        rib = bell(channel, 1.77)
        relief -= .86*rib
        base *= (1-.54*rib)[..., None]
        rough += .09
    else:
        # The narrow valleys between pores catch dark wax.
        points = rng.uniform((-5, -5), (w+5, h*1.17+5), size=(int(w*h/17), 2))
        nearest = cKDTree(points).query(np.stack([x+.4*fold, y*1.17+.3*scuff], -1), k=2)[0]
        crease = bell(nearest[..., 1]-nearest[..., 0], .67)
        relief -= .2*crease
        base *= (1-.092*crease)[..., None]

    if name == 'seat':
        # The two welts divide a suede inlay from the rolled side panels.
        dx = 90+9*np.sin(v*5)-abs(x-w*.5)
        d = np.minimum(dx, dy)
        along = np.where(dx < dy, y, x)
        middle = np.clip(d/4, 0, 1)
        stain((76, 44, 30), .58*(1-middle))
        burnish = bell(u-.5, .126)*bell(v-.59, .22)
        base *= (1+.21*burnish)[..., None]
        rough += .095*middle-.22*burnish
        relief -= .67*bell(d-18, 2.2)
    if name in ('flap', 'pocket', 'fender', 'skirt', 'quilt', 'girth', 'tongue', 'seat', 'tree'):
        # The line of thread follows each cut, with a hole under every saddle stitch.
        seam = d-10
        phase = (along+.35*seam+.27*fold) % 9
        hole = bell(seam, 2)*bell(phase-4.5, 1.8)
        thread = bell(seam, 1.27)*np.clip(abs(phase-4.5)-.92, 0, 1)
        welt, cut = bell(d-3.7, 2.2), bell(d-7, 1.34)
        stain((200, 133, 71), (.39+.12*oil)*welt)
        base *= (1-.36*cut-.57*hole-.29*bell(d, 2.5))[..., None]
        stain((231, 191, 126), thread*.94)
        relief += .67*welt-.58*cut+.58*thread-.34*hole
        ao -= .22*cut+.17*hole

    if name in ('fender', 'flap'):
        # Blind-stamp a fan of willow leaves into the thick outer hide.
        for sign in (-1, 1):
            a = sign*(x-w*.5)-54
            b = y-h*(.40 if name == 'fender' else .695)
            r = np.hypot(a, b)
            theta = np.arctan2(b, a)
            tips = .5+.5*np.cos(10*theta)
            stamp = bell(r-26, 1.6)+bell(r-30, 1)+bell(r-6, 1.6)+bell(r-15, 6)*tips
            relief -= .81*stamp
            base *= (1-.36*stamp+.17*bell(r-23.7, 1.6))[..., None]
            ao -= .16*stamp
    # Contact shadows sit under the pocket lid, the brass fasteners and the tree.
    shade = np.zeros_like(x)
    if name == 'pocket':
        shade = np.maximum(np.clip((.64-v)*6, 0, 1), bell(u-.5, .158)*bell(v-.64, .22))
    elif name == 'fender':
        shade = np.maximum(bell(u-.5, .16)*bell(v-.18, .085), bell(v, .174))
    elif name == 'tongue':
        shade = bell(u-.5, .38)*bell(v-.624, .22)
    elif name == 'skirt':
        shade = np.maximum(bell(u-.25, .25)*bell(abs(2*v-1)-.74, .355), bell(v-.5, .34))
    elif name == 'welt':
        shade.fill(.61)
        rough += .17
    ao -= .36*shade
    base *= (1-.29*shade)[..., None]
    if name in ('skirt', 'quilt', 'girth'):
        contact = np.clip((d-12)/28, 0, 1)
        if name == 'girth':
            contact = bell(dy, 31)
        ao -= .30*contact
        base *= (1-.17*contact)[..., None]
    packed = np.stack([ao, rough, metal], -1)
    dv, du = np.gradient(gaussian_filter(relief, .62))
    normal = np.stack([-du, dv, np.ones_like(du)], -1)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    return base, 127.5*(1+normal), 255*packed


def make(fitted=False, prefix='tack', trim=()):
    rng = np.random.default_rng(2865)
    maps = {name: np.zeros((SIZE, SIZE, 3), 'u1') for name in ('base', 'normal', 'packed')}
    for key, (x, y, w, h) in CUT.items():
        # Smooth empty tiles compress better than leather grain outside the new pattern.
        if fitted and key in ('seat', 'pocket', 'flap', 'tongue') and key not in trim:
            maps['base'][y:y+h, x:x+w] = COLORS['skirt']
            maps['normal'][y:y+h, x:x+w] = (128, 128, 255)
            maps['packed'][y:y+h, x:x+w] = (255, 148, 0)
            continue
        tiles = pattern(key, w, h, rng)
        if fitted and key == 'skirt':
            sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
            from field_leather import tooling
            tiles = tooling(tiles, False, HERE.parent.name)
        for dest, tile in zip(maps.values(), tiles):
            dest[y:y+h, x:x+w] = np.rint(tile).clip(0, 255)
    for key, data in maps.items():
        if key == 'normal':
            data = repair(data)
        path = HERE/f'{prefix}_{key}.png'
        temp = path.with_suffix('.tmp.png')
        Image.fromarray(data).save(temp)
        temp.replace(path)


if __name__ == '__main__':
    make(fitted=True)
