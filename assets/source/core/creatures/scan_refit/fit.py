"""Place, bind and invert a generated surface against a playable family pack."""
import argparse
import io
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation
from trimesh.triangles import closest_point, points_to_barycentric

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from source import read_glb


def unit(a):
    return a / np.maximum(1e-12, np.linalg.norm(a, axis=-1, keepdims=True))


def ramp(v, a, b):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bone_map(a, b, c, d, stretch=True):
    axis, target = unit(b - a), unit(d - c)
    cross = np.cross(axis, target)
    angle = np.arctan2(np.linalg.norm(cross), axis @ target)
    if angle > np.pi - 1e-6:
        cross = np.cross(axis, np.eye(3)[np.argmin(np.abs(axis))])
    turn = Rotation.from_rotvec(unit(cross) * angle).as_matrix()
    ratio = np.linalg.norm(d - c) / np.linalg.norm(b - a)
    linear = turn @ (np.eye(3) + (ratio - 1) * np.outer(axis, axis)) if stretch else turn
    mat = np.eye(4)
    mat[:3, :3] = linear
    mat[:3, 3] = c - linear @ a
    return mat


def placement(plan, rig):
    names = rig['names']
    rest = np.array(rig['rest']).reshape(-1, 3)
    marks = {k: np.array(v) for k, v in plan['landmarks'].items()}
    length, target = [], []
    for a, b in plan['sizePairs']:
        length.append(np.linalg.norm(marks[b] - marks[a]))
        target.append(np.linalg.norm(rest[names.index(b)] - rest[names.index(a)]))
    scale = np.dot(length, target) / np.dot(length, length)
    root = plan['origin']
    offset = rest[names.index(root)] - scale * marks[root]
    offset[1] = 0
    return scale, offset


def solve(plan, rig):
    names = rig['names']
    rest = np.array(rig['rest']).reshape(-1, 3)
    marks = {k: np.array(v) for k, v in plan['landmarks'].items()}
    scale, offset = placement(plan, rig)
    pose = []
    for i, name in enumerate(names):
        if name in plan['segments']:
            h, t, end = plan['segments'][name]
            end = rest[names.index(end)] if isinstance(end, str) else np.asarray(end)
            pose.append(bone_map(rest[i], end, marks[h] * scale + offset, marks[t] * scale + offset))
        else:
            pose.append(pose[rig['parent'][i]].copy())
    return scale, offset, np.array(pose)


def matrices(pose, joints, weights):
    return np.einsum('nw,nwij->nij', weights, pose[joints, :3])


def apply(mats, points):
    return np.einsum('nij,nj->ni', mats[:, :, :3], points) + mats[:, :, 3]


def bind_samples(query, normal, points, tri, field):
    faces = points[tri]
    cross = np.cross(faces[:, 1] - faces[:, 0], faces[:, 2] - faces[:, 0])
    good = np.linalg.norm(cross, axis=1) > 1e-9
    tri, faces, normals = tri[good], faces[good], unit(cross[good])
    tree = cKDTree(faces.mean(axis=1))
    result = np.empty((len(query), field.shape[1]), 'f4')
    for start in range(0, len(query), 1024):
        sl = slice(start, start + 1024)
        q, n = query[sl], normal[sl]
        choices = tree.query(q, k=24)[1]
        nearby = faces[choices].reshape(-1, 3, 3)
        nearest = closest_point(nearby, np.repeat(q, choices.shape[1], axis=0)).reshape(len(q), -1, 3)
        gap = np.linalg.norm(nearest - q[:, None], axis=-1)
        agrees = np.einsum('nki,ni->nk', normals[choices], n) > .05
        index = (gap + np.where(agrees, 0, 10)).argmin(axis=1)
        rows = np.arange(len(q))
        face = choices[rows, index]
        bary = points_to_barycentric(faces[face], nearest[rows, index])
        result[sl] = np.einsum('ni,nij->nj', np.clip(bary, 0, 1), field[tri[face]])
    return result


