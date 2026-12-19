"""Project the HY sculpt onto the fitted skin and preserve the folds of the hide in tangent space."""

from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import distance_transform_edt, gaussian_filter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
WORK = ROOT/'var/bronto'
DOG = HERE.parents[1]/'pitbull/tex'
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]), str(HERE.parents[1]/'carbonemys/tex'), str(DOG)]
from frame import place, ramp
from normal_mips import repair
from paint import Source, linear, srgb
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, unit

SIZE = 2048


class Placed(Source):
    def __init__(self):
        super().__init__(ROOT/'assets/raw/generated/bronto.glb')
        self.ids = self.doc['meshes'][0]['primitives'][0]['attributes']
        points = super().accessor(self.ids['POSITION']).astype('f8')
        self.pos = place(points)

    def accessor(self, i):
        if i == self.ids['POSITION']:
            return np.ascontiguousarray(self.pos, 'f4')
        return super().accessor(i)


def sculpt():
    high = Sculpt(Placed())
    tri, attr = high.tri, high.attr
    src, dst = WORK/'tangents.npz', WORK/'frame.npy'
    np.savez(src, pos=attr['POSITION'], normal=attr['NORMAL'], tri=tri, uv=attr['TEXCOORD_0'])
    subprocess.run(['blender', '-b', '--factory-startup', '--python-exit-code', '1', '--python',
                    str(DOG/'sculpt_tangents.py'), '--', str(src), str(dst)], check=True)
    high.attr = {k: values[tri.ravel()] for k, values in attr.items()}
    high.attr['TANGENT'] = np.load(dst).reshape(-1, 4)
    high.tri = np.arange(tri.size, dtype='i4').reshape(-1, 3)
    return high


def regions(p, colour, relief, rough):
    x, y, z = p.T
    r, g, _ = colour.T
    # Follow the taper of the throat and the tail across chart boundaries.
    stations = [-12.6, -9, -6, -4, -2, 0, 1.5, 2.4, 3, 3.56, 4, 5, 6, 7, 8, 9, 10, 10.57, 11.22]
    middle = np.interp(z, stations, [3.26, 3.54, 3.65, 3.78, 3.72, 3.38, 3.38, 3.54, 3.9,
                                   4.09, 4.21, 4.51, 4.81, 5.13, 5.47, 5.81, 6.09, 6.19, 6.12])
    depth = np.interp(z, stations, [.09, .2, .5, 1.1, 1.8, 1.75, 1.4, 1.25, .88,
                                  .74, .68, .58, .51, .44, .38, .34, .32, .37, .16])
    grain = .064*np.sin(5*z+2*x)+.26*(g-.4)
    height = (y-middle)/depth+grain
    belly = ramp(-.18, -.78, height)
    limb = ramp(.44, .89, abs(x))*ramp(1.12, .63, abs(abs(z)-2.3))
    legs = np.maximum(limb*ramp(3.47, 2.34, y+grain), ramp(1.91, 1.43, y))
    neck = ramp(2.1, 5.1, z+.43*height+grain)
    tail = ramp(-2.8, -5.5, z-.33*height+grain)
    stripe = ramp(.066, .141, r-g)*ramp(.62, .46, r)*ramp(-.36, .24, height)
    stripe *= ramp(10.74, 10.13, z)
    hide = (1-belly)*(1-stripe)
    weights = np.column_stack([hide*(1-neck-tail), belly, legs, hide*neck, hide*tail, stripe*(1-belly)])
    weights[:, [0, 1, 3, 4, 5]] *= (1-legs[:, None])

    # Keep the original scales under a single continuous exposure.
    rgb = linear(colour)
    light = rgb.mean(1, keepdims=True)
    skin = srgb((.92*light+.08*rgb)*(.93-.44*belly[:, None]+.31*stripe[:, None]))
    face = np.where((z > 10.25) & (y > 5.84))[0]
    if face.size:
        h, u = y[face], z[face]
        edge = np.where(h > 6.093-.04*(u-10.76), .045, .39)
        lip = ramp(10.71, 10.88, u)*ramp(.052, .012, abs(h-6.135+edge*(u-10.76)))
        skin[face] += (np.array([.32, .14, .115])-skin[face])*lip[:, None]
        weights[face] *= 1-lip[:, None]
        nostril = np.hypot((u-11.096)/.044, (h-6.285+.4*(u-11.096))/.021)
        skin[face] *= 1-.78*ramp(1.4, .54, nostril[:, None])
        a, b = (u-10.64)/.074, (h-6.319)/.061
        d = np.hypot(a*.91, b+.22*abs(a)**2)
        socket = ramp(1.38, .92, d)
        iris = ramp(.92, .74, d)*ramp(.39, .56, np.hypot(a-.08, b*1.13))
        glow = iris*(.64-.31*np.clip(b, -1, 1))*(1+.14*np.sin(22*np.arctan2(a,b)))
        eye = np.array([.075, .052, .034])+glow[:, None]*[.64, .38, .12]
        eye += .48*ramp(.24, .06, np.hypot(a-.32, b-.29))[:, None]
        lid = ramp(1.12, 1.44, d)*ramp(1.97, 1.44, d)
        skin[face] *= 1+.27*(lid*np.clip(b, -1, 1))[:, None]
        skin[face] += (eye-skin[face])*socket[:, None]
        weights[face] *= 1-socket[:, None]
        rough[face] += (.17-rough[face])*socket
        normal = unit(np.column_stack([np.sign(x[face]), b, a]))
        relief[face] += (normal-relief[face])*socket[:, None]
    return skin, weights


