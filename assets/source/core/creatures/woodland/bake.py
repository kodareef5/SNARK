"""Project the HY sculpt onto the fitted skin and preserve the relief of the coat in tangent space."""

from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import distance_transform_edt, gaussian_filter

from frame import HERE as SPECIES, ROOT, NAME, OUT as WORK, SIZE, place, ramp
HERE = SPECIES/'tex'
DOG = SPECIES.parent/'pitbull/tex'
sys.path[:0] = [str(SPECIES.parent), str(SPECIES.parent/'carbonemys/tex'), str(DOG)]
from paint import linear, srgb, to_image
from normal_mips import repair
from paint import Source
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, unit



class Placed(Source):
    def __init__(self):
        super().__init__(ROOT/f'assets/raw/generated/{NAME}.glb')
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


def coat(p, colour):
    x, y, z = p.T
    x = abs(x)
    light = colour.mean(1)
    weights = np.zeros((len(p), 6), 'f4')
    weights[:, 0] = 1

    def overlay(i, share):
        weights[:] *= 1-share[:, None]
        weights[:, i] += share

    grain = .022*np.sin(z*19+x*12+3*y) + .013*np.cos(z*45-14*x) + .009*np.sin(92*z+53*x+20*y)
    if NAME == 'dimetrodon':
        sail = ramp(.46, .65, y-grain)*ramp(.15, .091, x)*ramp(.68, .54, z)
        edge = ramp(.84, 1., y-grain+.38*(z+.2)**2)
        overlay(1, ramp(.27, .105, y-grain))
        overlay(2, sail)
        overlay(3, sail*np.maximum(edge, ramp(.38, .56, light)))
        overlay(4, ramp(-.67, -.98, z+grain))
        overlay(5, ramp(.5, .77, z+grain))
        fixed = ramp(.74, .82, z)*np.maximum(ramp(.46, .38, y), ramp(.14, .068, light))
    else:
        wolf = NAME == 'direwolf'
        shoulder, muzzle, mid = (.60, 1.28, 1.00) if wolf else (.31, 1.64, 1.46)
        raised = (y-grain)/mid
        mantle = ramp(1.02, 1.36, raised+.17*x/mid)
        front = ramp(-.68, -.19, z-shoulder+grain-.24*(raised-1.1))
        overlay(1, ramp(.71, .37, raised))
        overlay(2, mantle*front)
        overlay(3, ramp(.42, .68, raised)*ramp(.98, .72, raised+.21*x)*ramp(.45, .10, abs(z)-shoulder))
        overlay(5, np.maximum(mantle*(1-front), ramp(-.82, -1.11, (z+grain)/mid)))
        overlay(4, ramp(-.16, .13, z-muzzle+grain+.13*(1.28-raised)))
        detail = np.maximum(ramp(.162, .074, light), ramp(.51, .67, light))
        fixed = ramp(-.22, .04, z-muzzle)*np.maximum(detail, ramp(1.16, 1.01, y/mid))
    return weights*(ramp(.027, .089, y)*(1-fixed))[:, None]


def zones(base, uv, position, triangles):
    size = SIZE//2
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, triangles[face[valid]], np.column_stack([1-w.sum(1), w]))
    colour = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')/255
    weights = np.zeros((size, size, 6), 'f4')
    weights[valid] = coat(p, colour[valid])
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    weights[~valid] = weights[tuple(nearest[:, ~valid])]
    for suffix, start in [('mask', 0), ('mask2', 3)]:
        picture(weights[:, :, start:start+3]).save(HERE/f'{NAME}_{suffix}.png')

    # Blend the exposure in model space so neither chart edges nor dye borders split the coat.
    light = linear(colour[valid]).mean(1)
    gains = [.12/max(.013, np.median(light[weights[valid, i] > .5])) for i in range(6)]
    exposure = np.exp(np.einsum("ijk,k->ij", weights, np.log(gains)))
    def enlarge(a):
        return np.asarray(Image.fromarray(a.astype('f4')).resize(base.size, Image.Resampling.BILINEAR))[:, :, None]
    rgb = linear(np.asarray(base, 'f4')/255)
    rgb += (rgb.mean(2, keepdims=True)-rgb)*(.9*enlarge(weights.sum(2)))
    to_image(srgb(rgb*enlarge(exposure))).save(HERE/f'{NAME}_base.png')


def layers(uv, position, triangles, base):
    size = SIZE//2
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, triangles[face[valid]], np.column_stack([1-w.sum(1), w]))
    x, y, z = p.T
    scale = {'direbear': 1.43, 'direwolf': 1., 'dimetrodon': .49}[NAME]
    y, z = y/scale*.35, z/scale*.35
    colour = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')[valid]/255
    fresh = np.zeros(len(p))
    for side, height, centre, scale, stage in ((1, .35, .16, .087, 1), (-1, .36, .031, .122, 2),
                                               (1, .41, .04, .087, 3), (-1, .423, .394, .067, 1)):
        u = (z-centre)/scale
        v = y-height-.36*side*(z-centre)-.006*np.sin(4*u)
        for off in (.0, .012):
            trail = np.exp(-u**4-((v-off)/.005)**2)*(x*side > .065*scale)
            fresh = np.maximum(fresh, np.where(trail > .12, (1-.29*(stage-1))*(.64+.36*trail), 0))
    blood = colour*[.4, .04, .02]+[.23, .025, .018]
    mottle = np.sin(54*z+2*np.sin(32*y))*np.sin(51*y+36*x)+.15*np.sin(165*x+102*z)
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
        picture(layer).save(HERE/f'{NAME}_{name}.png', pnginfo=tag)


def bake():
    WORK.mkdir(parents=True, exist_ok=True)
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
        lifted = np.column_stack([dot(t, relief), dot(b, relief), dot(n, relief)])
        lifted[:, 2] = .41 + np.maximum(.26, lifted[:, 2])
        base[at] = rgb
        bump[at] = unit(lifted)
        rough[at] = np.clip(orm[:, 1], .24, .95)
    print(f'Coverage {valid.mean():.2%}, nearest face fallback {high.fallback/high.samples:.2%}')
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    for image in (base, rough, bump):
        image[~valid] = image[tuple(nearest[:, ~valid])]
    rgb = picture(.8*gaussian_filter(base, (.52, .52, 0))+.2*base)
    zones(rgb, uv, attr['POSITION'], tri)
    bump = unit(.82*gaussian_filter(bump, (.68, .68, 0))+.18*bump)
    Image.fromarray(repair(picture(bump*.5+.5))).save(HERE/f'{NAME}_normal.png')
    small = (SIZE//2, SIZE//2)
    picture(np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], 2)).resize(
        small, Image.Resampling.BOX).save(HERE/f'{NAME}_packed.png')
    layers(uv, attr['POSITION'], tri, rgb)


if __name__ == '__main__':
    bake()