def transfer(scan, normals, native, pose, names):
    def read(name, dtype, width):
        return np.fromfile(native / (name + '.bin'), dtype).reshape(-1, width)

    base = read('positions', 'f4', 3)
    if (native / 'weights.bin').exists():
        joints, weights = read('joints', 'u1', 4), read('weights', 'f4', 4)
    else:
        joints = read('bones', 'u1', 1)
        weights = np.ones_like(joints, 'f4')
    posed = apply(matrices(pose, joints, weights), base)
    field = np.zeros((len(base), len(names)), 'f4')
    np.add.at(field, (np.arange(len(base))[:, None], joints), weights)
    # One sample per four-centimetre surface cell filters the base hide's fine creases.
    _, sample = np.unique(np.floor(scan / .04).astype('i2'), axis=0, return_index=True)
    value = bind_samples(scan[sample], normals[sample], posed, read('indices', 'u4', 3), field)
    tree = cKDTree(scan[sample])
    result = np.empty((len(scan), len(names)), 'f4')
    for start in range(0, len(scan), 8192):
        sl = slice(start, start + 8192)
        distance, near = tree.query(scan[sl], k=24)
        kernel = np.exp(-2 * (distance / np.maximum(distance[:, -1:], .055)) ** 2)
        result[sl] = np.einsum('nk,nkb->nb', kernel / kernel.sum(1, keepdims=True), value[near])
    return result


def constrain(weights, p, plan, names):
    # Sharpen each broad plate's interior, leaving its joint margins to the transferred skin.
    power = np.maximum(weights, 0) ** 2
    weights[:] = power / np.maximum(power.sum(1, keepdims=True), 1e-9)
    for region in plan['bearings']:
        planes = np.array(region['planes'])
        distance = (p @ planes[:, :3].T + planes[:, 3]).min(axis=1)
        alpha = ramp(distance, -region['fade'], 0) * region.get('amount', 1)
        weights *= 1 - alpha[:, None]
        weights[:, names.index(region['bone'])] += alpha
    # The sole and all its lugs must move together on uneven ground.
    for name in plan['soleBones']:
        anchor = plan['landmarks'][name]
        delta = p[:, [0, 2]] - np.asarray(anchor)[[0, 2]]
        alpha = (1 - ramp(np.linalg.norm(delta, axis=1), .075, .115)) * (1 - ramp(p[:, 1], .028, .063))
        weights *= 1 - alpha[:, None]
        weights[:, names.index(name)] += alpha
    which = np.argsort(-weights, axis=1, kind='stable')[:, :4]
    w = np.take_along_axis(weights, which, axis=1)
    w /= w.sum(1, keepdims=True)
    return which.astype('u1'), w


def fit_high(scan, high_normal, pose, joints, weights, plan):
    rest, normals = np.empty_like(scan), np.empty_like(high_normal)
    adjusted = scan.copy()
    seat = plan.get('saddle')
    error, lowered = 0, 0
    for start in range(0, len(scan), 8192):
        sl = slice(start, start + 8192)
        m = matrices(pose, joints[sl], weights[sl])
        v = np.linalg.solve(m[:, :, :3], (scan[sl] - m[:, :, 3])[:, :, None])[:, :, 0]
        n = np.einsum('nji,nj->ni', m[:, :, :3], high_normal[sl])
        if seat:
            x, y, z = v.T
            a, b, c, d = seat['z']
            fade = ramp(z, a, b) * (1 - ramp(z, c, d)) * (1 - ramp(abs(x), *seat['x']))
            target = np.interp(z, [b, c], seat['top'])
            # Compress the ridge into the saddle blanket; keep the underside in place.
            depth = .24
            excess = np.maximum(y - (target - depth), 0)
            tuck = fade * (excess - depth * (1 - np.exp(-excess / depth)))
            lowered = max(lowered, tuck.max())
            v[:, 1] -= tuck
            adjusted[sl] = scan[sl] - m[:, :, 1] * tuck[:, None]
        rest[sl], normals[sl] = v, unit(n)
        error = max(error, np.linalg.norm(apply(m, rest[sl]) - adjusted[sl], axis=1).max())
    return rest, adjusted, normals, error, lowered


