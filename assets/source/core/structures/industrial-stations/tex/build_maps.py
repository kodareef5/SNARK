"""Paint machine enamel, blued steel and glass."""

from pathlib import Path
import sys

import numpy as np
from PIL import Image

DEST = Path(__file__).resolve().parent
sys.path.insert(0, str(DEST.parents[2] / "items"))
from swatch_maps import grain, write_maps


def enamel():
    random = np.random.default_rng(304)
    dapple = grain(random, 256, 14, 21)
    fine = grain(random, 256, 0.9, 1.7)
    pits = np.maximum(grain(random, 256, 1.1, 2.3) - 1.45, 0)
    tint = (3 * dapple + 1.8 * fine - 8 * pits)[..., None]
    relief = 0.07 * fine - 0.22 * pits
    write_maps(DEST, "enamel", (98, 115, 105) + tint, relief, 0.56 + 0.04 * dapple + 0.08 * pits, 0)
    cream = np.uint8(np.clip(np.rint((200, 194, 172) + tint), 0, 255))
    Image.fromarray(cream).save(DEST / "cream_base.png")


def glass(name, shade, roughness, amount, seed):
    random = np.random.default_rng(seed)
    variation = grain(random, 128, 13, 19)
    fine = grain(random, 128, 0.85, 2.0)
    pigment = shade + (5 * variation + amount * fine)[..., None] * (0.60, 0.93, 1)
    write_maps(DEST, name, pigment, 0.038 * fine, roughness + 0.016 * variation, 0)


def blued():
    rng = np.random.default_rng(407)
    scale = grain(rng, 256, 19, 27)
    mill = grain(rng, 256, 7, .46)
    tooth = grain(rng, 256, .55, .62)
    pits = np.clip(.75 * grain(rng, 256, 1.3, 1.4) + .33 * tooth - 1.51, 0, 1)
    scores = np.clip(.85 * grain(rng, 256, 13, .49) - 1.81, 0, 1)
    tint = (3 * scale + 2 * mill + 3 * tooth)[..., None]
    body = (49, 63, 73) + tint + scores[..., None] * (52, 49, 46) + pits[..., None] * (29, 2, -13)
    relief = .025 * mill + .04 * tooth - .34 * pits - .26 * scores
    roughness = .51 + .052 * scale + .025 * mill - .17 * scores + .19 * pits
    write_maps(DEST, "blued", body, relief, roughness, .56 + .39 * scores - .50 * pits, .98 - .31 * pits)


if __name__ == "__main__":
    enamel()
    glass("glass", (61, 116, 160), 0.29, 6, 311)
    blued()
