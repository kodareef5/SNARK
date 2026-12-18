"""Roll plate, clinker, mill scale and the castings around the charging arch."""

from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

dest = Path(__file__).resolve().parent
sys.path.insert(0, str(dest.parents[2] / "items"))
from swatch_maps import grain, write_maps

rng = np.random.default_rng(17983)


def clip(v):
    return np.clip(v, 0, 1)


def tint(base, tone, weight):
    return base + (tone-base)*weight[..., None]


def iron():
    y, x = np.mgrid[:512, :512]
    flecks = grain(rng, 512, .38, .38)
    flake = grain(rng, 512, 1.7, 2)
    streak = grain(rng, 512, 2, 37)
    oil = grain(rng, 512, 23, 42)
    drift = grain(rng, 512, 6, 8)
    pits = clip(flecks + flake*.44 - 1.65)
    oil -= oil.mean()
    oxide = clip(.46*oil + .38*streak + .21*drift + .2*flake + .16*flecks - .73)
    speck = 5*flecks + 4*streak + 3*flake + 6*oil + 3*drift
    colour = (71, 74, 75) + speck[..., None]
    colour = tint(colour, (124, 70, 40)+speck[..., None]*.38, oxide)
    colour = tint(colour, (24, 24, 21), pits*.72)
    relief = .061*flecks + .07*flake + .08*oxide - .29*pits
    grit = .51 + .08*oil + .045*flecks + .21*oxide
    metal = .82 - .61*oxide - .35*pits
    # A discontinuous bead runs down the lap of each rolled plate.
    seam = np.abs(x - 256 + 1.1*drift)
    groove = np.exp(-((seam-4.5)/1.6)**2)
    bead = np.exp(-(seam/3.5)**2)*(.73+.18*np.cos(.77*y+flake*.4-seam*.37))
    patina = np.exp(-seam/21)
    colour += ((35*bead-33*groove)[..., None] + (15, -3, -7)*patina[..., None])
    write_maps(dest, "scale", colour, relief + .66*bead - .25*groove, grit, metal,
               .97-.14*pits-.34*groove)

    # Every trim strip tiles along its length. Its lower edge sits in the dirtier recess.
    cut = grain(rng, 512, 19, .43)
    edge = np.clip(((y % 104)-80)/18, 0, 1)
    shade = (1-.34*edge)[..., None]
    rust = (112, 62, 39) + (speck*.87 + 4*drift)[..., None]
    bright = (157, 151, 140) + (speck*.67+6*cut)[..., None]
    fireclay = (173, 130, 84) + (speck*1.4+8*drift-60*pits)[..., None]
    slag = (28, 29, 28) + (speck*.6)[..., None]
    trims = np.select([(y < 104)[..., None], (y < 208)[..., None], (y < 312)[..., None]],
                      [tint(bright, rust, oxide*.63), tint(rust, bright, clip(.24*drift+.36*flake+.18*flecks-.52)*.75), fireclay],
                      default=slag)
    trims *= shade
    relief = np.where(y < 104, .027*cut + relief*.44, np.where(y < 208, relief, relief*1.6))
    grit = np.where(y < 104, .35+.20*oxide+.05*oil, np.where(y < 208, .61+.065*flake, .83+.05*oil))
    metal = np.where(y < 104, .91-.6*oxide, np.where(y < 208, .48+.1*flake, .05))

    sign = Image.new("RGB", (512, 116), (38, 39, 37))
    d = ImageDraw.Draw(sign)
    brass, ink, chalk = (221, 161, 55), (28, 25, 21), (186, 180, 157)

    def label(x, y, text, size, rgb):
        d.text((x, y), text, font=ImageFont.load_default(size=size), anchor="mm", fill=rgb)

    d.rectangle((7, 9, 202, 108), fill=brass)
    d.rectangle((12, 14, 197, 103), outline=ink, width=3)
    d.polygon([(48, 22), (19, 81), (77, 81)], outline=ink, width=4)
    label(48, 57, "!", 34, ink)
    label(135, 42, "HOT", 33, ink)
    label(135, 71, "SURFACE", 23, ink)
    d.rectangle((214, 9, 392, 107), outline=chalk, width=3)
    label(303, 44, "F-27", 46, chalk)
    d.line((225, 70, 382, 70), chalk, width=2)
    label(303, 86, "BLAST   /   FURNACE", 13, chalk)
    d.ellipse((407, 9, 504, 106), fill=chalk, outline=ink, width=3)
    for j in range(31):
        a = (135+j*9)*np.pi/180
        r = 30 if not j%5 else 36
        d.line((455+r*np.cos(a), 57+r*np.sin(a), 455+41*np.cos(a), 57+41*np.sin(a)),
               fill=(180, 44, 28) if j > 23 else ink, width=2)
    d.line((449, 68, 467, 29), ink, width=4)
    d.ellipse((450, 52, 460, 62), fill=ink)
    trims[396:] = np.asarray(sign) + speck[396:, :, None]
    trims = tint(trims, rust, clip(pits+.18*oxide)*.63)
    write_maps(dest, "foundry", trims, relief, grit, metal, .97-.15*pits)


def clinker():
    y, x = np.mgrid[:256, :256]
    ash = grain(rng, 256, .4, .4)
    crust = grain(rng, 256, 2.4, 2.5)
    heat = grain(rng, 256, 16, 15)
    a = x + 3.2*grain(rng, 256, 4, 4) + ash
    b = y + 3.2*grain(rng, 256, 4, 4) + ash
    nearest = np.full((256, 256), 512.)
    next_cell = nearest.copy()
    for i, j in rng.uniform(0, 256, (93, 2)):
        r = np.hypot((a-i+128) % 256-128, (b-j+128) % 256-128)
        next_cell = np.minimum(next_cell, np.maximum(r, nearest))
        nearest = np.minimum(nearest, r)
    gap = np.exp(-.41*(next_cell-nearest))
    light = clip(.22 + .73*gap + .12*heat + .135*crust + .046*ash)
    black = (39, 35, 33) + (4*ash+5*crust+4*heat-24*gap)[..., None]
    hot = np.stack((20+316*light, 9+165*light**2.6, 5+66*light**4), axis=-1)
    for name, colour in (("cinder", black), ("molten", hot)):
        write_maps(dest, name, colour, .067*ash+.091*crust-.62*gap, .82-.13*gap, .07, .91-.23*gap)


iron()
clinker()
