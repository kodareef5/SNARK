"""Draw the proxy at one scale against decimetre grid lines."""

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from frame import FLOOR, JAW, MID_X, ORIGIN, SCALE, TAIL

OUT = Path(__file__).resolve().parents[5] / 'var/anglerfish'


def main():
    data = np.load(OUT / 'proxy.npz')
    pos, tri = data['pos'], data['tri']
    size = 220
    im = Image.new('RGB', (1490, 920), '#1c2933')
    draw = ImageDraw.Draw(im)
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 22)
    normals = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]])
    normals /= np.maximum(1e-12, np.linalg.norm(normals, axis=1)[:, None])
    for title, right, up, origin, box in [
            ('Side', (0, 1, 0), (0, 0, 1), (445, 390), (22, 64, 862, 412)),
            ('Front', (1, 0, 0), (0, 0, 1), (1170, 390), (880, 64, 1465, 412)),
            ('Top', (0, 1, 0), (-1, 0, 0), (445, 680), (22, 476, 862, 894))]:
        depth = np.cross(right, up)
        xy = np.column_stack([(pos * right).sum(1), -(pos * up).sum(1)]) * size + origin
        order = np.argsort(((pos * depth).sum(1))[tri].mean(1))
        light = .52 * np.array(depth) + .78 * np.array(up) - .30 * np.array(right)
        value = np.clip((normals * light).sum(1), -.3, 1) * 61 + 132
        for face, g in zip(tri[order], value[order]):
            draw.polygon([tuple(p) for p in xy[face]], fill=(int(g * .92), int(g), int(g * 1.05)))
        layer = Image.new('RGBA', im.size)
        grid = ImageDraw.Draw(layer)
        x0, y0, x1, y1 = box
        for x in range(origin[0] - 1100, x1 + 1, size // 10):
            if x >= x0:
                grid.line((x, y0, x, y1), fill=(163, 200, 213, 40 if x != origin[0] else 126))
        for y in range(origin[1] - 1100, y1 + 1, size // 10):
            if y >= y0:
                grid.line((x0, y, x1, y), fill=(163, 200, 213, 40 if y != origin[1] else 126))
        im.paste(layer, mask=layer.getchannel('A'))
        draw.text((x0, y0 - 35), title, font=font, fill='white')
    draw.text((920, 560), 'Anglerfish   /   rest frame', font=font, fill='white')
    draw.text((920, 600), 'Grid  0.10 m     Jaw to tail  3.00 m', font=font, fill='#b2cdd1')
    im.save(OUT / 'frame.png')


def mark_ready():
    (OUT / 'PHASE1-DONE').write_text(
        f'Raw jaw z {JAW}, tail z {TAIL}, floor y {FLOOR}, midline x {MID_X}.\n'
        f'Raw glTF origin {ORIGIN.tolist()}. Scale {SCALE:.10f} metres per unit.\n'
        'Raw +Z faces forward. Blender (x, y, z) = scaled (raw x, -raw z, raw y) after centring.\n'
        'Jaw y=-1.5, tail y=1.5. The chin sits at z=0.\n')


if __name__ == '__main__':
    main()
    mark_ready()
