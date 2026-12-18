"""Periodic finishes for the machines and the cut faces of their fuel."""
from math import pi
from pathlib import Path
import sys
import numpy as np

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent.parent / "items"))
from swatch_maps import grain, write_maps

folder = here / "tex"
folder.mkdir(exist_ok=True)
rng = np.random.default_rng(4220)
tau = 2 * pi
side = 256
y, x = (np.mgrid[:side, :side] + 0.5) / side


def edge(d, w):
    return np.clip(1.5 - np.abs(d) / w, 0, 1)


def line(t, w):
    return edge((t + 0.5) % 1 - 0.5, w)


def tint(colour, level):
    return np.array(colour) * level[..., None]


def coat(name, tone, rough, metal, dark):
    brush = grain(rng, side, 0.24, 21)
    dust = grain(rng, side, 0.19, 0.19)
    haze = grain(rng, side, 9, 19)
    scratch = np.clip(grain(rng, side, 0.35, 9) - 2.5, 0, 1)
    mill = np.sin(tau * 61 * x + 0.65 * haze)
    # A clipped joint and a recessed contact sit on the service side of each panel.
    u = (x - 0.39) % 1 - 0.5
    v = (y - 0.19) % 1 - 0.5
    cut = u - np.clip(0.22 - abs(v), 0, 0.08)
    joint = edge(cut, 0.0048)
    lip = edge(cut + 0.008, 0.003)
    radius = np.hypot(u - 0.04, abs(v) - 0.32)
    socket = edge(radius - 0.021, 0.005)
    pin = edge(radius, 0.012)
    key = edge(u - 0.04, 0.003) * pin
    # Titanium takes a light engraving. The larger cooling slots stay on the graphite.
    etch = edge(u + 0.031, 0.009) * edge(v, 0.09) * line(v * 42, 0.2)
    recess = np.maximum.reduce((joint, socket, key, etch * (1 if dark else 0.23)))
    lift = 0.021 * brush + 0.01 * dust + 0.018 * haze + 0.08 * scratch
    contrast = 1 if dark else 0.39
    albedo = tint(tone, 1 + lift + contrast * (0.22 * lip - 0.56 * recess))
    if dark:
        albedo += tint([138, 61, 9], pin - key)
    relief = 0.009 * mill + 0.013 * brush + 0.008 * dust - 0.069 * scratch
    relief += contrast * (0.125 * lip - 0.56 * recess - 0.07 * pin)
    finish = rough + 0.034 * haze + 0.034 * brush + 0.023 * dust - 0.12 * scratch
    write_maps(folder, name, albedo, relief, finish + 0.19 * recess - 0.09 * lip,
               metal - 0.16 * recess, 0.99 - contrast * 0.32 * recess)


def optic(name, tone, core):
    bands = line(x * 14 + 0.5, 0.095)
    array = line(y * 7 + 0.5, 0.07)
    cell = np.sin(tau * (3 * x + y)) * np.cos(tau * 3 * y)
    ripple = np.cos(tau * (x - 2 * y))
    light = 0.92 + 0.076 * cell - 0.17 * bands - 0.09 * array
    albedo = tint(tone, light) + tint(core, 0.54 + 0.42 * ripple)
    write_maps(folder, name, albedo, 0.06 * cell - 0.092 * bands - 0.054 * array,
               0.19 + 0.049 * cell + 0.11 * bands, 0.26 + 0.095 * ripple, 0.99)


coat("graphite", [46, 54, 65], 0.42, 0.71, True)
coat("alloy", [174, 178, 179], 0.305, 0.84, False)
optic("current", [45, 211, 245], [105, 52, 19])
optic("cold", [18, 49, 61], [8, 35, 42])


def metal_atlas():
    # Each row runs from open light into contact shadow. Adjacent surfaces sample the same tool marks.
    from PIL import Image, ImageDraw, ImageFont
    a, b = np.mgrid[:1024, :1024]
    u, v = b % 512, a % 256
    slot = a // 256 * 2 + b // 512
    cast = np.array([[58, 64, 68], [129, 130, 125], [178, 179, 175], [170, 100, 63],
                     [29, 31, 31], [49, 53, 53], [15, 28, 32], [61, 64, 62]])
    metal = np.array([.62, .81, .92, .85, .04, .72, .34, .62])[slot]
    rough = np.array([.39, .32, .245, .32, .56, .43, .15, .48])[slot]
    brush = grain(rng, 1024, 17, .24)
    milled = grain(rng, 1024, 2, .25)
    haze = grain(rng, 1024, 13, 24)
    oxidation = grain(rng, 1024, 42, 26)
    pits = grain(rng, 1024, .25, .25)
    dust = np.clip(.65*pits + .35*haze - 1.6, 0, 1)
    cavity = np.clip((v-64)/137, 0, 1)
    holes = np.hypot((u+7*((v//12)%2))%14-7, v%12-6)
    perf = np.clip(4.9-holes, 0, 1)*(slot == 5)
    rim = edge(holes-5.3, .83)*(slot == 5)
    wire = edge((v % 8)-1.1, 1.1)*(slot == 3)
    # Sparse, tapered abrasions catch highlights across the brushed surface.
    marks = Image.new("L", (1024, 1024))
    pen = ImageDraw.Draw(marks)
    for _ in range(1150):
        sx, sy = rng.uniform(0, 1024, 2)
        length = rng.exponential(13)
        angle = rng.normal(0, .43)
        pen.line((sx, sy, sx+np.cos(angle)*length, sy+np.sin(angle)*length), int(rng.uniform(34, 220)))
    wear = np.asarray(marks)/255 * (.6+.4*np.clip(haze, 0, 1))
    graininess = np.where(slot == 6, .13, 1)
    fine = (.032*brush + .025*milled + .018*pits + .04*haze + .022*oxidation)*graininess
    tone = (1+fine+.12*rim-.67*perf-.26*wire)*(1-.42*cavity)
    colour = cast[slot]*tone[..., None] + tint([84, 81, 76], wear+.36*dust)
    rough = rough + graininess*(.034*brush+.027*pits+.035*haze+.016*oxidation)
    rough += .15*dust-.16*wear+.16*perf+.13*cavity
    relief = graininess*(.023*brush+.012*pits+.024*milled) - .28*wear
    relief += .13*rim-.71*perf-.27*wire
    # Press both equipment legends into the spare corner of the trim sheet.
    labels = Image.new("RGB", (512, 256), (29, 32, 33))
    pen = ImageDraw.Draw(labels)
    for y0, code, label in ((12, "GN  /  04", "INDUCTION"), (139, "SP  /  09", "PROJECTOR")):
        pale = (198, 198, 181)
        pen.rectangle((93, y0+6, 426, y0+109), outline=(98, 104, 100), width=3)
        pen.text((107, y0+12), code, font=ImageFont.load_default(size=39), fill=pale)
        pen.text((108, y0+65), label, font=ImageFont.load_default(size=23), fill=pale)
        for j in range(5):
            ix = 305+j*22
            pen.polygon([(ix, y0+21), (ix+14, y0+21), (ix+4, y0+54), (ix-10, y0+54)], (199, 133, 54))
        for j in range(32):
            pen.line((297+j*3, y0+66, 297+j*3, y0+92), pale, int(rng.integers(1, 4)))
    ink = np.asarray(labels, dtype=float)
    colour[768:, 512:] = ink * (1+fine[768:, 512:, None])
    relief[768:, 512:] -= ink[..., 0]/1100
    write_maps(folder, "machined", colour, relief, rough, metal-.23*perf-.22*dust,
               .995-.52*cavity-.38*perf)


metal_atlas()