def overlay(source, plan, path):
    p = source['points'] @ np.array(plan['axes']).T
    marks = {k: np.array(v) for k, v in plan['landmarks'].items()}
    size = (1120, 600)
    atlas = np.array(Image.open(io.BytesIO(source['images']['base'])).convert('RGB'))
    uv = (source['uv'] * (np.array(atlas.shape[1::-1]) - 1)).astype(int)
    color = atlas[uv[:, 1], uv[:, 0]]
    output = Image.new('RGB', (size[0], size[1] * 2))
    for row, side in enumerate((1, -1)):
        axes = p[:, [2, 1]]
        factor = (size[0] - 40) / np.ptp(axes[:, 0])
        origin = [axes[:, 0].min() - .018, axes[:, 1].max() + .045]
        def pixel(xy):
            return ((xy - origin) * [factor, -factor]).astype(int)
        pixels = pixel(axes)
        rgb = np.full((size[1], size[0], 3), 33, 'u1')
        order = np.argsort(p[:, 0] * side)
        rgb[pixels[order, 1], pixels[order, 0]] = color[order]
        im = Image.fromarray(rgb)
        draw = ImageDraw.Draw(im)
        for bone, (a, b, _) in plan['segments'].items():
            if bone.endswith('_r' if side == 1 else '_l'):
                continue
            pts = [tuple(pixel(marks[key][[2, 1]])) for key in (a, b)]
            draw.line(pts, fill='#ffbd60', width=2)
            x, y = pts[0]
            draw.ellipse((x-3, y-3, x+3, y+3), fill='#ffdf68')
            if bone not in ('chest', 'pelvis'):
                draw.text((x+4, y+3), bone, fill='white', stroke_width=1, stroke_fill='black')
        output.paste(im, (0, row * size[1]))
    output.save(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    args = parser.parse_args()
    folder, scratch = HERE.parent / args.species, args.scratch
    scratch.mkdir(parents=True, exist_ok=True)
    plan = json.loads((folder / 'landmarks.json').read_text())
    path = args.scan_dir / plan['source']
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != plan['sha256']:
            raise ValueError('Scan differs from the credited source')
    source = read_glb(path)
    overlay(source, plan, scratch / 'landmarks.jpg')
    native = scratch / plan['family']
    native.mkdir(exist_ok=True)
    subprocess.run(['bun', str(HERE / 'native.ts'), plan['family'], str(native)], check=True)
    rig = json.loads((native / 'rig.json').read_text())
    scale, offset, pose = solve(plan, rig)
    axes = np.array(plan['axes'], 'f4')
    oriented, normal = source['points'] @ axes.T, source['normals'] @ axes.T
    scan = (oriented * scale + offset).astype('f4')
    print(f'{scale:.4f} metres per scan unit; transferring the posed native skin', flush=True)
    w = transfer(scan, normal, native, pose, rig['names'])
    joints, weights = constrain(w, oriented, plan, rig['names'])
    rest, scan, normals, error, tuck = fit_high(scan, normal, pose, joints, weights, plan)
    if error > .001:
        raise ValueError('The fitted scan missed its one-millimetre round trip')
    temp = scratch / 'high.fit.npz'
    np.savez(temp, points=rest, normals=normals, tri=source['tri'], uv=source['uv'],
             scan=scan, scan_normals=normal, pose=pose, scale=scale, offset=offset, bones=rig['names'], joints=joints, weights=weights)
    temp.replace(scratch / 'high.npz')
    print(f'{len(rest)} points; maximum round trip {error*1000:.6f} mm; saddle tuck {tuck:.3f} m')


if __name__ == '__main__':
    main()
