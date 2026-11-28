# The splash flipbook's atlases from bake.py's frames (BRIEF.md beside this file). Run in Blender, for its EXR reader:
#
#   blender -b --python assemble.py -- --bake DIR --out DIR [--name NAME] [--half] [--frames 64] [--preview-only]
#
# Writes into --out, as NAME.base.png and so on with --name, each 8 by 8 frames, frame k at column k % 8 and row k // 8
# from the top left:
#   base.png     sRGB grey: how white (aerated) the water is; alpha: how much of the cell it covers
#   mask.png     at half the side: red, green: the camera-space normal's x (right) and y (up), 0.5 for 0; blue: metres
#                of water / THICK
#   motion.png   at half the side: red, green: how far the water moves to the next frame, in cells, × MOTION + 0.5,
#                found by matching each frame's blocks in the next (its cover and whiteness)
#   preview.png  every frame lit by a low sun over a dark ground, to judge the bake by eye
# and prints what it made. Where nothing covers, each picture holds its neighbours' values, so filtering never pulls in
# a value that means nothing.
import argparse
import json
import math
import os
import sys

import bpy
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("--bake", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--frames", type=int, default=64)
ap.add_argument("--first", type=int, default=0)
ap.add_argument("--step", type=int, default=1)
ap.add_argument("--across", type=int, default=8)
ap.add_argument("--name", default="", help="written as NAME.base.png and so on, beside the other books")
ap.add_argument("--half", action="store_true", help="frames at half the side they were rendered at, for a smaller splash")
ap.add_argument("--preview-only", action="store_true")
args = ap.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])

# Metres of water a mask's blue holds at 1, and the cells of movement a motion byte's ±0.5 holds.
THICK = 2.0
MOTION = 4.0

extent = json.load(open(os.path.join(args.bake, "extent.json")))
VIEW, FPS = extent["view"], extent["fps"]


