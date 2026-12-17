"""Bake the placed pit bull. Run with the project's pitbull-bake Python."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
TURTLE = HERE.parents[1] / 'carbonemys' / 'tex'
sys.path.insert(0, str(TURTLE))
sys.path.append(str(HERE.parent))

from normal_blocks import missed_blocks
from normal_mips import repair
from paint import Source, linear, srgb
from sculpt_transfer import Sculpt, dot, interp, padded, picture, raster, unit

from dog_paint import EYES, PALETTE, StudioLight, eye_coverage, fitted, lid_sample

RAW = ROOT / 'assets/raw/generated/pitbull-v2.glb'
WORK = ROOT / 'var/pitbull'


def source_skin(raw):
    high = Sculpt(Source(raw))
    attr, tri = high.attr, high.tri
    light = StudioLight(attr['POSITION'], tri, attr['TEXCOORD_0'], high.images[0])
    if 'TANGENT' not in attr:
        with TemporaryDirectory(dir=WORK) as temp:
            data = Path(temp) / 'tri.npz'
            frame = Path(temp) / 'tangent.npy'
            np.savez(data, pos=attr['POSITION'], tri=tri, normal=attr['NORMAL'], uv=attr['TEXCOORD_0'])
            subprocess.run(['blender', '-b', '--factory-startup', '--python-exit-code', '1',
                            '--python', str(HERE / 'sculpt_tangents.py'), '--', str(data), str(frame)], check=True)
            high.attr = {k: v[tri.ravel()] for k, v in attr.items()}
            high.attr['TANGENT'] = np.load(frame).reshape(-1, 4)
            high.tri = np.arange(tri.size, dtype='i4').reshape(-1, 3)
    return high, light


def bake(atlas, size, supersample, output):
    from frame import place, place_normals

    high, light = source_skin(RAW)
    offset = place(np.zeros((1, 3)))
    inverse = np.linalg.inv(place(np.eye(3)) - offset)
    rotation = place_normals(np.eye(3))
    gaze = {k: unit(np.array(axis) @ rotation) for k, (_, axis) in EYES.items()}

    low = np.load(atlas)
    pos, tri, normal, tangent, roles = (low[k] for k in ('pos', 'tri', 'normal', 'tangent', 'role'))
    role_names, role_index = np.unique(roles.astype(str), return_inverse=True)
    print('Surface roles:', role_names, flush=True)
    zoom = size * supersample
    face, bary = raster(low['uv'], zoom)
    covered = np.flatnonzero(face.ravel() >= 0)
    mask_size = size // 2
    canvas = np.zeros((size*size, 9), 'f4')
    count = np.zeros(size*size, 'i4')
    votes = np.zeros((mask_size*mask_size, len(PALETTE)), 'u1')
    for start in range(0, len(covered), 65536):
        idx = covered[start:start+65536]
        face_id = face.ravel()[idx]
        u, v = bary.reshape(-1, 2)[idx].T
        w = np.column_stack((1-u-v, u, v))
        points = interp(pos, tri[face_id], w)
        n = unit(np.einsum('ijk,ij->ik', normal[face_id], w))
        raw = np.einsum('ij,jk->ik', points-offset, inverse)
        sampled = np.zeros((len(w), 9), 'f4')
        sampled[:, 8] = 1
        region = np.zeros(len(w), 'u1')
        for i in np.unique(role_index[face_id]):
            role = role_names[i]
            use = role_index[face_id] == i
            if role in ('coat', 'lid'):
                point = raw[use]
                source_n = np.einsum('ij,kj->ik', n[use], rotation)
                col, orm, lifted = high.read(point, source_n)
                ear = light.ears.apply(point, source_n, col)
                cover = eye_coverage(point)
                eye = cover > .001
                if eye.any():
                    forward = np.broadcast_to([0., 0., 1.], (np.count_nonzero(eye), 3))
                    clone, _, _ = high.read(lid_sample(point[eye]), forward)
                    col[eye] += cover[eye, None]*(clone-col[eye])
                relief = 1-np.maximum(.94*ear, cover)
                lifted = unit(source_n + (lifted-source_n)*relief[:, None])
                col, orm, labels = light.coat(point, col, orm)
                tangent4 = np.einsum('ijk,ij->ik', tangent[face_id[use]], w[use])
                N = n[use]
                T = unit(tangent4[:, :3] - N*dot(tangent4[:, :3], N)[:, None])
                B = np.cross(N, T) * np.sign(tangent4[:, 3:4])
                lifted = np.einsum('ij,jk->ik', lifted, rotation)
                bump = np.column_stack([dot(lifted, T), dot(lifted, B), np.maximum(.035, dot(lifted, N))])
                sampled[use, 6:] = unit(bump)
            else:
                col, orm, labels = fitted(role, points[use], n[use], raw[use], gaze)
            sampled[use, :3] = linear(col)
            sampled[use, 3:6] = orm
            region[use] = labels
        y, x = divmod(idx, zoom)
        at = y//supersample*size + x//supersample
        np.add.at(canvas, at, sampled)
        np.add.at(count, at, 1)
        mask_at = y//(supersample*2)*mask_size + x//(supersample*2)
        np.add.at(votes, (mask_at, region), 1)
    samples, fallback, distance = high.samples, high.fallback, high.distance
    del high, light, face, bary, covered
    valid = count.reshape(size, size) > 0
    canvas /= np.maximum(1, count[:, None])
    canvas = canvas.reshape(size, size, 9)
    canvas[~valid] = [.106, .105, .11, 1., .72, 0., 0., 0., 1.]
    padded(canvas, valid, 8*size/2048)
    base = picture(srgb(canvas[:, :, :3]))
    packed = picture(canvas[:, :, 3:6]).resize((mask_size, mask_size), Image.Resampling.BOX)
    normals = picture(unit(canvas[:, :, 6:])*0.5+0.5)
    if output == HERE:
        np.asarray(normals).tofile(WORK / 'normal-before.rgb')
    before = float(missed_blocks(np.asarray(normals, 'f4'))[1])
    fixed = repair(normals)
    after = float(missed_blocks(fixed.astype('f4'))[1])
    normal_map = Image.fromarray(fixed)
    mask_valid = votes.any(axis=1).reshape(mask_size, mask_size)
    mask = PALETTE[votes.argmax(axis=1).reshape(mask_size, mask_size)]
    padded(mask, mask_valid, 8*mask_size/2048)
    output.mkdir(parents=True, exist_ok=True)
    maps = dict(base=base, normal=normal_map, packed=packed, mask=Image.fromarray(mask))
    for name, data in maps.items():
        path = output / f'pitbull_{name}.png'
        temp = path.with_suffix('.tmp.png')
        data.save(temp)
        temp.replace(path)
    stats = {
        'size': size, 'subsamples_per_pixel': supersample**2, 'sculpt_samples': samples,
        'nearest_triangle_fallback': fallback, 'max_distance_generator_units': float(distance),
        'bc5_miss_before': before, 'bc5_miss_after': after,
        'bytes': {k: (output / f'pitbull_{k}.png').stat().st_size for k in maps},
        'visible_region_samples': votes.sum(axis=0).tolist(),
    }
    print(json.dumps(stats, indent=2))
    metrics = WORK / 'bake-metrics.json' if output == HERE else output / 'bake-metrics.json'
    metrics.write_text(json.dumps(stats, indent=2)+'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--atlas', type=Path, default=WORK / 'atlas.npz')
    parser.add_argument('--size', type=int, default=2048)
    parser.add_argument('--supersample', type=int, choices=(1, 2), default=2)
    parser.add_argument('--output', type=Path, default=HERE)
    args = parser.parse_args()
    bake(args.atlas, args.size, args.supersample, args.output)
