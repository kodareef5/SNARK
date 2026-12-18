"""Paint the vault door and cut a scale, maker's plate and serial into its fittings."""

from math import cos, sin, tau
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

DEST = Path(__file__).resolve().parent
sys.path.insert(0, str(DEST.parents[2] / "items"))
from swatch_maps import grain, write_maps


def satin():
    rng = np.random.default_rng(781)
    milling = grain(rng, 256, 18, .28)
    oil = grain(rng, 256, 10, 29)
    flecks = grain(rng, 256, .42, .34)
    dark = np.clip(.48 * oil - .28 * flecks - 1, 0, 1)
    tone = (136, 135, 129) + (4*milling + 4*oil + 2*flecks - 23*dark)[..., None]
    relief = .023*milling + .017*flecks - .12*dark
    write_maps(DEST, "satin", tone, relief, .39 + .04*milling + .045*oil + .1*dark, .91 - .18*dark)


def lettering():
    mask = Image.new("L", (1024, 1024))
    pen = ImageDraw.Draw(mask)
    def label(x, y, size, text):
        pen.text((x, y), text, fill=255, font=ImageFont.load_default(size=size), anchor="mm")

    for i in range(100):
        a = i*tau/100
        x, y = sin(a), -cos(a)
        length = 36 if i % 10 == 0 else 25 if i % 5 == 0 else 13
        pen.line((800+184*x, 224+184*y, 800+(184-length)*x, 224+(184-length)*y), fill=252,
                 width=4 if i % 5 == 0 else 2)
        if i % 10 == 0:
            label(800+128*x, 224+128*y, 25, str(i))

    pen.rounded_rectangle((608, 461, 992, 579), radius=7, outline=255, width=3)
    label(800, 505, 50, "M O R R O W")
    pen.line((656, 538, 944, 538), fill=220, width=2)
    label(800, 557, 18, "S A F E   &   L O C K   C O.")
    pen.rectangle((626, 619, 974, 721), outline=255, width=2)
    label(788, 648, 20, "CLASS  IV      /      TYPE  D - 05")
    label(786, 686, 26, "S/N    73 1048 29")
    for i in range(2):
        for x in (628,972):
            pen.ellipse((x-5, 474+i*92-5, x+5, 474+i*92+5), fill=245)
    return np.asarray(mask)/255


