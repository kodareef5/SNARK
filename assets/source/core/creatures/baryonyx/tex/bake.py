"""Project the HY sculpt onto the fitted skin and preserve the relief of the skin in tangent space."""

from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import distance_transform_edt, gaussian_filter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
DOG = HERE.parents[1]/'pitbull/tex'
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'carbonemys/tex'), str(DOG)]
from frame import ramp
from normal_mips import repair
from paint import Source, linear, srgb
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, sample, unit

SIZE = 2048
PALETTE = np.array([(255, 0, 0), (0, 255, 0), (0, 0, 255), (0, 255, 255),
                    (255, 0, 255), (255, 255, 0), (0, 0, 0)], 'u1')


class Placed(Source):
    def __init__(self, species, place):
        super().__init__(ROOT/'assets/raw/generated'/(species+'.glb'))
        self.ids = self.doc['meshes'][0]['primitives'][0]['attributes']
        points = super().accessor(self.ids['POSITION']).astype('f8')
        self.pos = place(points)
        self.axes = np.sign(np.diag(place(np.eye(3)) - place(np.zeros((1, 3)))))

    def accessor(self, i):
        if i == self.ids['POSITION']:
            return np.ascontiguousarray(self.pos, 'f4')
        if i == self.ids['NORMAL']:
            return (super().accessor(i)*self.axes).astype('f4')
        return super().accessor(i)


def sculpt(species, place):
    work = ROOT/'var'/species
    high = Sculpt(Placed(species, place))
    tri, attr = high.tri, high.attr
    src, dst = work/'tangents.npz', work/'frame.npy'
    np.savez(src, pos=attr['POSITION'], normal=attr['NORMAL'], tri=tri, uv=attr['TEXCOORD_0'])
    subprocess.run(['blender', '-b', '--factory-startup', '--python-exit-code', '1', '--python',
                    str(DOG/'sculpt_tangents.py'), '--', str(src), str(dst)], check=True)
    high.attr = {k: values[tri.ravel()] for k, values in attr.items()}
    high.attr['TANGENT'] = np.load(dst).reshape(-1, 4)
    high.tri = np.arange(tri.size, dtype='i4').reshape(-1, 3)
    return high


def region(p, colour):
    x, y, z = p.T
    x = abs(x)
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    labels[z > 2.1] = 5
    labels[(r > 1.29*g) & (g > 1.43*b)] = 1
    labels[(g > .47) & (r > .54) & (b > .28)] = 2
    ridge = np.interp(z, [-4.9, -2, -.1, .68, 1.5, 2.38, 3.69],
                      [1.74, 1.96, 2.37, 2.43, 2.27, 2.69, 2.35])
    labels[(x < .09) & (y > ridge)] = 3
    hand = (z > 1.56) & (y < 1.35)
    labels[hand | (y < .30)] = 4
    claw = (hand | (y < .18)) & (r > 1.23*g) & (g < .37)
    eye = ((z-2.73)/.087)**2+((y-2.65)/.063)**2 < 1
    mouth = (z > 2.55) & (y < 2.56) & ((b > .82*g) | (r > 1.58*g) | (g > .70))
    labels[eye | mouth | claw] = 6
    return labels


def layers(folder, uv, position, triangles, base, wounds):
    size = SIZE//2
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, triangles[face[valid]], np.column_stack([1-w.sum(1), w]))
    x, y, z = p.T
    colour = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')[valid]/255
    fresh = np.zeros(len(p))
    for side, height, centre, scale, stage in wounds:
        u = (z-centre)/scale
        v = y-height-.32*side*(z-centre)-.012*np.sin(4*u)
        for off in (.0, .042, .08):
            trail = np.exp(-u**4-((v-off)/.013)**2)*(x*side > .14)
            fresh = np.maximum(fresh, np.where(trail > .12, (1-.29*(stage-1))*(.64+.36*trail), 0))
    blood = colour*[.4, .04, .02]+[.23, .025, .018]
    mottle = np.sin(14*z+2*np.sin(8*y))*np.sin(12*y+4*x)+.15*np.sin(60*x+18*z)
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
        picture(layer).save(folder/f'{folder.parent.name}_{name}.png', pnginfo=tag)


def bake(folder, place, region, colours, gain, wounds, feather=None):
    species = folder.parent.name
    high = sculpt(species, place)
    low = Source(folder.parent/'body.glb')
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
    mask = np.zeros((SIZE, SIZE), 'u1')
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
        mask[at] = region(p, rgb)
    print(f'Coverage {valid.mean():.2%}, nearest face fallback {high.fallback/high.samples:.2%}')
    votes = np.stack([gaussian_filter(((mask == k) & valid).astype('f4'), 2.) for k in range(7)])
    mask = votes.argmax(0).astype('u1')
    del votes
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    edge = tuple(nearest[:, ~valid])
    for image in (base, rough, bump, mask):
        image[~valid] = image[edge]
    palette = linear(np.array(colours, 'f4')/255)
    lin = linear((.8*gaussian_filter(base, (.86, .86, 0))+.2*base)[valid])
    dye = mask[valid]
    mask = mask[::2, ::2]
    print('Texels in each region', np.bincount(dye))
    # Keep the original hue and markings at the borders where two regions meet.
    gain = np.array(gain + [1.], 'f4')
    field = np.zeros_like(rough)
    field[valid] = gain[dye]
    local = gaussian_filter(field, 16.)[valid]/gaussian_filter(valid.astype('f4'), 16.)[valid]
    if feather:
        tint = feather(folder, mask, palette, attr['POSITION'], tri, uv, raster, interp)
    else:
        tint = np.vstack((palette, [.11]*3)).astype('f4')[mask]
        Image.fromarray(PALETTE[mask]).save(folder/f'{species}_mask.png')
    # The packed top mip averages each pair of rows and columns into 512px masks.
    tint = tint.reshape(SIZE//4, 2, SIZE//4, 2, 3).mean((1, 3))
    coords = (np.column_stack(np.nonzero(valid)[::-1]).astype('f4')+.5)/SIZE
    lin *= .11*local[:, None]/sample(tint, coords)
    base[valid] = srgb(lin)
    base[~valid] = base[edge]
    rgb = picture(base)
    rgb.save(folder/f'{species}_base.png')
    bump = unit(.82*gaussian_filter(bump, (.89, .89, 0))+.18*bump)
    Image.fromarray(repair(picture(bump*.5+.5))).save(folder/f'{species}_normal.png')
    small = (SIZE//2, SIZE//2)
    picture(np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], 2)).resize(
        small, Image.Resampling.BOX).save(folder/f'{species}_packed.png')
    layers(folder, uv, attr['POSITION'], tri, rgb, wounds)


COLOURS = [[80, 89, 46], [158, 93, 28], [221, 198, 156], [95, 56, 17], [159, 113, 67], [93, 106, 57]]
GAIN = [1.24, 1.35, 1.13, 1.1, 1.18, 1.22]
WOUNDS = [(1, 1.83, .67, .35, 1), (-1, 1.75, .06, .34, 2),
          (1, 2.02, -.61, .29, 3), (-1, 1.99, 1.17, .28, 1)]


if __name__ == '__main__':
    from frame import place
    bake(HERE, place, region, COLOURS, GAIN, WOUNDS)
