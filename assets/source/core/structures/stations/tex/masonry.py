"""Firebrick, fieldstone and soot for the forge, two cuts of stone across and four down."""

from pathlib import Path
import sys

import numpy as np

dest = Path(__file__).resolve().parent
sys.path.insert(0, str(dest.parents[2] / "items"))
from swatch_maps import grain, write_maps


def masonry():
    rng = np.random.default_rng(4210)
    n = 512
    y, x = np.mgrid[:n, :n]
    beds = grain(rng, n, 13, 4)
    feldspar = grain(rng, n, 3.5, 2.9)
    veins = grain(rng, n, 27, 9)
    grit = grain(rng, n, .52, .58)
    dust = rng.standard_normal((n, n))
    chipped = grain(rng, n, 2.8, 2)
    pits = np.clip(.7 * grit + .65 * feldspar + .36 * dust - 1.08, 0, 1)
    seam = np.maximum(0, 1 - np.abs(veins + .31 * feldspar + .08 * grit) * 8)
    salt = np.maximum(0, .6 * grit + .6 * dust - 1.1)
    edge = np.minimum(np.minimum(x%256, 255-x%256), np.minimum(y%128, 127-y%128))
    distance = edge + 1.1 * chipped + 1.2 * grit
    lip = np.exp(-np.square((distance-12)/4))
    occluded = np.clip((15-distance)/12, 0, 1)
    index = y//128*2 + x//256
    pigment = np.array([(134,126,112), (111,103,93), (120,115,106), (104,93,81),
                        (164,145,119), (143,122,99), (87,71,60), (41,36,32)])[index]
    tooth = 7*feldspar + 10*grit + 6*dust + 15*salt + 13*lip - 31*occluded - 32*pits - 12*seam
    shade = (tooth + 10*beds + 6*veins)*np.where(index == 7, .42, 1)
    oxide = np.clip(.85*beds + feldspar*.4 + grit*.25 - .95, 0, 1)
    rgb = pigment + shade[...,None] + oxide[...,None]*(17, 1, -8)
    # Fire blackens the inner radius of each arch stone and seeps out along coarse fissures.
    soot = np.clip(((y%128)/128 - .59 + .05*beds + .03*grit)*2.9, 0, .91)*(index == 5)
    rgb = rgb*(1 - .74*soot[...,None])
    relief = .10*beds + .15*feldspar + .165*grit + .065*dust - .18*seam - .44*pits - .28*occluded
    write_maps(dest, "masonry", rgb, relief, .79 + .046*grit + .04*soot, 0, .97 - .25*pits - .33*occluded)


if __name__ == "__main__":
    masonry()
