"""Instrument glass for the archive and the single-channel drive."""

from math import cos, pi, sin
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parents[1] / "items"))
from swatch_maps import grain, write_maps

folder = here / "tex"
folder.mkdir(exist_ok=True)
rng = np.random.default_rng(293)
size = 512
y, x = np.mgrid[:size, :size]
glass = grain(rng, size, 26, 39)
grainy = grain(rng, size, .62, .48)
halo = np.exp(-((x-156)**2+(y-229)**2)/12900)
image = Image.new("RGB", (size, size))
d = ImageDraw.Draw(image)
white = (190, 221, 226)
active = (78, 199, 214)
dim = (55, 100, 110)
amber = (211, 147, 73)
rule = (17, 43, 52)


def caption(x, y, text, scale=11, color=dim):
    d.text((x, y), text, font=ImageFont.load_default(size=scale), fill=color, anchor="lt")


def ticks(x, y, n, dx, dy):
    for i in range(n):
        length = 7 if i%5 == 0 else 3
        u, v = x+dx*i, y+dy*i
        d.line((u, v, u+(length if dy else 0), v+(length if dx else 0)), dim)


caption(33, 39, "T E K    /    V T  -  0 7", 11, active)
caption(200, 39, "SOLID STATE", 11)
d.line((33, 60, 279, 60), dim)
caption(31, 79, "Vault", 34, white)
caption(33, 116, "SECURE ARCHIVE", 11)
for k in range(4):
    d.rectangle((239+10*k, 88, 244+10*k, 103), active if k != 3 else amber)
for i in range(-5, 6):
    for j in range(-5, 6):
        d.point((156+20*i, 236+19*j), dim)
ticks(34, 156, 41, 0, 4)
ticks(272, 156, 41, 0, 4)
for k in range(60):
    a = k*pi/30
    v = 99 if k%5 else 104
    d.line((156+96*cos(a), 236+96*sin(a), 156+v*cos(a), 236+v*sin(a)), dim)
for i in range(6):
    y0 = 256-i*12
    left, right = (88, y0), (224, y0)
    bottom, top = (156, y0+33), (156, y0-33)
    color = white if i == 5 else active if i == 4 else dim
    d.polygon([left, bottom, right, top], fill=(7, 22, 31), outline=color)
    d.line([left, (88, y0+5), (156, y0+38), (224, y0+5), right], dim)
    d.line([bottom, (156, y0+38)], active)
    d.line([(96, y0+8), (109, y0+14)], amber if i == 4 else active, 2)
for i in range(-2, 3):
    d.line([(156+i*9-26, y0+i*4+13), (156+i*9+26, y0+i*4-13)], dim)
d.line((33, 348, 279, 348), dim)
caption(34, 377, "ARCHIVE  /  LOCAL", 12, dim)
caption(32, 409, "Standby", 24, white)
caption(34, 448, "APPROACH FOR ACCESS", 10, active)
caption(327, 33, "SINGLE   /   CHANNEL", 11, active)
caption(326, 57, "CACHE", 27, white)
d.line((327, 99, 489, 99), dim)
diffuse = np.asarray(image, dtype=float)
glow = np.asarray(image.filter(ImageFilter.GaussianBlur(3)), dtype=float)
base = diffuse + .26*glow + np.array([6, 12, 16]) + halo[..., None]*[0, 20, 25]
base *= (1+.025*np.sin(y*pi/2)+.013*grainy)[..., None]
write_maps(folder, "display", base, .006*grainy+.03*glass, .21+.022*glass+.012*grainy, .19)
