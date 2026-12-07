"""Compare the original scan, the fitted bind and its packed idle at the same scale."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fit import apply, matrices
from frill_fit import straightened_reference
from proportions import leg, skeleton
from source import read_glb


def side(points, colour, bounds):
    low, high = bounds
    width, height = np.ceil((high - low) * 110).astype(int)
    image = np.full((height, width, 3), 245, np.uint8)
    for z in np.arange(np.ceil(low[0]), high[0]):
        image[:, int((z - low[0]) * 110)] = 214
    for y in np.arange(np.ceil(low[1]), high[1]):
        image[height - 1 - int((y - low[1]) * 110)] = 190 if y == 0 else 214
    x = ((points[:, 2] - low[0]) * 110).astype(int)
    y = height - 1 - ((points[:, 1] - low[1]) * 110).astype(int)
    order = np.argsort(points[:, 0])
    image[y[order], x[order]] = colour if np.isscalar(colour) else colour[order]
    return Image.fromarray(image)


def sheet(path, rows, bounds):
    font = ImageFont.load_default(size=17)
    panels = [(text, side(points, colour, bounds)) for text, points, colour in rows]
    width, height = panels[0][1].size
    frame = Image.new('RGB', (width, (height + 34) * len(rows)), 'white')
    draw = ImageDraw.Draw(frame)
    for index, (title, picture) in enumerate(panels):
        y = index * (height + 34)
        frame.paste(picture, (0, y + 34))
        draw.text((8, y + 6), title, fill='black', font=font)
    frame.save(path, quality=94, subsampling=0)


def leg_alternative(plan, native, chosen, other, points, joints, weights):
    old = np.asarray(chosen['heads'])
    target = np.asarray(other['heads'])
    donor = np.asarray(native['rest']).reshape(-1, 3)
    names = native['names']
    segments = plan['segments'] | plan['witnesses']
    change = np.broadcast_to(np.eye(4)[:3], (len(names), 3, 4)).copy()
    for i, name in enumerate(names):
        if not leg(name):
            continue
        _, _, end = segments[name]
        tip = donor[names.index(end)] if isinstance(end, str) else np.array(end)
        direction = tip - donor[i]
        axis = direction / np.linalg.norm(direction)
        scale = other['ratios'][i] / chosen['ratios'][i]
        change[i, :, :3] += (scale-1)*np.outer(axis, axis)
        change[i, :, 3] = target[i] - change[i, :, :3] @ old[i]
    surface = np.empty_like(points)
    for start in range(0, len(points), 32768):
        sl = slice(start, start + 32768)
        surface[sl] = apply(matrices(change, joints[sl], weights[sl]), points[sl])
    return surface


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    args = parser.parse_args()
    folder = HERE.parent / args.species
    plan = json.loads((folder / 'landmarks.json').read_text())
    work = args.scratch / 'proportions'
    native = json.loads((work / 'reference' / plan['family'] / 'rig.json').read_text())
    chosen, lengths, _ = skeleton(plan, native, plan['legLengths'])
    with np.load(args.scratch / 'high.npz') as high:
        fit = high['points']
        joints, weights = high['joints'], high['weights']
        bones = high['bones']
        source = read_glb(args.scan_dir / plan['source'])
        axes = np.asarray(plan['axes'], 'f4')
        scan = (source['points'] @ axes.T * high['scale'] + high['offset']).astype('f4')
        original_size = np.ptp(scan, axis=0)[[2, 1]]
        packed = json.loads((args.scratch / 'review' / 'shots.json').read_text())
        scan, _ = straightened_reference(plan, packed['rig'], scan, source['normals'] @ axes.T,
                                         joints, weights, high['scale'], high['offset'])
    idle = next(shot for shot in packed['shots'] if shot['name'] == 'profile')
    pose = np.asarray(idle['matrices']).reshape(-1, 3, 4)
    standing = np.empty_like(fit)
    for start in range(0, len(fit), 32768):
        sl = slice(start, start + 32768)
        standing[sl] = apply(matrices(pose, joints[sl], weights[sl]), fit[sl])
    alternatives = {plan['legLengths']: fit}
    for name in {'native', 'scan'} - alternatives.keys():
        trial, _, _ = skeleton(plan, native, name)
        alternatives[name] = leg_alternative(plan, native, chosen, trial, fit, joints, weights)
    ratios = {row['bone']: row['ratio'] for row in lengths}
    ratio = np.array([ratios[str(name)] for name in bones])
    dominant = joints[np.arange(len(fit)), weights.argmax(1)]
    t = np.clip((ratio[dominant] - 1) / .4, -1, 1)
    red, blue = np.maximum(t, 0), np.maximum(-t, 0)
    heat = np.stack([150 + 105*red - 100*blue, 150 - 100*np.abs(t), 150 + 105*blue - 100*red], axis=1).astype('u1')
    bounds = np.array([[p.min(axis=0)[[2, 1]], p.max(axis=0)[[2, 1]]] for p in (scan, standing, *alternatives.values())])
    frame = bounds[:, 0].min(axis=0) - .3, bounds[:, 1].max(axis=0) + .3
    out = folder / 'ref/review'
    sheet(out / 'deform.jpg', [
        ('Scan with head turn removed     ·     1 m grid', scan, 90),
        (f"Fitted high     ·     packed idle frame {idle['frame']}", standing, 90),
        ('Bone length against scan     ·     red longer, blue shorter     ·     full colour at 40%', standing, heat),
    ], frame)
    if len(alternatives) == 2:
        sheet(out / 'leg-options.jpg', [
            ('Scan leg lengths     ·     bind pose     ·     1 m grid', alternatives['scan'], 90),
            ('Native leg lengths     ·     bind pose     ·     same height and scale', alternatives['native'], 90),
        ], frame)
    print(f'Original scan {original_size[0]:.3f} m long, {original_size[1]:.3f} m high')
    rendered = [('Scan with head turn removed', scan), ('Fitted high at packed idle', standing)]
    pack = args.scratch / 'review'
    if (pack / 'rest.f32').exists():
        p = np.fromfile(pack / 'rest.f32', 'f4').reshape(-1, 3)
        j = np.fromfile(pack / 'joints.u8', 'u1').reshape(-1, 4)
        w = np.fromfile(pack / 'weights.f32', 'f4').reshape(-1, 4)
        rendered.append(('Packed level 0 at idle', apply(matrices(pose, j, w), p)))
    for name, points in [*rendered, *alternatives.items()]:
        length, height = np.ptp(points, axis=0)[[2, 1]]
        print(f'{name} {length:.3f} m long, {height:.3f} m high')


if __name__ == '__main__':
    main()
