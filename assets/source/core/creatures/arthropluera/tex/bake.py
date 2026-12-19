"""Project the HY sculpt onto the fitted skin and preserve the relief of the plates in tangent space."""

from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import distance_transform_edt, gaussian_filter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
WORK = ROOT/'var/arthropluera'
DOG = HERE.parents[1]/'pitbull/tex'
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'carbonemys/tex'), str(DOG)]
from frame import place, ramp
from normal_mips import repair
from paint import Source, linear, srgb
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, unit

SIZE = 1024
PALETTE = np.array([(255, 0, 0), (0, 255, 0), (0, 0, 255), (0, 255, 255),
                    (255, 0, 255), (255, 255, 0), (0, 0, 0)], 'u1')


class Placed(Source):
    def __init__(self):
        super().__init__(ROOT/'assets/raw/generated/arthropluera.glb')
        self.ids = self.doc['meshes'][0]['primitives'][0]['attributes']
        points = super().accessor(self.ids['POSITION']).astype('f8')
        self.pos = place(points)

    def accessor(self, i):
        if i == self.ids['POSITION']:
            return np.ascontiguousarray(self.pos, 'f4')
        if i == self.ids['NORMAL']:
            return np.ascontiguousarray(unit(super().accessor(i)/[6,8.2,5.15]), 'f4')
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


def region(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    warm = r > g*1.4
    labels[warm] = 1
    labels[warm & ((y < .19) | (z > 2.54) | ((y < .29) & (abs(x)<.38)))] = 2
    labels[warm & (g > .34) & (r > .61)] = 3
    labels[(g > 1.22*r) & (g > b*.97)] = 4
    labels[(y < .055) | ((z > 2.54) & (b > r*.91))] = 6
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
    for side, height, centre, scale, stage in ((1,.42,.25,.12,1), (-1,.39,.9,.14,2),
                                               (1,.44,-2.52,.22,3), (-1,.34,2.45,.08,1)):
        u = (z-centre)/scale
        v = y-height-.32*side*(z-centre)-.012*np.sin(4*u)
        for off in (.0, .042, .08):
            trail = np.exp(-u**4-((v-off)/.009)**2)*(x*side > .14)
            fresh = np.maximum(fresh, np.where(trail > .12, (1-.29*(stage-1))*(.64+.36*trail), 0))
    blood = colour*[.36, .42, .015]+[.28, .38, .025]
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
        picture(layer).save(HERE/f'arthropluera_{name}.png', pnginfo=tag)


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
    mask = np.zeros((SIZE, SIZE), 'u1')
    ambient = np.zeros_like(rough)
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
        # The overhanging plates shade the leg roots and the seams along the belly.
        covered = ramp(.5, .19, p[:, 1]) * ramp(.48, .3, abs(p[:, 0]))
        ambient[at] = 1 - .31*covered - .12*ramp(.1, -.8, n[:, 1])
    print(f'Coverage {valid.mean():.2%}, nearest face fallback {high.fallback/high.samples:.2%}')
    votes = np.stack([gaussian_filter(((mask == k) & valid).astype('f4'), .78) for k in range(7)])
    mask = votes.argmax(0).astype('u1')
    del votes
    palette = linear(np.array([[70,67,62], [157,83,49], [128,65,39], [228,139,55],
                               [70,123,104], [98,98,98], [98,98,98]], 'f4')/255)
    lin = linear(base[valid])
    dye = mask[valid]
    print('Texels in each region', np.bincount(dye))
    # Keep the original hue and markings at the borders where two regions meet.
    gain = np.array([1.22, 1.16, 1.18, 1.11, 1.24, 1.11, 1.], 'f4')
    field = np.zeros_like(rough)
    field[valid] = gain[dye]
    local = gaussian_filter(field, 16.)[valid]/gaussian_filter(valid.astype('f4'), 16.)[valid]
    dyed = dye != 6
    lin[dyed] *= .11*local[dyed, None]/palette[dye[dyed]]
    grey = lin @ [.213, .715, .072]
    # Retain the sculpt's mottling without bringing the orange cast into the dyes.
    lin[dyed] = .48*lin[dyed] + .52*grey[dyed, None]
    base[valid] = srgb(lin)
    shell = (mask == 0) | (mask == 4)
    relief = np.clip(1 - bump[..., 2], 0, .5)
    metal = np.where(shell, .39 - .12*rough - .06*relief, .06)
    rough = np.where(shell, .23 + .15*rough + .08*relief, .33 + .35*rough)
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    for image in (base, rough, bump, mask, metal, ambient):
        image[~valid] = image[tuple(nearest[:, ~valid])]
    # The compound eyes share a patch with the membrane between the plates.
    if valid[-92:,-92:].any():
        raise ValueError('The eye patch overlaps the shell atlas')
    y, x = np.indices((92,92))-46
    r = np.hypot(x,y)/32
    wet = np.clip(1-r,0,1)
    cell = np.sin(.84*x)*np.sin(.77*y+.5*np.cos(.86*x))
    tile = np.s_[-92:,-92:]
    base[tile] = [.062,.055,.049] + wet[:,:,None]*([.032,.065,.068] + .055*cell[:,:,None])
    metal[tile] = 0
    ambient[tile] = .78 + .22*wet
    rough[tile] = .58-.40*ramp(1,.86,r)
    bump[tile] = unit(np.stack((-.11*cell*wet,.11*np.sin(.84*y)*wet,np.ones_like(y)),2))
    mask[tile] = 6
    rgb = picture(.8*gaussian_filter(base, (.55, .55, 0))+.2*base)
    rgb.save(HERE/'arthropluera_base.png')
    bump = unit(.82*gaussian_filter(bump, (.52, .52, 0))+.18*bump)
    Image.fromarray(repair(picture(bump*.5+.5))).save(HERE/'arthropluera_normal.png')
    small = (SIZE//2, SIZE//2)
    picture(np.stack([ambient, rough, metal], 2)).resize(
        small, Image.Resampling.BOX).save(HERE/'arthropluera_packed.png')
    Image.fromarray(PALETTE[mask[::2, ::2]]).save(HERE/'arthropluera_mask.png')
    layers(uv, attr['POSITION'], tri, rgb)


if __name__ == '__main__':
    bake()
