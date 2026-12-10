"""Lay the review's pictures out as sheets: python ref/sheets.py OUT

OUT holds what review.ts and kit_views.py drew. The sheets are written beside them as sheet-*.png, and the atlas's
layout is drawn from low0.npz and tex/.
"""
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1])
PAPER, INK = '#f1f0e9', '#263b35'
# The kit's mesh as delivered, measured on 2026-12-09.
KIT = ('The kit as delivered: 169,678 triangles and 186,125 vertices on 84,383 points, 14,915 texture islands on 27% of '
       'three 4096 maps. It is over the 65,535 vertices one mesh may have, so the game draws it in four.')
record = json.loads((OUT / 'views.json').read_text())


def font(size):
    for path in ('/System/Library/Fonts/Helvetica.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            pass
    return ImageFont.load_default()


def shot(name, width):
    path = OUT / f'{name}.png'
    if not path.exists():
        return None
    image = Image.open(path).convert('RGB')
    return image.resize((width, round(image.height * width / image.width)), Image.Resampling.LANCZOS)


def as_drawn(image, tall):
    """The picture shrunk until the griffin stands `tall` pixels, then shown three times that size, texel for texel."""
    pixels = np.asarray(image).astype(int)
    apart = np.abs(pixels - pixels[2, 2]).sum(2) > 24
    rows = np.flatnonzero(apart.any(1))
    if not len(rows) or tall < 2:
        return None
    scale = tall / (rows[-1] - rows[0] + 1)
    small = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.Resampling.BOX)
    box = Image.fromarray(np.abs(np.asarray(small).astype(int) - pixels[2, 2]).sum(2) > 24).getbbox()
    small = small.crop((max(0, box[0] - 2), max(0, box[1] - 2), box[2] + 2, box[3] + 2))
    return small.resize((small.width * 3, small.height * 3), Image.Resampling.NEAREST)


def sheet(name, title, rows, width, notes=()):
    """Rows of (label, picture name or image, inset) cells, each `width` wide, under a title and lines of notes."""
    cells = [[(label, shot(what, width) if isinstance(what, str) else what, inset) for label, what, inset in row] for row in rows]
    height = max(image.height for row in cells for _, image, _ in row if image is not None)
    top = 52 + 24 * len(notes)
    page = Image.new('RGB', (width * max(len(row) for row in cells), top + len(cells) * (height + 30)), PAPER)
    draw = ImageDraw.Draw(page)
    draw.text((12, 10), title, font=font(26), fill=INK)
    for k, note in enumerate(notes):
        draw.text((12, 46 + 24 * k), note, font=font(17), fill=INK)
    for r, row in enumerate(cells):
        for c, (label, image, inset) in enumerate(row):
            x, y = c * width, top + r * (height + 30)
            draw.text((x + 8, y + 5), label, font=font(17), fill=INK)
            if image is None:
                continue
            page.paste(image, (x, y + 30))
            if inset is not None:
                page.paste(inset, (x + 8, y + 30 + image.height - inset.height - 8))
    page.save(OUT / f'sheet-{name}.png')
    print(f'sheets: {OUT / f"sheet-{name}.png"} {page.size}', flush=True)


def levels(time):
    rows = []
    for view in ('rest', 'folded', 'mantle', 'flight'):
        row = [(f'{view}: the kit, Blender', f'kit-{view}', None), ('the kit as delivered, in the game', f'old-{view}-{time}', None)]
        for k, level in enumerate(record['levels']):
            start = level['starts'][2]
            label = f"level {k}: {level['triangles']:,} triangles" + (', flat colour' if k >= record['flat'] else '')
            inset = None
            if k and start:
                label += f", from {start['from']:.0f} m on high"
                inset = as_drawn(Image.open(OUT / f'{view}-{time}-{k}.png').convert('RGB'), start['tall'])
            row.append((label, f'{view}-{time}-{k}', inset))
        rows.append(row)
    sheet(f'levels-{time}', f'The griffin at each level of detail, by {time}', rows, 560,
          ['Each level is drawn large, and in its corner as large as it stands where the high tier first draws it, three times over.'])


