"""Give each painted texel a part, with antialiasing along the boundary."""

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt

from bake_optics import mask_steps, permitted


def area(field, side):
    return cv2.resize(field, (side, side), interpolation=cv2.INTER_AREA)


def part_masks(tex, votes, support, neutral_top, optical_top, strengths=None):
    if neutral_top != optical_top:
        raise ValueError('Part masks must share a grid to keep borders complementary')
    side = optical_top
    coverage = np.clip(area(votes.sum(2), side), 0, 1)
    opaque = area(votes[:, :, [0, 1, 2, 5]], side)
    missing = opaque.sum(2) < .001
    if missing.any():
        # When a glass tap touches its rim, the first solid part across the rim owns it.
        near = distance_transform_edt(missing, return_distances=False, return_indices=True)
        opaque[missing] = opaque[near[0, missing], near[1, missing]]
    # A close vote follows the casting that owns the next mip, so trim survives minification.
    owner = area(opaque, side // 2).argmax(2).repeat(2, 0).repeat(2, 1)
    opaque += .55 * (owner[:, :, None] == np.arange(4))
    # Fine surface noise must not tint a distinct casting. Close votes retain a subpixel border.
    opaque = np.maximum(0, opaque - opaque.max(2, keepdims=True) + .14)
    opaque /= opaque.sum(2, keepdims=True)

    glass = area(votes[:, :, 3], side) * ((permitted(support, side) & 1) != 0)
    ink = area(((support & 2) != 0).astype('f4'), side)
    # A strip half a texel wide gets a full centre tap. More distant mips preserve its area.
    line = np.minimum(np.maximum(0, coverage - glass), np.minimum(1, 2 * ink))
    opaque *= np.maximum(0, coverage - glass - line)[:, :, None]
    weights = np.dstack((opaque[:, :, :3], glass, line, opaque[:, :, 3]))
    # Round all six channels against the same budget, including mixed border texels.
    if strengths is not None:
        weights *= np.asarray(strengths, 'f4')
    coverage = weights.sum(2)
    whole = np.floor(255 * weights).astype('u1')
    owner = weights.argmax(2)[:, :, None]
    left = np.rint(coverage * 255).astype('i2') - whole.sum(2, dtype='i2')
    np.put_along_axis(whole, owner, np.take_along_axis(whole, owner, 2) + left[:, :, None], axis=2)
    neutral = np.ascontiguousarray(whole[:, :, :3])
    optical = mask_steps(tex, np.ascontiguousarray(whole[:, :, 3:]), support)
    return neutral, optical
