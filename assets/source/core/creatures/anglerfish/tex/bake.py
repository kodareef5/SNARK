"""Transfer colour, roughness and tangent relief from the generated fish."""

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

sys.dont_write_bytecode = True

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
WORK = ROOT / 'var/anglerfish'
RAW = ROOT / 'assets/raw/generated/anglerfish.glb'
DOG = HERE.parents[1] / 'pitbull/tex'
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1] / 'carbonemys/tex'), str(DOG)]

from frame import place, place_normals
from normal_mips import repair
from paint import Source, linear, srgb
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, sample, unit
from fish_paint import fitted, pelvic_source, skin, FINS, PALETTE
from fish_layers import paint_layers

LUMA = np.array([.2126, .7152, .0722])


class Exposure:
    """Compare local skin luminance to skin at the same height on both flanks."""

    cell = .011

    def __init__(self, attr, triangles, image):
        corners = attr['POSITION'][triangles]
        p = corners.mean(axis=1)
        area = np.linalg.norm(np.cross(corners[:, 1]-corners[:, 0], corners[:, 2]-corners[:, 0]), axis=1)
        col = sample(image, attr['TEXCOORD_0'][triangles].mean(axis=1)) / 255
        blue = (col[:, 0] < .88*col[:, 2]) & (col[:, 2] > .75*col[:, 1])
        flank = (p[:, 2] > -.32) & (p[:, 2] < .22) & (abs(p[:, 0]) < .19)
        value = np.log(np.clip(np.einsum("ij,j->i", linear(col), LUMA), .003, .5))
        self.origin = p.min(0) - self.cell
        cell = np.rint((p-self.origin)/self.cell).astype(int)
        shape = tuple(cell.max(0)+2)
        weight = np.zeros(shape, 'f4')
        light = np.zeros(shape, 'f4')
        np.add.at(weight, tuple(cell[blue].T), area[blue])
        np.add.at(light, tuple(cell[blue].T), area[blue]*value[blue])
        local = gaussian_filter(light, 3.) / np.maximum(gaussian_filter(weight, 3.), 1e-12)
        weight, light = np.zeros(shape[1]), np.zeros(shape[1])
        keep = flank & blue
        np.add.at(weight, cell[keep, 1], area[keep])
        np.add.at(light, cell[keep, 1], area[keep]*value[keep])
        band = gaussian_filter(light, 3.) / np.maximum(gaussian_filter(weight, 3.), 1e-12)
        self.log_gain = np.clip(.48 * (band[None, :, None]-local), -.35, .61).astype('f4')

    def gain(self, points):
        return np.exp(map_coordinates(self.log_gain, ((points-self.origin)/self.cell).T, order=1, mode='nearest'))


def prepare():
    WORK.mkdir(exist_ok=True, parents=True)
    high = Sculpt(Source(RAW))
    attr, tri = high.attr, high.tri
    exposure = Exposure(attr, tri, high.images[0])
    if 'TANGENT' not in attr:
        key = hashlib.sha256(RAW.read_bytes()).hexdigest()[:16]
        filename = WORK / f'sculpt-tangent-{key}.npy'
        if not filename.exists():
            with TemporaryDirectory(dir=WORK) as temp:
                source, result = Path(temp) / 'input.npz', Path(temp) / 'tangent.npy'
                np.savez(source, pos=attr['POSITION'], tri=tri, normal=attr['NORMAL'], uv=attr['TEXCOORD_0'])
                subprocess.run(['blender', '-b', '--factory-startup', '--python-exit-code', '1', '--python',
                                str(DOG / 'sculpt_tangents.py'), '--', str(source), str(result)], check=True)
                result.replace(filename)
        high.attr = {k: values[tri.ravel()] for k, values in attr.items()}
        high.attr['TANGENT'] = np.load(filename).reshape(-1, 4)
        high.tri = np.arange(tri.size, dtype='i4').reshape(-1, 3)
    return high, exposure


