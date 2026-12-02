"""Bake the Rex saddle's brushed, cast and upholstered finishes into one guarded trim sheet."""
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent / "tex"
# Base sRGB, roughness and metallic bytes for each trim island, numbered from the bottom.
FINISHES = [
    ((155, 169, 176), 106, 224), ((80, 98, 110), 137, 212),
    ((61, 89, 116), 116, 194), ((37, 48, 53), 161, 190),
    ((48, 55, 55), 186, 13), ((39, 50, 59), 186, 9),
    ((193, 198, 192), 86, 231), ((134, 103, 68), 113, 192),
]


def blend(color, target, factor):
    return color + (np.asarray(target) - color) * factor[..., None]


def cutline(x, y, points):
    distance = np.full_like(x, np.inf, dtype=float)
    for (u, v), (s, t) in zip(points, points[1:]):
        dx, dy = s-u, t-v
        along = np.clip(((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy), 0, 1)
        distance = np.minimum(distance, np.hypot(x-u-along*dx, y-v-along*dy))
    return distance


def grain(rng, w, h, shape):
    tile = Image.fromarray(rng.integers(0, 256, size=(h, w), dtype=np.uint8))
    return np.asarray(tile.resize(shape[::-1], Image.Resampling.BICUBIC), dtype=float)/127.5-1.


def bake():
    size = 512
    sheet = np.zeros((3, size, size, 3), dtype=np.uint8)
    h, w = size//2, size//4
    yy, xx = np.mgrid[:h, :w]
    u = np.clip(((xx+.5)/w-.055)/.89, 0, 1)
    v = np.clip((1.-(yy+.5)/h-.055)/.89, 0, 1)
    edge = np.minimum.reduce([u, 1-u, 2*v, 2-2*v])
    for i, (tone, rough, metal) in enumerate(FINISHES):
        rng = np.random.default_rng(292703+i)
        broad = grain(rng, 9, 9, u.shape)
        fine = grain(rng, w, 23, u.shape)
        color = np.broadcast_to(tone, (h, w, 3)).astype(float)
        recessed = np.zeros_like(u)
        if i in (4, 5):
            rib = (np.cos(2*np.pi*(17*u + (3*v if i == 5 else 0))) *
                   np.cos(2*np.pi*(51*v + (3*u if i == 5 else 0))))
            d = np.hypot((u*15+(np.floor(30*v)%2)*.5)%1-.5, (v*30)%1-.5)
            recessed = np.exp(-(d/.22)**2) if i == 4 else (1+rib)*.22
            color += (3*fine + 3*broad + 3*rib - 17*recessed)[..., None]
            height = .34*fine + .7*rib - 1.5*recessed
            roughness = rough + 15*recessed + 11*broad
        else:
            scuffs = np.zeros_like(u)
            for _ in range(29):
                x, y, length, slope = rng.uniform((0, 0, .018, -.6), (1, 2, .13, .6))
                d = cutline(u, 2*v, [(x, y), (x+slope*length, y+length)])
                scuffs = np.maximum(scuffs, rng.uniform(.15, .68)*np.exp(-(d/.004)**2))
            if i in (0, 1, 2):
                d = cutline(u, 2*v, [(.17, .23), (.17, .58), (.30, .74), (.30, 1.31)])
                back = cutline(u, 2*v, [(.78, 1.61), (.78, 1.44), (.65, 1.28)])
                recessed = .85*np.exp(-(d/.009)**2) + .60*np.exp(-(back/.008)**2)
            burnish = np.exp(-((edge-.025)/.011)**2)
            color += (1.8*fine + 3*broad)[..., None]
            color = blend(color, (38, 52, 62), .62*recessed)
            color = blend(color, (215, 220, 219), .46*scuffs+.34*burnish)
            roughness = rough + 6*fine + 6*broad - 38*scuffs - 27*burnish + 38*recessed
            height = .075*fine+.09*broad + 2*np.clip(edge/.038, 0, 1)-2.7*recessed-.80*scuffs
        orm = np.stack([252-66*recessed, roughness, metal-23*recessed], axis=2)
        dy, dx = np.gradient(height)
        normal = np.stack([-.32*dx, .32*dy, np.ones_like(u)], axis=2)
        normal /= np.linalg.norm(normal, axis=2, keepdims=True)
        x, y = (i%4)*w, (1-i//4)*h
        for atlas, values in zip(sheet, [color, 127.5*(normal+1), orm]):
            atlas[y:y+h, x:x+w] = np.rint(values).clip(0,255).astype(np.uint8)
    OUT.mkdir(exist_ok=True)
    for data, role in zip(sheet, ["base", "normal", "mro"]):
        image = Image.fromarray(data)
        if role != "base":
            image = image.resize((256,256), Image.Resampling.LANCZOS)
        image.save(OUT / ("tek_"+role+".png"), optimize=True)


if __name__ == "__main__":
    bake()
