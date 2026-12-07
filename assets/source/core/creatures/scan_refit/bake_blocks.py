"""Condition each authored normal mip only where the player's BC5 blocks miss five degrees."""

import argparse
import io
from pathlib import Path
import subprocess

import cv2
import numpy as np
from PIL import Image


def bc4(channel):
    h, w = channel.shape
    padded = np.pad(channel, ((0, -h % 4), (0, -w % 4)), mode='edge')
    ph, pw = padded.shape
    blocks = padded.reshape(ph // 4, 4, pw // 4, 4)
    lo = blocks.min(axis=(1, 3), keepdims=True)
    hi = blocks.max(axis=(1, 3), keepdims=True)
    step = np.floor(.5 + (hi - blocks) * (7 / np.maximum(hi - lo, 1)))
    return np.rint(hi - step * (hi - lo) / 7).reshape(ph, pw)[:h, :w]


def unit(field):
    return field / np.maximum(1e-12, np.linalg.norm(field, axis=2, keepdims=True))


def vectors(xy):
    xy = xy.astype('f4') / 127.5 - 1
    return unit(np.dstack([xy, np.sqrt(np.maximum(0, 1 - np.sum(xy * xy, axis=2)))]))


def block_normals(xy):
    return vectors(np.dstack([bc4(xy[:, :, i]) for i in (0, 1)]))


def angles(a, b):
    return np.rad2deg(np.arccos(np.clip((a * b).sum(2), -1, 1)))


def marked(missed):
    side = len(missed)
    padded = np.pad(missed, ((0, -side % 4), (0, -side % 4)))
    blocks = padded.reshape(len(padded) // 4, 4, len(padded) // 4, 4).any(axis=(1, 3))
    return blocks.repeat(4, 0).repeat(4, 1)[:side, :side]


def condition_stored(out, eligible):
    # Small mips use the packer's endpoint search. AVIF mips use the player's fast encoder.
    codec = """
      import { encodeBc5, decodeBc5 } from "./tools/pack/bc.ts";
      const rgba = new Uint8Array(await Bun.stdin.arrayBuffer()), side = Math.sqrt(rgba.length / 4);
      await Bun.write(Bun.stdout, decodeBc5(encodeBc5(rgba, side, side), side, side));
    """
    rgba = np.full((*out.shape[:2], 4), 255, 'u1')
    for _ in range(4):
        rgba[:, :, :3] = out
        pixels = subprocess.check_output(['bun', '-e', codec], input=rgba.tobytes(), cwd=Path(__file__).resolve().parents[5])
        decoded = np.frombuffer(pixels, 'u1').reshape(rgba.shape)
        normals = vectors(decoded[:, :, :2])
        error = angles(vectors(out[:, :, :2]), normals)
        if error.mean() <= 1.499 and (error > 5).mean() <= .00996:
            return
        change = marked(error > 5)
        if not change.any():
            break
        eligible |= change
        out[change] = np.rint((normals[change] + 1) * 127.5)
    raise ValueError(f'{len(out)}-pixel normal misses its stored BC5 gate')


def picture_xy(rgb, quality):
    packed = io.BytesIO()
    plane = Image.fromarray(np.hstack((rgb[:, :, 0], rgb[:, :, 1])))
    plane.save(packed, 'AVIF', quality=quality, speed=6, max_threads=2, subsampling='4:0:0')
    with Image.open(io.BytesIO(packed.getvalue())) as image:
        grey = image.getchannel('R') if image.mode == 'RGB' else image.convert('L')
        return np.dstack(np.hsplit(np.asarray(grey, 'f4'), 2))


def condition_picture(out, reference, eligible, quality, passes, blend):
    for _ in range(passes):
        before = vectors(out[:, :, :2])
        decoded = picture_xy(out, quality)
        after = block_normals(decoded)
        error = angles(before, after)
        if error.mean() <= 1.499 and (error > 5).mean() <= .00996:
            return True
        # A block qualifies only when encoding a direct source or a decoded candidate misses five degrees.
        eligible |= marked(angles(vectors(decoded), after) > 5)
        mark = eligible & marked(error > 5)
        if not mark.any():
            break
        target = blend * after + (1 - blend) * cv2.GaussianBlur(before, (5, 5), .80)
        delta = target[mark] - reference[mark]
        # Bound the extra picture correction to seven degrees from the BC5-filtered mip.
        limit = np.minimum(1, .12 / np.maximum(1e-9, np.linalg.norm(delta, axis=1, keepdims=True)))
        result = reference[mark] + delta * limit
        result /= np.linalg.norm(result, axis=1, keepdims=True)
        out[mark] = np.rint((result + 1) * 127.5)
    return False


def condition(raw):
    out = raw.copy()
    eligible = np.zeros(raw.shape[:2], bool)
    for _ in range(5):
        xy = out[:, :, :2].astype('f4')
        misses = angles(vectors(xy), block_normals(xy)) > 5
        if misses.mean() < .0007:
            break
        mark = marked(misses)
        filtered = vectors(cv2.GaussianBlur(xy, (5, 5), .83))
        out[mark] = np.rint((filtered[mark] + 1) * 127.5)
        eligible |= mark

    if len(raw) >= 256:
        reference = vectors(out[:, :, :2])
        if len(raw) >= 2048:
            trials = [(75, 10, .55), (85, 10, .55), (85, 36, .76)]
        else:
            trials = [(85, 10, .55), (85, 56, .80)]
            if len(raw) == 1024:
                # The top normal can cross the AVIF gate by following its decoded blocks more closely.
                trials.append((85, 16, .93))
            trials.append((95, 5, .55))
        for quality, passes, blend in trials:
            if condition_picture(out, reference, eligible, quality, passes, blend):
                break
    else:
        condition_stored(out, eligible)
    changed = marked(np.any(raw != out, axis=2))
    if (changed & ~eligible).any():
        raise ValueError('A passing BC5 block changed')
    return out, changed


def normal_steps(tex, top=None):
    original = np.asarray(Image.open(tex / 'body_normal.png').convert('RGB'))
    if original.shape[0] != original.shape[1] or len(original) & (len(original) - 1):
        raise ValueError('Normal mips need a square power-of-two source')
    curve = (np.arange(256, dtype='f8') / 255 * 2 - 1).astype('f4')
    mean = unit(curve[original].astype('f8')).astype('f4')
    top = len(mean) if top is None else top
    if not 1 <= top <= len(mean) or top & (top - 1):
        raise ValueError('The stored normal cap must be a power of two within the source')
    output = tex / 'normal'
    output.mkdir(exist_ok=True)
    while True:
        side = len(mean)
        source = mean.astype('f8')
        if side <= top:
            raw = np.clip(unit(source) * 127.5 + 128, 0, 255).astype('u1')
            rgb, touched = condition(raw)
            shift = angles(vectors(raw[:, :, :2]), vectors(rgb[:, :, :2]))
            print(f'Normal {side}: {100*touched.mean():.1f}% of blocks conditioned, '
                  f'mean change {shift.mean():.3f}°, 95th percentile {np.percentile(shift, 95):.3f}°', flush=True)
            temp = output / f'{side}.tmp.png'
            Image.fromarray(rgb).save(temp, compress_level=5)
            temp.replace(output / f'{side}.png')
        if side == 1:
            break
        # Match the engine: average the original unit normals before renormalizing each mip.
        mean = ((source[::2, ::2] + source[::2, 1::2] + source[1::2, ::2] + source[1::2, 1::2]) * .25).astype('f4')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('texture_directory', type=Path)
    parser.add_argument('--top', type=int)
    args = parser.parse_args()
    normal_steps(args.texture_directory, args.top)
