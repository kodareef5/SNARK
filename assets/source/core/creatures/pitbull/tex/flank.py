"""Compare the lateral flank under the review sheet's fixed, neutral light."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'carbonemys/tex'))
from paint import linear, srgb
from sculpt_transfer import sample

ROOT = HERE.parents[5]
OUT = ROOT / 'var/pitbull'
STUDIO = ROOT / 'assets/raw/generated/pitbull-v2-render.png'

# Both rectangles lie between the last ribs and the hip, above the tuck.
FLANK = (345, 175, 383, 200)
STUDIO_FLANK = (809, 307, 895, 361)
WHITE = (140, 257, 149, 264)
STUDIO_WHITE = (360, 467, 389, 478)
LUMA = np.array([.2126, .7152, .0722])

# The first review sheet supplies the baseline when rebuilding from the raw sculpt.
FIRST_FLANK = [74.22736842, 73.82842105, 76.45894737]


def samples(image, rect):
    return np.asarray(image.crop(rect).convert('RGB'), dtype=float) / 255


def mean_rgb(colour):
    return (255*colour.mean(axis=(0, 1))).round(2).tolist()


def white_luminance(image, rect):
    return np.einsum('...c,c->...', linear(samples(image, rect)), LUMA).mean()


def unlit_torso(atlas_path, base_path):
    with np.load(atlas_path) as atlas, Image.open(base_path) as picture:
        keep = atlas['role'] == 'coat'
        p = atlas['pos'][atlas['tri'][keep]]
        uv = atlas['uv'][keep]
        base = np.asarray(picture.convert('RGB'))
    cross = np.cross(p[:, 1]-p[:, 0], p[:, 2]-p[:, 0])
    area2 = np.linalg.norm(cross, axis=1)
    mid = np.abs(p[:, :, 1].mean(axis=1)) <= .07
    # Three interior samples per triangle avoid favouring one set of atlas edges.
    sites = np.eye(3)*.5 + 1/6
    uvs = np.einsum('sc,fcd->fsd', sites, uv)
    colour = sample(base, uvs.reshape(-1, 2)).reshape(-1, 3, 3).mean(axis=1)
    values = dict(unit='mean sRGB 0-255', area='Coat triangles weighted by area, |centroid Y| <= 0.07 m, '
                  'outward normal Z >= 0.78 (back) or <= -0.78 (belly)')
    for name, sign in [('back_srgb', 1), ('belly_srgb', -1)]:
        selected = mid & (sign*cross[:, 2] >= .78*area2) & (area2 > 0)
        rgb = np.average(colour[selected], weights=area2[selected], axis=0)
        values[name] = rgb.astype(float).round(2).tolist()
    return values


def measure(painted, before=None):
    before_srgb = np.round(FIRST_FLANK, 2).tolist()
    if before:
        with Image.open(before) as old:
            before_srgb = mean_rgb(samples(old, FLANK))
    with Image.open(STUDIO) as studio:
        flank = samples(studio, STUDIO_FLANK)
        studio_white_y = white_luminance(studio, STUDIO_WHITE)
    with Image.open(painted) as current:
        final_srgb = mean_rgb(samples(current, FLANK))
        white_y = white_luminance(current, WHITE)
    # One exposure scalar from the white chest preserves the photographed coat hue.
    gain = white_y/studio_white_y
    matched = srgb(linear(flank)*gain)
    return dict(
        flank_rect=FLANK, studio_flank_rect=STUDIO_FLANK, white_rect=WHITE, studio_white_rect=STUDIO_WHITE,
        before_srgb=before_srgb, studio_srgb=mean_rgb(flank), studio_matched_srgb=mean_rgb(matched),
        final_srgb=final_srgb, studio_exposure_ev=round(float(np.log2(gain)), 4),
    )


def comparison(painted, result, destination):
    sheet = Image.new('RGB', (1228, 594), '#f3f4f2')
    draw = ImageDraw.Draw(sheet)
    heading = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 21)
    label = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 17)
    ink, gold, cyan = '#263237', '#ffbd51', '#31cfe0'
    exposure = result['studio_exposure_ev']
    panels = [
        (STUDIO, (0, 0, 1536, 1024), STUDIO_FLANK, STUDIO_WHITE, 'studio_matched_srgb',
         f'Studio reference at {exposure:+.2f} EV'),
        (painted, (0, 30, 590, 500), FLANK, WHITE, 'final_srgb', 'Revised mesh, side view'),
    ]
    for i, (path, crop, flank, white, key, title) in enumerate(panels):
        left = 16 + 606*i
        draw.text((left, 11), title, font=heading, fill=ink)
        with Image.open(path) as source:
            pic = source.crop(crop).convert('RGB')
        if path == STUDIO:
            lut = np.rint(255*srgb(linear(np.arange(256)/255)*2**exposure)).astype('u1')
            pic = pic.point(lut.tolist()*3)
        pic.thumbnail((590, 470), Image.Resampling.LANCZOS)
        x, y = left + (590-pic.width)//2, 44 + (470-pic.height)//2
        sheet.paste(pic, (x, y))
        for box, colour in [(flank, gold), (white, cyan)]:
            a, b, c, d = box
            sx, sy = pic.width/(crop[2]-crop[0]), pic.height/(crop[3]-crop[1])
            x0, y0 = x+round((a-crop[0])*sx), y+round((b-crop[1])*sy)
            x1, y1 = x+round((c-crop[0])*sx), y+round((d-crop[1])*sy)
            draw.rectangle((x0-3, y0-3, x1+2, y1+2), outline=ink, width=3)
            draw.rectangle((x0-2, y0-2, x1+1, y1+1), outline=colour, width=2)
        rgb = result[key]
        draw.rectangle((left, 524, left+85, 553), fill=tuple(round(c) for c in rgb), outline=ink)
        numbers = ', '.join(f'{c:.1f}' for c in rgb)
        draw.text((left+99, 529), f'Flank mean sRGB ({numbers})', font=label, fill=ink)
    for x, colour, name in [(16, gold, 'Flank sample'), (180, cyan, 'White chest used to match exposure')]:
        draw.rectangle((x, 570, x+16, 581), outline=ink, width=3)
        draw.rectangle((x+1, 571, x+15, 580), outline=colour, width=2)
        draw.text((x+25, 565), name, font=label, fill=ink)
    sheet.save(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--painted', type=Path, default=OUT / 'painted.png')
    parser.add_argument('--before', type=Path, help='Remeasure the archived first review sheet')
    parser.add_argument('--atlas', type=Path, default=OUT / 'atlas.npz')
    parser.add_argument('--base', type=Path, default=HERE / 'pitbull_base.png')
    parser.add_argument('--output', type=Path, default=OUT / 'colour-metrics.json')
    parser.add_argument('--picture', type=Path, default=OUT / 'flank.png')
    args = parser.parse_args()
    result = measure(args.painted, args.before)
    result['unlit_torso'] = unlit_torso(args.atlas, args.base)
    lines = [f'  "{key}": {json.dumps(value)}' for key, value in result.items()]
    args.output.write_text('{\n'+',\n'.join(lines)+'\n}\n')
    comparison(args.painted, result, args.picture)
