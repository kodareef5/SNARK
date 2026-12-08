"""Set each scan render beside the pack's picture from the same camera: python review_pairs.py SCRATCH OUT.

Level shots are cut to the sword and its margin as a 1280 by 720 screen shows it, then enlarged whole pixels at a time.
"""
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont


# The width an enlarged level shot reaches at least, in pixels.
SHOWN = 640


def crop_box(images, background, margin=8):
    """The box around what differs from the background in any image, or a small one in the middle where none does."""
    ink = np.zeros(images[0].size[::-1], bool)
    for image in images:
        ink |= np.abs(np.asarray(image.convert('RGB'), 'i4') - background).sum(-1) > 6
    ys, xs = np.nonzero(ink)
    w, h = images[0].size
    if not len(xs):
        xs, ys = np.array([w // 2 - 8, w // 2 + 8]), np.array([h // 2 - 4, h // 2 + 4])
    return (max(0, xs.min() - margin), max(0, ys.min() - margin), min(w, xs.max() + margin + 1), min(h, ys.max() + margin + 1))


def main():
    scratch, out = map(Path, sys.argv[1:3])
    out.mkdir(parents=True, exist_ok=True)
    folder = scratch / 'review'
    plan = json.loads((folder / 'shots.json').read_text())
    background = np.array([round(c * 255) for c in plan['background']])
    font = ImageFont.load_default(size=18)
    for shot in plan['shots']:
        name = shot['name']
        scan = Image.open(folder / f'{name}-scan.png').convert('RGBA')
        under = Image.new('RGBA', scan.size, tuple(background) + (255,))
        scan = Image.alpha_composite(under, scan).convert('RGB')
        pack = Image.open(folder / f'{name}-pack.png').convert('RGB')
        if name.startswith('level'):
            box = crop_box([scan, pack], background)
            scan, pack = scan.crop(box), pack.crop(box)
            grow = max(1, -(-SHOWN // pack.size[0]))
            scan, pack = (i.resize((i.size[0] * grow, i.size[1] * grow), Image.NEAREST) for i in (scan, pack))
        w, h = pack.size
        sheet = Image.new('RGB', (2 * w + 4, h + 40), (24, 31, 33))
        sheet.paste(scan, (0, 40))
        sheet.paste(pack, (w + 4, 40))
        draw = ImageDraw.Draw(sheet)
        draw.text((12, 10), 'HY 3D scan, grip lengthened   /   Blender', fill='white', font=font)
        enlarged = f'   /   x{grow}' if name.startswith('level') else ''
        draw.text((w + 16, 10), f"Pack level {shot['level']}, desktop textures   /   {shot['distance']} m{enlarged}", fill='white', font=font)
        sheet.save(out / f'{name}.jpg', quality=92, subsampling=0)
        print(out / f'{name}.jpg')


if __name__ == '__main__':
    main()
