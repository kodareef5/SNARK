"""Carry the soft-block correction at streaming sizes back into the one master normal."""

import numpy as np
from PIL import Image

from normal_blocks import missed_blocks, soften
from sculpt_transfer import unit


def repair(rgb):
    pixels = np.asarray(rgb, dtype='f4') / 127.5 - 1
    pixels = unit(pixels)
    side = len(pixels)
    for size in (256, 512, 1024):
        if size >= side:
            break
        factor = side // size
        small = unit(pixels.reshape(size, factor, size, factor, 3).mean(axis=(1, 3)))
        encoded = np.rint(127.5*(1+small))
        missed = missed_blocks(encoded)[1]
        if missed < .002:
            continue
        fixed = soften(encoded)
        change = fixed.astype('f4')/127.5 - 1 - small
        # A smooth correction preserves the fine fur within each coarse texel.
        for channel in range(3):
            delta = Image.fromarray(change[..., channel]).resize((side, side), Image.Resampling.BILINEAR)
            pixels[..., channel] += delta
        pixels = unit(pixels)
        pixels[..., 2] = np.maximum(.032, pixels[..., 2])
    return soften(np.rint(127.5*(1+unit(pixels))))
