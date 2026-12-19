"""Project the HY sculpt onto the fitted skin and preserve the relief of the scales in tangent space."""

from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import distance_transform_edt, gaussian_filter

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
WORK = ROOT/'var/basilisk'
DOG = HERE.parents[1]/'pitbull/tex'
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'carbonemys/tex'), str(DOG)]
from frame import place, ramp
from normal_mips import repair
from paint import Source, linear, srgb
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, unit

SIZE = 2048
PALETTE = np.array([(255, 0, 0), (0, 255, 0), (0, 0, 255), (0, 255, 255),
                    (255, 0, 255), (255, 255, 0), (0, 0, 0)], 'u1')


class Placed(Source):
    def __init__(self):
        super().__init__(ROOT/'assets/raw/generated/basilisk.glb')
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


def region(p, colour):
    x, y, z = p.T
    x = abs(x)
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    taper = .12+.88*ramp(-15, -2, z)
    ripple = .02*np.sin(z*19) + .046*(r-.36)
    labels[(z > 2.4) & (x > .25)] = 1
    labels[(z > 2) & (y > .61+ripple)] = 2
    labels[(z < 2.15) & (y < .17*taper+ripple)] = 3
    labels[(z < 2.31) & (y > .24*taper) & (x < .13*taper+ripple)] = 4
    labels[(z > 2.22) & (x > .5+ripple) | ((z > 2.2) & (z < 3.36) & (y > .94+ripple)) | (z < -14.72)] = 5
    labels[(z > 3.18) & (y < .65) | ((z > 3.22) & (x > .21))] = 6
    return labels


def iris(p, rgb, orm):
    x, y, z = p.T
    u, v = (z-3.638)/.083, (y-.745)/.059
    eye = np.hypot(u, v) < 1.
    u, v = u[eye], v[eye]
    r = np.hypot(u, v)
    pupil = ramp(.264, .142, abs(u+.07*v)+.28*abs(v)**1.5)
    edge = ramp(1., .68, r)
    rays = np.sin(23*np.arctan2(v, u)+3*r)
    amber = np.clip((.86-.22*v+.134*rays)*edge*(1-pupil), 0, 1)
    glint = np.exp(-((u-.27)**2+(v-.38)**2)*41)
    rgb[eye] = np.clip([.058, .041, .034]+amber[:, None]*[1., .74, .132]+glint[:, None], 0, 1)
    orm[eye, 1] = .24


def soil(base, rough, bump, mask):
    rng = np.random.default_rng(781)
    n = 112
    field = rng.normal(size=(n, SIZE))
    broad = gaussian_filter(field, 3.)
    grain = .12*field+.28*gaussian_filter(field, 1.)+1.46*broad
    base[:n] = np.clip((1+grain[:, :, None])*[.41, .28, .163], 0, 1)
    base[:n, SIZE//2:] *= [.85, .94, 1.28]
    y, x = np.gradient(gaussian_filter(grain, .95))
    bump[:n] = unit(np.stack([-3*x, 3*y, np.ones_like(y)], axis=2))
    rough[:n] = .93
    mask[:n] = 6


def layers(uv, position, triangles, base):
    size = SIZE//2
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, triangles[face[valid]], np.column_stack([1-w.sum(1), w]))
    x, y, z = p.T
    colour = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')[valid]/255
    fresh = np.zeros(len(p))
    for side, height, centre, scale, stage in ((1, .35, 1.3, .28, 1), (-1, .42, -1.5, .35, 2),
                                               (1, .32, -2., .29, 3), (-1, .31, 1.93, .24, 1)):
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
        picture(layer).save(HERE/f'basilisk_{name}.png', pnginfo=tag)


def bake():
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
        iris(p, rgb, orm)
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
    # Ease dye boundaries in the grey layer so the first wild colours meet in the scales.
    palette = linear(np.array([[115, 83, 64], [153, 108, 77], [130, 85, 55], [195, 153, 115],
                               [76, 53, 42], [168, 130, 89], [98, 98, 98]], 'f4')/255)
    lin = linear(base[valid])
    dye = mask[valid]
    print('Texels in each region', np.bincount(dye))
    # Keep the original hue and markings at the borders where two regions meet.
    gain = np.array([1.22, 1.16, 1.28, 1.21, 1.31, 1.31, 1.], 'f4')
    field = np.zeros_like(rough)
    field[valid] = gain[dye]
    local = gaussian_filter(field, 16.)[valid]/gaussian_filter(valid.astype('f4'), 16.)[valid]
    dyed = dye != 6
    lin[dyed] *= .11*local[dyed, None]/palette[dye[dyed]]
    base[valid] = srgb(lin)
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    for image in (base, rough, bump, mask):
        image[~valid] = image[tuple(nearest[:, ~valid])]
    soil(base, rough, bump, mask)
    rgb = picture(.8*gaussian_filter(base, (.86, .86, 0))+.2*base)
    rgb.save(HERE/'basilisk_base.png')
    bump = unit(.82*gaussian_filter(bump, (.89, .89, 0))+.18*bump)
    Image.fromarray(repair(picture(bump*.5+.5))).save(HERE/'basilisk_normal.png')
    small = (SIZE//2, SIZE//2)
    picture(np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], 2)).resize(
        small, Image.Resampling.BOX).save(HERE/'basilisk_packed.png')
    Image.fromarray(PALETTE[mask[::2, ::2]]).save(HERE/'basilisk_mask.png')
    layers(uv, attr['POSITION'], tri, rgb)


if __name__ == '__main__':
    bake()