def read(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    # Blender's rows run from the bottom; ours from the top.
    return px.reshape(h, w, 4)[::-1].copy()


def write(path, rgba):
    h, w = rgba.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.ascontiguousarray(np.clip(rgba, 0, 1)[::-1]).astype(np.float32).ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def srgb(l):
    l = np.clip(l, 0, 1)
    return np.where(l <= 0.0031308, l * 12.92, 1.055 * np.power(l, 1 / 2.4) - 0.055)


def spread(values, cover, rounds=12):
    """Fills where `cover` is under a hair with the mean of covered neighbours, ring by ring."""
    v = values.copy()
    have = cover > 0.01
    for _ in range(rounds):
        if have.all():
            break
        acc = np.zeros_like(v)
        n = np.zeros(have.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            s = np.roll(np.roll(have, dy, 0), dx, 1)
            acc += np.roll(np.roll(v * have[..., None], dy, 0), dx, 1)
            n += s
        fill = (~have) & (n > 0)
        v[fill] = acc[fill] / n[fill][:, None]
        have = have | fill
    return v


def box(img, r):
    """The sum over a square 2r + 1 across round each pixel, from an integral picture."""
    pad = np.pad(img, ((r + 1, r), (r + 1, r)) + ((0, 0),) * (img.ndim - 2))
    c = pad.cumsum(0).cumsum(1)
    n = 2 * r + 1
    return c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]


def flow(a, b, reach=6, r=3):
    """Pixels each pixel of `a` moves to in `b` (right, down), by the least squared difference over its block."""
    h, w = a.shape[:2]
    best = np.full((h, w), np.inf, np.float32)
    move = np.zeros((h, w, 2), np.float32)
    for dy in range(-reach, reach + 1):
        for dx in range(-reach, reach + 1):
            shifted = np.roll(np.roll(b, -dy, 0), -dx, 1)
            cost = box(((shifted - a) ** 2).sum(-1), r) + 1e-4 * (dx * dx + dy * dy)
            better = cost < best
            best[better] = cost[better]
            move[better] = (dx, dy)
    return move


def frame(k):
    """One frame's cover, white, normal and thickness, straight (not weighed by cover)."""
    at = lambda name: os.path.join(args.bake, "frames", f"{name}_{k:03d}.exr")
    look, white, thick = read(at("look")), read(at("white")), read(at("thick"))
    a = look[..., 3]
    inv = np.where(a > 1e-4, 1 / np.maximum(a, 1e-4), 0)
    n = look[..., :3] * inv[..., None] * 2 - 1
    n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
    w = np.clip(white[..., 0] * inv, 0, 1)
    d = -np.log(np.clip(thick[..., 0], 1e-4, 1))
    return a, w, n, d


def main():
    ks = [args.first + i * args.step for i in range(args.frames)]
    side = None
    cells = []
    for k in ks:
        a, w, n, d = frame(k)
        if args.half:
            # Cover-weighed means of four, so what covers keeps its values.
            q = lambda x: x.reshape(x.shape[0] // 2, 2, x.shape[1] // 2, 2, *x.shape[2:]).sum((1, 3))
            aa = q(a)
            w, n, d = q(w * a) / np.maximum(aa, 1e-6), q(n * a[..., None]) / np.maximum(aa, 1e-6)[..., None], q(d * a) / np.maximum(aa, 1e-6)
            a = aa / 4
        side = a.shape[0]
        cells.append([a, w, n, d, None])
    # The motion to the next frame at half the side, in cells (right, up); the last frame's is none.
    half = lambda x: x.reshape(side // 2, 2, side // 2, 2, *x.shape[2:]).mean((1, 3))
    for i, c in enumerate(cells):
        if i + 1 == len(cells):
            c[4] = np.zeros((side // 2, side // 2, 2), np.float32)
            continue
        nxt = cells[i + 1]
        fa = np.stack([half(c[0]), half(c[0] * c[1])], -1)
        fb = np.stack([half(nxt[0]), half(nxt[0] * nxt[1])], -1)
        m = flow(fa, fb)
        c[4] = np.stack([m[..., 0], -m[..., 1]], -1) / (side // 2)
    across = args.across
    big = side * across
    base = np.zeros((big, big, 4), np.float32)
    mask = np.zeros((big, big, 4), np.float32)
    motion = np.zeros((big // 2, big // 2, 4), np.float32)
    preview = np.zeros((big, big, 4), np.float32)
    sun = np.array([-0.55, 0.45, 0.70])
    sun /= np.linalg.norm(sun)
    lines = []
    for i, (a, w, n, d, move) in enumerate(cells):
        r, c = divmod(i, across)
        y0, x0 = r * side, c * side
        g = spread(np.stack([w, n[..., 0], n[..., 1], d], -1), a)
        base[y0:y0 + side, x0:x0 + side, :3] = srgb(g[..., 0:1])
        base[y0:y0 + side, x0:x0 + side, 3] = a
        mask[y0:y0 + side, x0:x0 + side, 0] = g[..., 1] * 0.5 + 0.5
        mask[y0:y0 + side, x0:x0 + side, 1] = g[..., 2] * 0.5 + 0.5
        mask[y0:y0 + side, x0:x0 + side, 2] = np.clip(g[..., 3] / THICK, 0, 1)
        mask[y0:y0 + side, x0:x0 + side, 3] = 1
        aw = half(a)
        # Smoothed over its neighbours by cover, and held out past it.
        mh = box(move * aw[..., None], 2) / np.maximum(box(aw, 2), 1e-4)[..., None]
        mh = spread(mh, box(aw, 2) / 25, 6)
        motion[y0 // 2:(y0 + side) // 2, x0 // 2:(x0 + side) // 2, 0] = np.clip(mh[..., 0] * MOTION + 0.5, 0, 1)
        motion[y0 // 2:(y0 + side) // 2, x0 // 2:(x0 + side) // 2, 1] = np.clip(mh[..., 1] * MOTION + 0.5, 0, 1)
        motion[y0 // 2:(y0 + side) // 2, x0 // 2:(x0 + side) // 2, 3] = 1
        # A plain look: sky light from above, a low sun from the front left, white where aerated, a teal film where thin.
        nn = np.stack([g[..., 1], g[..., 2], np.sqrt(np.clip(1 - g[..., 1] ** 2 - g[..., 2] ** 2, 0, 1))], -1)
        lam = np.clip(nn @ sun, 0, 1)
        sky = 0.5 + 0.5 * nn[..., 1]
        film = np.array([0.30, 0.45, 0.50]) * (0.4 + 0.6 * sky[..., None]) + 0.5 * (1 - nn[..., 2:3]) ** 3
        foam = (0.35 + 0.65 * lam[..., None]) * np.array([1.0, 0.98, 0.95])
        col = film + (foam - film) * np.clip(g[..., 0:1] + 0.25 * np.clip(g[..., 3:4], 0, 1), 0, 1)
        ground = np.array([0.08, 0.1, 0.12])
        preview[y0:y0 + side, x0:x0 + side, :3] = srgb(ground + (col - ground) * a[..., None])
        preview[y0:y0 + side, x0:x0 + side, 3] = 1
        ys = np.where(a.max(1) > 0.05)[0]
        xs = np.where(a.max(0) > 0.05)[0]
        lines.append(f"cell {i:2d} (frame {ks[i]:3d}) cover {a.mean():.3f} top {(side - ys.min()) / side * VIEW - 0.15 * extent["size"] if len(ys) else 0:.2f} m wide {(xs.max() - xs.min()) / side * VIEW if len(xs) else 0:.2f} m white {float((w * a).sum() / max(a.sum(), 1e-6)):.2f} thick {float((d * a).sum() / max(a.sum(), 1e-6)):.2f} m")
    os.makedirs(args.out, exist_ok=True)
    at = lambda what: os.path.join(args.out, f"{args.name}.{what}.png" if args.name else f"{what}.png")
    write(at("preview"), preview)
    if not args.preview_only:
        write(at("base"), base)
        write(at("mask"), mask.reshape(big // 2, 2, big // 2, 2, 4).mean((1, 3)))
        write(at("motion"), motion)
    print("\n".join(lines))
    print(f"assemble: {len(cells)} frames of {side} px, atlas {big} px, into {args.out}")


main()