def layout():
    """The atlas's islands in colours of their own, with their count, the share of the atlas they cover and the vertices."""
    with np.load(HERE.parent / 'low0.npz') as low:
        uv, chart, tri, points = low['uv'].astype('f8'), low['chart'], low['tri'], len(low['points'])
    side = 1024
    colours = np.random.default_rng(7).integers(60, 250, (chart.max() + 1, 3))
    picture = Image.new('RGB', (side, side), '#1d1f21')
    draw = ImageDraw.Draw(picture)
    for corners, k in zip(uv, chart):
        draw.polygon([(u * side, (1 - v) * side) for u, v in corners], fill=tuple(int(c) for c in colours[k]))
    a, b = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    cover = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum() / 2
    vertices = len(np.unique(np.column_stack([tri.ravel(), np.rint(uv.reshape(-1, 2) * 65535)]), axis=0))
    return picture, int(chart.max() + 1), cover, vertices, points, len(uv)


def unwrap(picture, islands, cover, vertices, triangles):
    side = picture.width
    tex = HERE.parent / 'tex'
    pictures = [Image.open(tex / f'griffin_{role}.png').convert('RGB').resize((side, side), Image.Resampling.BOX)
                for role in ('base', 'normal', 'mask', 'mask2', 'packed')]
    sheet('unwrap', "The griffin's atlas", [
        [(f'{islands} islands cover {cover:.0%} of the atlas', picture, None), ('base colour, as stored: the first dyes turn it into the kit\'s colours', pictures[0], None),
         ('normal', pictures[1], None)],
        [('dye regions 0 to 2 in red, green, blue', pictures[2], None), ('dye regions 3 to 5 in red, green, blue', pictures[3], None),
         ('occlusion, roughness, metal', pictures[4], None)],
    ], side, [f'{triangles:,} triangles; texture seams make {vertices:,} vertices.'])


levels('day')
levels('night')
sheet('closeups', 'Close views of the finest level', [
    [(f'{view}: the kit, Blender', f'kit-{view}', None), ('the kit as delivered, in the game', f'old-{view}-day', None),
     ('the game, by day', f'{view}-day-0', None), ('the game, by night', f'{view}-night-0', None)]
    for view in ('head', 'rider', 'wing-edge', 'forefoot')], 800)
sheet('dyes', 'Each dye region changed in turn', [
    [("the kit's own colours", 'rest-day-0', None)] + [(f'region {k}', f'dye-{k}', None) for k in range(3)],
    [('all six', 'dye-all', None)] + [(f'region {k}', f'dye-{k}', None) for k in range(3, 6)],
    [(f'region {k} from behind', f'dye-{k}-back', None) for k in range(4)],
    [(f'region {k} from behind', f'dye-{k}-back', None) for k in range(4, 6)] + [('hurt', 'hurt', None), ('decayed', 'decay', None)],
], 700)
sheet('turntable', 'Turntable, finest level', [[(f'{around} degrees', f'turn-{around}', None) for around in row]
                                                 for row in ((0, 45, 90, 135), (180, 225, 270, 315))], 700)
picture, islands, cover, vertices, points, triangles = layout()
unwrap(picture, islands, cover, vertices, triangles)
finest = record['levels'][0]
sheet('owner', 'The griffin: the kit as delivered beside the game asset', [
    [(f'{view}: the kit as delivered, drawn by the game', f'old-{view}-day', None), (f'{view}: the game asset', f'{view}-day-0', None)]
    for view in ('rest', 'folded', 'flight', 'head', 'rider')], 1200, [
    KIT,
    f"The game asset: {finest['triangles']:,} triangles and {finest['vertices']:,} vertices on {points:,} points, {islands} islands on "
    f"{cover:.0%} of one 2048 atlas, {len(record['levels'])} levels down to {record['levels'][-1]['triangles']:,} triangles, six dye regions.",
])