def face():
    rng = np.random.default_rng(380)
    n = 1024
    v, u = np.mgrid[.5:n, .5:n]
    x, y = (294-u)/548, (512-v)/548 + .01
    clip = lambda a: np.clip(a, 0, 1)
    large = grain(rng, n, 33, 56)
    paint = grain(rng, n, 1.3, 1.3)
    tooth = grain(rng, n, .4, .5)
    brushed = grain(rng, n, 10, .34)
    streak = grain(rng, n, 2, 54)
    # The door collects dust around the jamb, under each bearing and down the oil trails.
    edge = np.minimum(.503-abs(x), .878-abs(y-.01))
    corner = (1.312 - abs(x) - abs(y-.01))*.707
    edge = np.minimum(edge, corner)
    contact = np.exp(-np.maximum(edge, 0)*53)
    grime = np.zeros_like(x)
    for cy in (-.714, .734):
        for cx in (-.608, -.402, -.110, .355, .576):
            margin = np.maximum(abs(x-cx)-.063, abs(y-cy)-.079)
            contact += .87*np.exp(-np.maximum(margin, 0)*66)
            grime += np.exp(-abs(x-cx)*16 - abs(y-cy+.092)*9) * (y < cy)
        contact += .36*np.exp(-abs(y-cy)*16) * clip((-x-.05)*9)
    for cy in (-.346,.296):
        contact += .78*np.exp(-abs(y-cy)*22) * clip((-x-.22)*12)
    contact += .59*np.exp(-np.maximum(abs(x+.11)-.045, 0)*36) * (abs(y-.01) < .77)
    contact += .66*np.exp(-np.maximum(np.hypot(x+.11, y+.05)-.17, 0)*37)
    contact += .68*np.exp(-np.maximum(np.hypot(x+.11, y-.424)-.114, 0)*62)
    for cy, w, h in ((.427, .161, .05), (-.493, .123, .036)):
        contact += .97*np.exp(-np.maximum(np.maximum(abs(x-.238)-w, abs(y-cy)-h), 0)*94)

    wheel = np.hypot(x+.11, y+.05)
    finger = np.exp(-((wheel-.249)/.052)**2) * clip(.6 + .19*large + .23*paint)
    swirls = clip((np.cos(wheel*970 + .35*large) - .65)*4)*finger
    oxidised = clip(.25*grime*(streak+2) + .31*clip((-y-.51)*3)*clip(paint+.82*streak))
    scratch = Image.new("L", (n,n))
    pen = ImageDraw.Draw(scratch)
    for _ in range(850):
        sx, sy = rng.uniform(12, 572), rng.uniform(10, 1010)
        a = rng.uniform(-.55, .55) + rng.choice([0, 0, 1.48])
        length = rng.gamma(1.2, 7)
        pen.line((sx, sy, sx+cos(a)*length, sy+sin(a)*length), fill=int(rng.uniform(40, 228)))
    scuffs = np.asarray(scratch)/255
    chips = clip(.58*paint + .21*tooth + 1.44*np.exp(-abs(edge)*110) + .34*finger - 1.58)
    rub = clip(.83*scuffs + chips + .23*swirls)
    ao = clip(1-.55*contact-.17*oxidised)
    tone = 3*large + 2*paint + 2*tooth + 11*finger + 65*rub - 16*clip(contact)
    pigment = (57, 64, 66) + tone[..., None] + oxidised[..., None]*(10,-6,-15)
    rough = .53 + .05*large + .033*paint - .19*finger - .18*rub + .14*oxidised
    height = .036*tooth + .045*paint - .32*rub - .1*oxidised
    metal = .38 + .5*rub - .30*oxidised

    # Each fitting has its own machining direction and degree of oxidation.
    dial = np.hypot(u-800, v-224)
    hub = np.hypot(u-707, v-866)
    nut = np.hypot(u-922, v-866)
    ink = lettering()
    fittings = u > 584
    brass = (v > 441) & (v < 597)
    marks = (dial < 200) | (hub < 111)
    groove = np.cos(np.minimum(hub, dial)*2.3)
    grainline = np.where(marks, groove, brushed)
    patina = clip(.33*paint + .43*large + .23*tooth - .17)
    stripe = (abs(hub-95)<2) | (abs(hub-84)<2) | (abs(nut-54)<3) | (abs(dial-189)<2)
    keyway = (abs(u-707)<7) & (abs(v-866)<37)
    keyway |= np.hypot(u-707, v-848) < 18
    socket = np.maximum(abs(u-922), abs(u-922)*.5+abs(v-866)*.866)<32
    cut = clip(ink + stripe + keyway + socket)
    dark = (dial < 194) | ((v>600) & (v<730))
    scale = (51, 53, 50) + 157*ink[..., None]
    hardware = np.where(brass[...,None], (169, 143, 99), (137, 137, 129))
    hardware = np.where(dark[...,None], scale, hardware*(1-.86*cut[..., None]))
    pigment[fittings] = (hardware + (5*grainline + 4*tooth + 4*large - 29*patina)[...,None])[fittings]
    height[fittings] = (.042*grainline + .021*tooth - .61*cut - .12*patina)[fittings]
    rough[fittings] = (.37 + .048*grainline + .12*patina + .16*cut)[fittings]
    metal[fittings] = (.87 - .42*ink - .16*patina)[fittings]
    ao[fittings] = (1 - .48*(socket | keyway) - .09*patina)[fittings]
    write_maps(DEST, "lockwork", pigment, height, rough, metal, ao)


if __name__ == "__main__":
    satin()
    face()
