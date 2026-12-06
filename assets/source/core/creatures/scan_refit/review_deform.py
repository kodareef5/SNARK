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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    args = parser.parse_args()
    folder = HERE.parent / args.species
    plan = json.loads((folder / 'landmarks.json').read_text())
    work = args.scratch / 'proportions'
    chosen = work / plan['legLengths']
    with np.load(args.scratch / 'high.npz') as high:
        fit = high['points']
        joints, weights = high['joints'], high['weights']
        bones = high['bones']
        scan = read_glb(args.scan_dir / plan['source'])['points'] @ np.asarray(plan['axes']).T
        scan = scan * high['scale'] + high['offset']
    shots = json.loads((args.scratch / 'review' / 'shots.json').read_text())['shots']
    idle = next(shot for shot in shots if shot['name'] == 'profile')
    pose = np.asarray(idle['matrices']).reshape(-1, 3, 4)
    standing = np.empty_like(fit)
    for start in range(0, len(fit), 32768):
        sl = slice(start, start + 32768)
        standing[sl] = apply(matrices(pose, joints[sl], weights[sl]), fit[sl])
    alternatives = {plan['legLengths']: fit}
    for name in {'native', 'scan'} - alternatives.keys():
        trial = work / name / 'high.npz'
        if trial.is_file():
            with np.load(trial) as high:
                alternatives[name] = high['points']
    lengths = json.loads((chosen / 'lengths.json').read_text())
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
        ('Generated scan     ·     1 m grid', scan, 90),
        (f"Tek idle     ·     frame {idle['frame']}", standing, 90),
        ('Bone length against scan     ·     red longer, blue shorter     ·     full colour at 40%', standing, heat),
    ], frame)
    if len(alternatives) == 2:
        sheet(out / 'leg-options.jpg', [
            ('Scan leg lengths     ·     bind pose     ·     1 m grid', alternatives['scan'], 90),
            ('Native leg lengths     ·     bind pose     ·     same height and scale', alternatives['native'], 90),
        ], frame)
    for name, points in [('Generated scan', scan), ('Packed idle', standing), *alternatives.items()]:
        length, height = np.ptp(points, axis=0)[[2, 1]]
        print(f'{name} {length:.3f} m long, {height:.3f} m high')


if __name__ == '__main__':
    main()