def pigments(mask):
    down = mask.reshape(SIZE//2, 2, SIZE//2, 2, 6).mean((1, 3))
    # Quantise cumulative weights so the two maps together never exceed full paint.
    encoded = np.diff(np.rint(np.cumsum(down, axis=2)*255), axis=2, prepend=0).astype('u1')
    Image.fromarray(encoded[:, :, :3]).save(HERE/'bronto_mask.png')
    Image.fromarray(encoded[:, :, 3:]).save(HERE/'bronto_mask2.png')


def layers(uv, position, triangles, base):
    size = SIZE//4
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, triangles[face[valid]], np.column_stack([1-w.sum(1), w]))
    x, y, z = p.T
    colour = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')[valid]/255
    fresh = np.zeros(len(p))
    cuts = [(1, 3.43, 2.55, .63, 1), (-1, 2.92, -.75, .78, 2),
            (1, 2.85, -2.43, .81, 3), (-1, 3.74, 1.05, .78, 1)]
    for side, height, centre, scale, stage in cuts:
        u = (z-centre)/scale
        v = y-height-.52*side*(z-centre)-.05*np.sin(3*u)
        for off in (0, .15, .29):
            trail = np.exp(-u**4-((v-off)/.056)**2)*(x*side > .35)
            fresh = np.maximum(fresh, np.where(trail > .12, (1-.29*(stage-1))*(.64+.36*trail), 0))
    blood = colour*[.27, .02, .04]+[.23, .01, .02]
    mottle = np.sin(6*z+2*np.sin(8*y))*np.sin(7*y+4*x)+.15*np.sin(19*x+22*z)
    old = (.46*colour+.54*colour.mean(1, keepdims=True))*[.84, .89, .75]
    old += .095*ramp(.2, .88, mottle[:, None])
    late = np.where(fresh > 0, 0, .5+.34*mottle)
    tag = PngImagePlugin.PngInfo()
    tag.add(b'sRGB', bytes([0]))
    for name, rgb, alpha in [('hurt', blood, fresh), ('decay', old, late)]:
        layer = np.zeros((size, size, 4), 'f4')
        layer[valid] = np.column_stack([rgb, alpha])
        layer[layer[..., 3] == 0] = 0
        padded(layer, valid, 4)
        picture(layer).save(HERE/f'bronto_{name}.png', pnginfo=tag)


def bake():
    WORK.mkdir(parents=True, exist_ok=True)
    subprocess.run([sys.executable, str(HERE/'tack_maps.py')], check=True)
    high = sculpt()
    low = Source(HERE.parent/'body.glb')
    prim = low.doc['meshes'][0]['primitives'][0]
    attr = {k: low.accessor(i) for k, i in prim['attributes'].items()}
    tri = low.accessor(prim['indices']).reshape(-1, 3)
    uv = attr['TEXCOORD_0'][tri]
    face, bary = raster(uv, SIZE)
    valid = face >= 0
    pix = np.flatnonzero(valid)
    base = np.zeros((SIZE, SIZE, 3), 'f4')
    masks = np.zeros((SIZE, SIZE, 6), 'f4')
    bump = np.zeros_like(base)
    rough = np.zeros((SIZE, SIZE), 'f4')
    for first in range(0, len(pix), 32768):
        at = np.unravel_index(pix[first:first+32768], valid.shape)
        f = tri[face[at]]
        w = np.column_stack([1-bary[at].sum(1), bary[at]])
        p = interp(attr['POSITION'], f, w)
        n = unit(interp(attr['NORMAL'], f, w))
        t4 = interp(attr['TANGENT'], f, w)
        t = unit(t4[:, :3]-n*dot(t4[:, :3], n)[:, None])
        b = np.cross(n, t)*np.sign(t4[:, 3:])
        rgb, orm, relief = high.read(p, n)
        base[at], masks[at] = regions(p, rgb, relief, orm[:, 1])
        lifted = np.column_stack([dot(t, relief), dot(b, relief), dot(n, relief)])
        lifted[:, 2] = .41 + np.maximum(.26, lifted[:, 2])
        bump[at] = unit(lifted)
        rough[at] = np.clip(orm[:, 1], .24, .95)
    print(f'Coverage {valid.mean():.2%}, nearest face fallback {high.fallback/high.samples:.2%}')
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    for image in (base, rough, bump, masks):
        image[~valid] = image[tuple(nearest[:, ~valid])]
    rgb = picture(.8*gaussian_filter(base, (.52, .52, 0))+.2*base)
    rgb.save(HERE/'bronto_base.png')
    pigments(masks)
    bump = unit(.82*gaussian_filter(bump, (.68, .68, 0))+.18*bump)
    Image.fromarray(repair(picture(bump*.5+.5))).save(HERE/'bronto_normal.png')
    small = (512, 512)
    picture(np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], 2)).resize(
        small, Image.Resampling.BOX).save(HERE/'bronto_packed.png')
    layers(uv, attr['POSITION'], tri, rgb)


if __name__ == '__main__':
    bake()
