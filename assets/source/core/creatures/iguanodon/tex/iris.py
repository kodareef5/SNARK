"""A shared amber iris, shaded cornea and padded lid in spare space on the hide."""
from pathlib import Path
import sys

import numpy as np
from PIL import Image, PngImagePlugin

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1]/'baryonyx/tex')]
from frame import ramp
from orbit import POLE, RADIUS


def mix(a, b, t):
    return np.asarray(a)*(1-t[..., None])+np.asarray(b)*t[..., None]


def stripe(x, width):
    return np.exp(-(x/width)**2)


def amber(u, v):
    x, y = (u-4)/36, (v-2.5)/36
    t, r = np.arctan2(y, x), np.hypot(x, y)
    pupil = np.hypot(x/1.12, y/.91)
    phase = t+.028*np.sin(13*t+2*r)+.037*np.sin(7*t-3*r)
    rays = np.sin(67*phase+np.sin(t*21))+.71*np.sin(101*t+7*r)+.47*np.sin(43*t-4*r)
    rays += .62*np.sin(19*t+3*np.sin(3*r+12*t))+.6*np.sin(27*phase)
    edge = .55+.021*rays+.045*np.sin(14*t)
    amber = .77-r*.36+.147*rays+.26*stripe(r-edge, .058)+.12*np.sin(10*t)
    fibre = mix([84, 35, 14], [255, 166, 53], np.clip(amber, 0, 1))
    fibre += stripe(r-edge, .024)[..., None]*[25, 36, 21]
    # Dark limbal ring, with a soft crescent of transmitted light at the foot of the iris.
    fibre += (stripe(r-.76, .16)*ramp(-.1, -.8, y))[..., None]*[67, 75, 49]
    iris = mix([32, 23, 15], fibre, ramp(1, .816, r+.009*rays)*ramp(.4, .58, pupil))
    sclera = mix([52, 34, 24], [105, 47, 30], ramp(1, 1.35, abs(x)))
    rgb = mix(sclera, iris, ramp(1.09, 1, r))
    rgb = mix([6, 8, 10], rgb, ramp(.421, .462, pupil))
    return rgb


def aperture(u, v):
    return np.hypot(u/54, (v+.09*u)/(42*np.clip(1-.24*(u/54)**2, .65, 1)))


def gaze(u, v):
    lean = v+.09*u
    contour = aperture(u, v)
    t = np.arctan2(lean, u)
    rgb = amber(u, v)
    rgb *= (.65+.35*ramp(24, -12, lean))[..., None]
    # Blue sky under the brow and two brighter breaks in the reflected canopy.
    sky = v-6+.006*u*u+.1*u+.62*np.sin(.61*u)
    rgb = mix(rgb, [103, 145, 183], .31*ramp(-2, 6, sky)*ramp(.89, .42, contour))
    shine = np.hypot((u-13)/5.8, (v-11+.23*(u-13))/4.2)
    rgb = mix(rgb, [255, 255, 251], .71*ramp(1.1, .52, shine)+.31*stripe(shine, 1.79))
    glint = np.hypot(u-6.5, v-13.9)
    rgb = mix(rgb, [238, 255, 255], .84*ramp(2.1, 1.2, glint))
    rgb *= (.43+.57*ramp(.81, .61, contour))[..., None]
    water = stripe(contour-.755, .012)*ramp(-6, -30, lean)
    rgb += (water*(.56+.44*np.sin(9*t)))[..., None]*[119, 117, 115]
    # The row of small scales on the lip stands proud of a wet dark rim.
    grain = np.sin(50*t+.42*np.sin(29*t)+contour*9)
    rim = contour+.006*grain
    rolls = stripe(rim-.903, .053)
    skin = mix([49, 35, 22], [162, 104, 59], rolls*(.91+.09*grain))
    skin += (stripe(rim-.862, .018)*ramp(16, -22, lean))[..., None]*[63, 47, 26]
    fold = stripe(contour-1.19-.027*np.sin(7*t), .151)
    skin += (fold*(.91+.09*np.sin(25*t)))[..., None]*[80, 64, 34]
    rgb = mix(rgb, skin, ramp(.787, .832, contour))
    wet = ramp(.925, .81, contour)
    height = .85*rolls+.24*grain*rolls-.59*stripe(contour-.827, .026)
    dy, dx = np.gradient(height)
    xy = np.stack([-dx, dy, np.ones_like(dx)], axis=2)
    normal = xy/np.linalg.norm(xy, axis=2, keepdims=True)
    rough = .61-.45*wet
    return {'base': rgb, 'packed': np.stack([np.ones_like(dx), rough, np.zeros_like(dx)], axis=2)*255,
            'normal': (normal+1)*127.5}


def layout(folder):
    from bake import Source

    src = Source(folder.parent/'body.glb')
    attrs = src.doc['meshes'][0]['primitives'][0]['attributes']
    points = src.accessor(attrs['POSITION'])
    uv = src.accessor(attrs['TEXCOORD_0'])*2048
    center = np.rint(uv[np.linalg.norm(points-POLE, axis=1).argmin()]).astype(int)
    inside = np.linalg.norm(uv-center, axis=1) < RADIUS+1
    cheeks = []
    # Reconstruct each cheek's chart from the two UVs on the join.
    cheek = {tuple(p): (u, v, 1) for p, (u, v) in zip(points[~inside], uv[~inside])}
    for side in (-1, 1):
        border = [i for i in np.flatnonzero(inside & (side*points[:, 0] > 0)) if tuple(points[i]) in cheek]
        outer = np.array([cheek[tuple(points[i])] for i in border])
        inner = (uv[border]-center)*[54, -49]/RADIUS
        mid = np.rint(outer[:, :2].mean(axis=0)).astype(int)
        cheeks.append((mid, np.linalg.lstsq(outer, inner, rcond=None)[0]))
    return center, cheeks


def paint(folder):
    (x, y), cheeks = layout(folder)
    d = RADIUS+10
    j, i = np.mgrid[-d:d, -d:d]+.5
    iris = gaze(i*54/RADIUS, -j*49/RADIUS)
    area = np.hypot(i, j) < d
    for name in ('base', 'packed', 'normal', 'mask', 'mask2', 'hurt', 'decay'):
        path = folder/('iguanodon_'+name+'.png')
        with Image.open(path) as im:
            pixels = np.array(im)
            tag = PngImagePlugin.PngInfo()
            if 'srgb' in im.info:
                tag.add(b'sRGB', bytes([0]))
        step = 2048//len(pixels)
        patch = pixels[(y-d)//step:(y+d)//step, (x-d)//step:(x+d)//step]
        field = iris.get(name)
        if field is None:
            patch[area[::step, ::step]] = 0
        else:
            values = field.reshape(len(patch), step, len(patch), step, 3).mean((1, 3))
            select = area[::step, ::step]
            patch[select] = values[select].round().clip(0, 255)
        for (cx, cy), transform in cheeks:
            width = 48
            patch = pixels[(cy-width)//step:(cy+width)//step, (cx-width)//step:(cx+width)//step]
            j, i = np.mgrid[:len(patch), :len(patch)]
            a = np.stack([i, j], axis=2)*step + step*.5 + [cx-width, cy-width]
            u, v = np.moveaxis(a @ transform[:2]+transform[2], 2, 0)
            w = ramp(1.61, 1.12, aperture(u, v))
            skin = gaze(u, v).get(name, 0)
            if name == "normal":
                skin = [128, 128, 255]
            patch[:] = mix(patch, skin, w).round().clip(0, 255)
        Image.fromarray(pixels).save(path, pnginfo=tag)


if __name__ == '__main__':
    paint(HERE)
