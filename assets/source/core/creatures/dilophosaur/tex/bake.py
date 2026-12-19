"""Project the HY sculpt onto the fitted skin and preserve the relief of the scales in tangent space."""

from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import distance_transform_edt, gaussian_filter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
WORK = ROOT/'var/dilophosaur'
DOG = HERE.parents[1]/'pitbull/tex'
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]), str(HERE.parents[1]/'carbonemys/tex'), str(DOG)]
from colour_zones import zones
from frame import place, ramp
from normal_mips import repair
from paint import Source
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, unit

SIZE = 1024


class Placed(Source):
    def __init__(self):
        super().__init__(ROOT/'assets/raw/generated/dilophosaur.glb')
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


def regions(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    frill = (abs(x) > .077) & (z > .591) & (z < .864) & (y > .546)
    labels = np.zeros(len(p), 'u1')
    labels[(g < .291) & (y > .467)] = 1
    labels[(b > .346) & (r > .56) & (g > .51)] = 2
    labels[frill] = 3
    labels[frill & (g > .344) & (r > .47)] = 4
    labels[(z > .674) & ~frill & (y > .897) & (r > 1.53*g)] = 5
    # The eyes, teeth, mouth, claws and black eyespots keep the sculpt's colours.
    labels[((z > .806) & (y < .897) & ~frill) | ((y < .094) & (r < .45)) |
           (frill & (r < .32)) | ((z > .49) & (y < .398))] = 6
    return labels


def layers(uv, position, triangles, base):
    size = SIZE//2
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, triangles[face[valid]], np.column_stack([1-w.sum(1), w]))
    x, y, z = p.T
    colour = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')[valid]/255
    fresh = np.zeros(len(p))
    for side, height, centre, scale, stage in ((1, .669, .193, .19, 1), (-1, .573, .07, .153, 2),
                                               (1, .511, .049, .116, 3), (-1, .658, -.239, .128, 1)):
        u = (z-centre)/scale
        v = y-height-.36*side*(z-centre)-.006*np.sin(4*u)
        for off in (.0, .022):
            trail = np.exp(-u**4-((v-off)/.009)**2)*(x*side > .063)*(abs(x) < .206)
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
        picture(layer).save(HERE/f'dilophosaur_{name}.png', pnginfo=tag)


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
    zones(HERE, rgb, uv, attr['POSITION'], tri, regions)
    bump = unit(.82*gaussian_filter(bump, (.68, .68, 0))+.18*bump)
    Image.fromarray(repair(picture(bump*.5+.5))).save(HERE/'dilophosaur_normal.png')
    small = (SIZE//2, SIZE//2)
    picture(np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], 2)).resize(
        small, Image.Resampling.BOX).save(HERE/'dilophosaur_packed.png')
    layers(uv, attr['POSITION'], tri, rgb)


if __name__ == '__main__':
    bake()
