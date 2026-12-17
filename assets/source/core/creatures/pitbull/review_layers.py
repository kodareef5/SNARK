"""Render the 256-pixel packed wear layer at each settled game stage."""

from functools import partial

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from frame import place, place_normals
from review import HERE, OUT, image, sample, setup
from paint import linear, srgb


def wounded(base, layer, rough, level):
    # surface.ts applies the alpha gate to the filtered sample in linear light.
    show = np.clip((level - 1 + layer[:, 3]) * 26, 0, 1)
    decay = np.clip(2 * level - 1, 0, 1)
    base = base + (layer[:, :3] - base) * show[:, None]
    grey = np.sum(base * [.2126, .7152, .0722], axis=1)
    base += (grey[:, None] * [1.04, .97, .86] - base) * (.55 * decay)
    rough = rough + (.32 - rough) * show * (1 - decay)
    return 255 * srgb(base * (1 - .3 * decay)), rough


def material(base, layer, level, uv, rough):
    return wounded(sample(base, uv), sample(layer, uv), rough, level)


def textures():
    with np.load(OUT / 'atlas.npz') as atlas:
        dog = dict(atlas)
    for key, filename in [('base', 'base'), ('bump', 'normal'), ('packed', 'packed')]:
        with Image.open(HERE / 'tex' / f'pitbull_{filename}.png') as picture:
            dog[key] = np.asarray(picture.convert('RGB'))
    # sRGB decoding precedes hardware bilinear filtering; alpha stays linear.
    base = linear(dog['base'].astype('f4') / 255)
    encoded = np.fromfile(OUT / 'round2/layer.rgba', 'u1').reshape(256, 256, 4)
    layer = encoded.astype('f4') / 255
    layer[:, :, :3] = linear(layer[:, :, :3])
    return dog, base, layer


def main():
    stages = ['Healthy', 'Hurt 1', 'Hurt 2', 'Hurt 3', 'Decay 1', 'Decay 2', 'Decay 3']
    body = (.04, -.025, .31)
    face = place([[-.215, .598, .30]])[0]
    views = [('Right flank', [-1, 0, .04], body, 1.01, 477),
             ('Left three-quarter', [1, -.85, .32], body, .98, 440),
             ('Face', place_normals([[0, 0, 1]])[0], face, .30, 307)]
    height, header, margin, gutter = 335, 42, 122, 4
    width = margin + sum(v[4] + gutter for v in views)
    sheet = Image.new('RGB', (width, header + len(stages) * (height + gutter)), '#f3f2ee')
    draw = ImageDraw.Draw(sheet)
    title = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 20)
    note = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 15)
    x = margin
    for name, _, _, _, w in views:
        draw.text((x + 10, 12), name, font=title, fill='#222b2d')
        x += w + gutter
    dog, base, layer = textures()
    scene, mesh = setup(dog)
    for stage, title_text in enumerate(stages):
        y = header + stage * (height + gutter)
        draw.text((12, y + 18), title_text, font=title, fill='#222b2d')
        if stage == 3:
            draw.text((12, y + 47), 'Fresh corpse', font=note, fill='#495256')
        surface = partial(material, base, layer, stage / 6)
        x = margin
        for _, direction, centre, span, w in views:
            shot = image(dog, scene, direction, centre, span, (w, height), 'paint', surface=surface)
            sheet.paste(shot, (x, y))
            x += w + gutter
    sheet.save(OUT / 'round2/hurt.png')


if __name__ == '__main__':
    main()