def bake(atlas, size, output):
    output.mkdir(parents=True, exist_ok=True)
    metrics_dir = WORK if output == HERE else output
    high, exposure = prepare()
    with np.load(atlas) as src:
        low = dict(src)
    offset = place(np.zeros((1, 3)))
    inverse = np.linalg.inv(place(np.eye(3))-offset)
    rotation = place_normals(np.eye(3))
    face, bary = raster(low['uv'], size)
    valid = face >= 0
    pix = np.flatnonzero(valid)
    rgb = np.zeros((size, size, 3), 'f4')
    rough = np.full((size, size), .4, 'f4')
    bump = np.zeros_like(rgb)
    bump[..., 2] = 1
    labels = np.zeros(valid.shape, 'u1')
    roles, role_id = np.unique(low['role'].astype(str), return_inverse=True)
    print('Painting', roles.tolist(), flush=True)
    for start in range(0, len(pix), 32768):
        y, x = np.unravel_index(pix[start:start+32768], valid.shape)
        f = face[y, x]
        w = bary[y, x]
        w = np.column_stack([1-w.sum(axis=1), w])
        p = interp(low['pos'], low['tri'][f], w)
        n = unit(np.einsum('ijk,ij->ik', low['normal'][f], w))
        for index in np.unique(role_id[f]):
            role = roles[index]
            use = role_id[f] == index
            target = (y[use], x[use])
            points, normal = p[use], n[use]
            if role in ('body', 'head', 'jaw', 'jaw_hint', 'stalk') or role in FINS:
                raw, raw_n = np.einsum('ij,jk->ik', points-offset, inverse), np.einsum('ij,kj->ik', normal, rotation)
                lookup, direction = pelvic_source(raw, raw_n) if role.startswith('pelvic') else (raw, raw_n)
                col, orm, relief = high.read(lookup, direction)
                if role.startswith('pelvic'):
                    relief = unit(raw_n + .60*(relief-direction))
                colour, sheen, label = skin(role, normal, raw, col, orm, exposure.gain(lookup))
                t4 = np.einsum('ijk,ij->ik', low['tangent'][f[use]], w[use])
                t = unit(t4[:, :3]-normal*dot(t4[:, :3], normal)[:, None])
                b = np.cross(normal, t)*np.sign(t4[:, 3:])
                relief = np.einsum('ij,jk->ik', relief, rotation)
                lifted = np.column_stack([dot(t, relief), dot(b, relief), dot(normal, relief)])
                # The cage takes the macro curvature and the normal map carries the raised skin and rays.
                lifted[:, 2] = np.maximum(.32, lifted[:, 2]) + .48
                bump[target] = unit(lifted)
            else:
                colour, sheen, label = fitted(role, points, normal)
            rgb[target], rough[target], labels[target] = colour, sheen, label
    del face, bary
    coverage = float(valid.mean())
    # Extend every island into its gutter before filtering the sculpt's subpixel detail.
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    empty = ~valid
    for plane in (rgb, rough, bump):
        plane[empty] = plane[tuple(nearest[:,empty])]
    scale = size/2048
    soft_colour = gaussian_filter(rgb, (1.25*scale, 1.25*scale, 0))
    soft_bump = gaussian_filter(bump, (1.20*scale, 1.20*scale, 0))
    rgb = .79*soft_colour + .21*rgb
    bump = .79*soft_bump + .21*bump
    bump[..., :2] *= .85
    bump = unit(bump)
    half = size//2
    votes = np.stack([((labels == k) & valid).reshape(half, 2, half, 2).sum((1, 3)) for k in range(len(PALETTE))], axis=-1)
    mask = PALETTE[votes.argmax(axis=-1)]
    padded(mask, valid.reshape(half, 2, half, 2).any((1, 3)), 4*size/2048)
    orm = np.zeros_like(rgb)
    orm[..., 0], orm[..., 1] = 1, rough
    normals = picture(bump*.5+.5)
    np.asarray(normals).tofile(metrics_dir / 'normal-before.rgb')
    base = picture(rgb)
    for name, im in [('base', base), ('packed', picture(orm).resize((half, half), Image.Resampling.BOX)),
                     ('mask', Image.fromarray(mask)), ('normal', Image.fromarray(repair(normals)))]:
        path = output / f'anglerfish_{name}.png'
        temp = path.with_suffix('.tmp.png')
        im.save(temp)
        temp.replace(path)
    paint_layers(low, base, output, half)
    names = ['base', 'normal', 'packed', 'mask', 'hurt', 'decay']
    stats = dict(coverage=coverage, sculpt_samples=int(high.samples), fallback=int(high.fallback),
                 largest_cast_m=float(high.distance*np.linalg.norm(place([[1,0,0]])-offset)),
                 maps={k:(output / f'anglerfish_{k}.png').stat().st_size for k in names},
                 region_texels=np.bincount(labels[valid], minlength=len(PALETTE)).tolist())
    (metrics_dir / 'bake-metrics.json').write_text(json.dumps(stats, indent=2)+'\n')
    print(json.dumps(stats, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare', action='store_true')
    parser.add_argument('--atlas', type=Path, default=WORK / 'atlas.npz')
    parser.add_argument('--preview', action='store_true')
    args = parser.parse_args()
    if args.prepare:
        prepare()
    else:
        bake(args.atlas, 512 if args.preview else 2048, WORK / 'preview' if args.preview else HERE)
