"""Keep dye weights inside one when neutral pigments and glass use different top mips."""

import cv2
import numpy as np
from scipy.ndimage import maximum_filter


def crowded_cells(total, detail):
    small, side = len(total), len(detail)
    # The sum is bilinear between the knots of both grids, with its maximum at a knot.
    def samples(field, divisor):
        axis = np.arange(2 * side + 1, dtype='f4') / divisor - .5
        x, y = np.meshgrid(axis, axis)
        return cv2.remap(field, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)

    yy, xx = np.nonzero(samples(total, 4) + samples(detail, 2) > 255)
    y, x = np.floor(yy / 4 - .5).astype(int), np.floor(xx / 4 - .5).astype(int)
    crowded = np.zeros((small, small), bool)
    for dy in (0, 1):
        for dx in (0, 1):
            crowded[(y + dy) % small, (x + dx) % small] = True
    same_texel = total.repeat(2, 0).repeat(2, 1) + detail > 255
    crowded |= same_texel.reshape(small, 2, small, 2).any(axis=(1, 3))
    return crowded


def mixed_masks(masks):
    side = len(masks)
    coarse = np.floor(cv2.resize(masks[:, :, :3], (side // 2, side // 2), interpolation=cv2.INTER_AREA) * 255 + .5)
    original = coarse.copy()
    fine = np.rint(masks[:, :, 3:] * 255)
    size = len(coarse)
    while size >= 1:
        neutral = np.floor(cv2.resize(coarse, (size, size), interpolation=cv2.INTER_AREA) + .5)
        detail = np.floor(cv2.resize(fine, (2 * size, 2 * size), interpolation=cv2.INTER_AREA) + .5).sum(2)
        total = neutral.sum(2)
        crowded = crowded_cells(total, detail)
        if crowded.any():
            # Bilinear support reaches six fine texels on each axis around each coarse texel.
            peak = maximum_filter(detail, size=5, mode='wrap').reshape(size, 2, size, 2).max((1, 3))
            limit = np.maximum(0, 255 - peak - (2 if size < len(coarse) else 0))
            ratio = np.ones_like(total)
            ratio[crowded] = np.minimum(1, limit[crowded] / np.maximum(1, total[crowded]))
            scale = len(coarse) // size
            coarse = np.floor(coarse * ratio.repeat(scale, 0).repeat(scale, 1)[:, :, None])
        size //= 2
    print(f'Mixed dye maps limited {100*(coarse != original).any(2).mean():.2f}% of neutral texels.', flush=True)
    result = masks.copy()
    changed = (coarse != original).any(2)
    if changed.any():
        # Share each corrected average among its original four texels, keeping their painted contrast.
        tiles = np.rint(masks[:, :, :3] * 255).reshape(side // 2, 2, side // 2, 2, 3)
        tiles = tiles.transpose(0, 2, 1, 3, 4).reshape(side // 2, side // 2, 4, 3).copy()
        patches = tiles[changed]
        summed = patches.sum(1)
        target = np.where(coarse[changed] < original[changed], coarse[changed] * 4, summed)
        scaled = patches * (target / np.maximum(1, summed))[:, None, :]
        whole = np.floor(scaled)
        order = np.argsort(whole - scaled, axis=1, kind='stable')
        remainder = np.arange(4)[None, :, None] < (target - whole.sum(1))[:, None, :]
        extra = np.zeros_like(whole)
        np.put_along_axis(extra, order, remainder, axis=1)
        tiles[changed] = whole + extra
        result[:, :, :3] = tiles.reshape(side // 2, side // 2, 2, 2, 3).transpose(0, 2, 1, 3, 4).reshape(side, side, 3) / 255
    return result
