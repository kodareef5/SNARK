"""Satin ceramic, two charge controllers and their optical fibres."""

from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "items"))
from swatch_maps import grain, write_maps

folder = Path(__file__).parent / "tex"
folder.mkdir(exist_ok=True)
rng = np.random.default_rng(3829)
dust = grain(rng, 512, .62, .62)
wash = grain(rng, 512, 11, 11)
speck = np.maximum(dust-2.3, 0)
coat = 1.5*dust + 1.8*wash - speck*24
write_maps(folder, "porcelain", (218, 220, 216) + coat[..., None], .036*dust - .13*speck,
           .32+.02*dust+.045*wash+.11*speck, .16+.12*speck)


def controller(on):
    panel = Image.new("RGB", (512, 512), (7, 16, 22))
    d = ImageDraw.Draw(panel)
    ink = (175, 229, 253) if on else (120, 132, 132)
    edge = (75, 173, 209) if on else (65, 81, 88)

    def label(x, y, text, size, pigment):
        d.text((x, y), text, fill=pigment, font=ImageFont.load_default(size=size), anchor="lt")

    for y, name, count in ((0, "SOUL   /   CRYO", "72"), (150, "TEK   /   CRYO", "360")):
        label(34, y+28, name, 20, edge)
        label(34, y+68, "CHARGING" if on else "STANDBY", 44, ink)
        d.line((307, y+26, 307, y+100), edge, 2)
        label(330, y+28, "CAPACITY", 17, edge)
        label(326, y+65, count, 46, ink)
        for i in range(7):
            offset = y+27+11*i
            d.line((443, offset, 476, offset), edge if i else ink, 5)
    d.rectangle((0, 300, 511, 354), (99, 185, 246) if on else (20, 42, 50))
    d.rectangle((0, 355, 511, 404), (109, 240, 229) if on else (15, 50, 58))
    d.rectangle((0, 405, 511, 511), (25, 29, 30))
    label(26, 422, "SV    /    CRYOGENIC", 29, (157, 166, 165))
    label(27, 469, "REFRIGERATION     •     SERVICE", 16, (128, 147, 150))
    for i in range(37):
        x = 304 + 5*i
        d.line((x, 422, x, 485), (148, 155, 152), 1 + (i*i + i//2) % 4)
    y = np.arange(512)[:, None]
    light = np.where(y < 300, 2*np.cos(np.pi*y) + .8*dust, dust + wash + 10*np.sin(y*.12))
    write_maps(folder, "active" if on else "standby", np.asarray(panel) + light[..., None],
               dust*.014, .22+.017*wash+.012*dust, .28)


controller(True)
controller(False)
