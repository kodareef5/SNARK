"""Draw the pack beside the scan and audit every packed animation frame."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def raster(path, name, size):
    return Image.frombytes('RGBA', size, (path / (name + '.rgba')).read_bytes()).convert('RGB')


def pair(path, first, second, labels):
    width, height = first.size
    image = Image.new('RGB', (2 * width + 2, height + 43), (24, 31, 33))
    image.paste(first, (0, 43))
    image.paste(second, (width + 2, 43))
    title = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=17)
    for x, text in zip((14, width + 16), labels):
        title.text((x, 12), text, fill='white', font=font)
    image.save(path, quality=95, subsampling=0)


def gait_sheet(path, shot, size):
    width, height = size
    frames = shot['frames']
    rows = (len(frames) + 1) // 2
    image = Image.new('RGB', (2 * width + 2, rows * (height + 34)), (24, 31, 33))
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=17)
    for i, frame in enumerate(frames):
        x, y = i % 2 * (width + 2), i // 2 * (height + 34)
        name = shot['name']
        image.paste(raster(path, f'{name}-{frame}', size), (x, y + 34))
        draw.text((x + 14, y + 6), f"{shot['clip'].capitalize()}   /   frame {frame}", fill='white', font=font)
    image.save(path / (shot['name'] + '-frames.jpg'), quality=95, subsampling=0)


def together(path, config):
    plan = json.loads((path / 'shots.json').read_text())
    size = plan['width'], plan['height']
    background = tuple(int(round(c * 255)) for c in plan['background'])
    placed = json.loads((path / 'placement.json').read_text())
    scan_label = 'Scan with head turn removed' if placed.get('headTurnRemoved') else 'Original scan pose'
    for shot in plan['shots']:
        name = shot['name']
        high = Image.open(path / (name + '-high.png')).convert('RGBA')
        reference = Image.new('RGB', size, background)
        reference.paste(high, mask=high.getchannel('A'))
        origin = scan_label if name in ('profile', 'quarter', 'head', 'frill-side', 'frill-above') else 'Fitted high mesh'
        pair(path / (name + '.jpg'), reference, raster(path, name, size),
             (origin + '   /   Blender', f"Desktop BC   /   {name.capitalize()}   /   {shot['clip']} frame {shot['frame']}"))
        if shot.get('frames'):
            gait_sheet(path, shot, size)
    for name in config['glassShots']:
        pair(path / ('glass-' + name + '.jpg'), raster(path, 'day-' + name, size), raster(path, 'night-' + name, size),
             ('Day   /   12:00', 'Night   /   00:00'))
    if all((path / (name + '.jpg')).exists() for name in ('frill-side', 'frill-above')):
        with Image.open(path / 'frill-side.jpg') as side, Image.open(path / 'frill-above.jpg') as above:
            sheet = Image.new('RGB', (side.width, side.height + above.height))
            sheet.paste(side, (0, 0))
            sheet.paste(above, (0, side.height))
            sheet.save(path / 'frill-views.jpg', quality=95, subsampling=0)


def differences(reference, candidate):
    ref = np.asarray(reference, dtype='i2')
    body = (ref != ref[0, 0]).any(axis=2)
    delta = np.abs(np.asarray(candidate, dtype='i2') - ref)[body]
    most = delta.max(axis=1)
    return dict(mean=float(delta.mean()), p95=float(np.percentile(most, 95)),
                p99=float(np.percentile(most, 99)), over8=float((most > 8).mean()))


def compare(path, config, before):
    plan = json.loads((path / 'shots.json').read_text())
    size = plan['width'], plan['height']
    stats = {}
    for name in config['surfaceShots']:
        reference = raster(path, 'all-512-' + name, size)
        stats[name] = {}
        roles = ['mro-256', 'mask-256', 'mask2-256']
        for role in roles + (['untreated'] if before else []):
            candidate = raster(path, role + '-' + name, size)
            stats[name][role] = differences(reference, candidate)
            if role == 'untreated' and name == config['surfaceShots'][0]:
                pair(path / 'normal-blocks.jpg', candidate, reference, ('Desktop BC   /   Before block softening',
                                                                      'Desktop BC   /   After block softening'))
        night = raster(path, 'all-512-night-' + name, size)
        stats[name]['mask2-256-night'] = differences(night, raster(path, 'mask2-256-night-' + name, size))
    for role, label in [('mro', 'Occlusion, roughness and metal'), ('mask', 'Dye regions 0–2'), ('mask2', 'Dye regions 3–5')]:
        first = Image.new('RGB', (size[0], 2 * size[1]))
        second = first.copy()
        for i, name in enumerate(config['surfaceShots'][:2]):
            first.paste(raster(path, 'all-512-' + name, size), (0, i * size[1]))
            second.paste(raster(path, role + '-256-' + name, size), (0, i * size[1]))
        pair(path / ('tops-' + role + '.jpg'), first, second, (label + '   /   512', label + '   /   256'))
    (path / 'texture-view-errors.json').write_text(json.dumps(stats, indent=2))
    print(json.dumps(stats, indent=2), flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('species')
    ap.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    ap.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    ap.add_argument('--only', choices=['high', 'pack', 'pairs', 'audit', 'trials', 'normal-cap'])
    ap.add_argument('--before-normal', type=Path, help='compare the unconditioned normal in the texture trials')
    args = ap.parse_args()
    directory, scratch = HERE.parent / args.species, args.scratch.resolve()
    review = scratch / 'review'
    config = json.loads((directory / 'review.json').read_text())
    if args.only in (None, 'pack', 'high', 'trials', 'normal-cap'):
        cmd = ['bun', str(HERE / 'review.ts'), args.species, str(scratch)]
        if args.only == 'high':
            cmd.append('--cameras')
        if args.only == 'trials':
            cmd.append('--trials')
            if args.before_normal:
                cmd.extend(['--before-normal', str(args.before_normal.resolve())])
        if args.only == 'normal-cap':
            cmd.append('--normal-cap')
        subprocess.run(cmd, check=True)
    if args.only == 'trials':
        compare(review, config, args.before_normal)
    if args.only == 'normal-cap':
        shots = json.loads((review / 'shots.json').read_text())
        size = shots['width'], shots['height']
        for name in config['glassShots']:
            full = raster(review, 'normal-full-' + name, size)
            small = raster(review, 'normal-half-' + name, size)
            pair(review / ('normal-cap-' + name + '.jpg'), full, small,
                 ('Desktop BC   /   Stored normal', 'Desktop BC   /   Half-size normal'))
            print(name, json.dumps(differences(full, small)))
    if args.only in (None, 'high'):
        plan = json.loads((directory / 'landmarks.json').read_text())
        with np.load(scratch / 'high.npz') as high:
            placement = dict(scale=float(high['scale']), offset=high['offset'].tolist(), headTurnRemoved=bool(plan.get('posture')))
        (review / 'placement.json').write_text(json.dumps(placement))
        subprocess.run(['blender', '-b', '-t', '4', '--factory-startup', '--python-exit-code', '1',
                        '--python', str(HERE / 'review_blender.py'), '--', str(scratch),
                        str(args.scan_dir / plan['source']), str(directory)], check=True)
    if args.only in (None, 'pairs'):
        together(review, config)
    if args.only in (None, 'audit'):
        from review_motion import audit
        from review_rider import check_rider
        failures = audit(review, directory) + check_rider(review, directory)
        if failures:
            sys.exit('\n'.join(failures))


if __name__ == '__main__':
    main()
