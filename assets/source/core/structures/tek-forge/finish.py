"""A periodic convection pattern for the melt, optical strips and the operator's panel."""
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "items"))
from swatch_maps import grain, write_maps

folder = Path(__file__).parent / "tex"
folder.mkdir(exist_ok=True)
rng = np.random.default_rng(6731)
y, x = np.mgrid[:512, :512]
dust = grain(rng, 512, .38, .38)
swell = grain(rng, 512, 28, 20)
eddy = grain(rng, 512, 7, 5)
warp = swell * 16 + eddy * 2
u = np.rint(x + 13 * swell + 7 * eddy).astype(int) % 512
v = np.rint(y + warp + 12 * np.sin(x * np.pi / 64 + swell)).astype(int) % 512
ripple = grain(rng, 512, 11, 1.4)[v, u]
flow = grain(rng, 512, 45, 6)[v, u]
scale = grain(rng, 512, 4.5, 1.3)[v, u]
fracture = np.exp(-abs(flow+.22*scale)*11)
heat = .695 + .28*flow + .14*ripple + .1*eddy + .063*scale + .04*dust + .36*fracture
heat -= .27*((y-144)/144)**2
slag = np.clip((.57-heat)*7, 0, 1)
stops = [0, .33, .47, .57, .72, .93, 1.15]
spectrum = [(18, 15, 18), (34, 22, 21), (73, 28, 14), (184, 42, 4),
            (255, 97, 12), (255, 185, 56), (255, 239, 179)]
lava = np.stack([np.interp(heat, stops, row) for row in zip(*spectrum)], axis=-1)


def make(on):
    img = Image.new("RGB", (512, 512), (6, 15, 22))
    d = ImageDraw.Draw(img)
    ink = (171, 237, 255) if on else (132, 146, 144)
    line = (42, 150, 177) if on else (68, 83, 84)
    accent = (248, 157, 60) if on else (156, 103, 64)

    def label(x, y, name, size, colour):
        d.text((x, y), name, fill=colour, font=ImageFont.load_default(size=size), anchor="lt")

    d.rectangle((0, 296, 127, 332), (62, 220, 251) if on else (20, 42, 47))
    d.rectangle((0, 337, 127, 366), (255, 123, 31) if on else (62, 33, 19))
    for i in range(4):
        t = i*11 + 157
        d.polygon([(t, 344), (t+7, 344), (t+20, 319), (t+13, 319)], accent)
    label(224, 319, "F O U N D R Y", 28, ink)
    d.line((423, 313, 423, 350), line, 2)
    label(442, 319, "T3", 27, line)
    label(25, 390, "TEK   /   INDUCTION", 19, line)
    label(23, 427, "ONLINE" if on else "OFFLINE", 42, ink)
    for j in range(3):
        h = 6 + j*6
        d.rectangle((199+j*10, 454-h, 204+j*10, 454), accent if on else line)
    d.line((252, 392, 252, 485), line, 2)
    for i, (feed, product) in enumerate([("ORE", "INGOT"), ("OIL + HIDE", "GAS"), ("WOOD", "CHARCOAL")]):
        row = 393+31*i
        label(267, row, feed, 16, ink)
        label(369, row-1, ">", 17, accent)
        label(395, row, product, 16, ink)
    d.line((24, 479, 223, 479), line, 2)
    paint = np.array(img, dtype=float)
    paint[:292] = lava[:292] if on else (15, 24, 26)
    paint += ((1.2*dust + np.where(y > 380, 2*np.sin(y*2.3), 0)))[..., None]
    cast = (y < 292) & on
    write_maps(folder, "hot" if on else "dark", paint, np.where(cast, .21*slag+.024*ripple, 0) + .013*dust,
               np.where(cast, .31+.28*slag, .21) + .017*dust, np.where(cast, .65, .25))


make(False)
make(True)
