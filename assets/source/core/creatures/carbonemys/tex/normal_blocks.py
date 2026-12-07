"""Soften the few 4x4 blocks of a normal map that BC5 cannot hold within 5 degrees.

The build stores a normal step as AVIF only if the player's BC5 blocks of it stay within the picture gate
(tools/pack/pictures.ts): at most 1% of texels more than 5 degrees off. BC5 alone missed that on 1% of this bake,
on ridges it blurs anyway, so no quality could pass. Softening just those blocks lets the 2048 step pass.

python tex/normal_blocks.py tex/razorback_normal.png    rewrites a bake made before bake() did this itself
"""
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

LIMIT = 5
SIGMA = 0.8


def vectors(x, y):
    x, y = x / 127.5 - 1, y / 127.5 - 1
    return np.stack([x, y, np.sqrt(np.maximum(0, 1 - x * x - y * y))], -1)


def bc4(channel):
    # The player's encoder: the block's own low and high, eight even steps between.
    h, w = channel.shape
    block = channel.reshape(h // 4, 4, w // 4, 4)
    lo = block.min(axis=(1, 3), keepdims=True)
    hi = block.max(axis=(1, 3), keepdims=True)
    step = np.rint((hi - block) * 7 / np.maximum(hi - lo, 1e-6))
    return np.rint(hi - step * (hi - lo) / 7).reshape(h, w)


def missed_blocks(img):
    want = vectors(img[..., 0], img[..., 1])
    got = vectors(bc4(img[..., 0]), bc4(img[..., 1]))
    cos = (want * got).sum(-1) / np.sqrt((want * want).sum(-1) * (got * got).sum(-1))
    miss = np.degrees(np.arccos(np.clip(cos, -1, 1))) > LIMIT
    h, w = miss.shape
    return miss.reshape(h // 4, 4, w // 4, 4).any(axis=(1, 3)), miss.mean()


def soften(rgb, rounds=2):
    out = np.asarray(rgb, np.float32).copy()
    for _ in range(rounds):
        blocks, share = missed_blocks(out)
        if not blocks.any():
            break
        mark = np.repeat(np.repeat(blocks, 4, 0), 4, 1)
        x, y = (gaussian_filter(out[..., c], SIGMA, mode='nearest', truncate=3) / 127.5 - 1 for c in (0, 1))
        length = np.maximum(np.hypot(x, y) / 0.999, 1)
        x, y = x / length, y / length
        out[..., 0][mark] = x[mark] * 127.5 + 127.5
        out[..., 1][mark] = y[mark] * 127.5 + 127.5
        out[..., 2][mark] = np.sqrt(np.maximum(0, 1 - x * x - y * y))[mark] * 127.5 + 127.5
        out = np.rint(out)
        print(f'BC5 missed {share:.2%} of texels; softened {blocks.mean():.1%} of blocks', flush=True)
    return np.clip(out, 0, 255).astype('u1')


if __name__ == '__main__':
    path = sys.argv[1]
    Image.fromarray(soften(Image.open(path).convert('RGB'))).save(path)
