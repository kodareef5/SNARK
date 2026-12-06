"""Sample the scan palette and invert the game's regional dye at its review colours."""

import json
import subprocess

import cv2
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree


def ramp(low, high, x):
    t = np.clip((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def linear(rgb):
    return np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)


def srgb(rgb):
    x = np.clip(rgb, 0, 1)
    return np.where(x <= .0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - .055)


def pixels(a):
    return np.rint(255 * np.clip(a, 0, 1)).astype('u1')


class Crystal:
    def __init__(self, plan):
        self.bounds = np.array(plan['bounds'])
        self.reach = plan['edgeReach']
        self.axes = np.array([plan['screenX'], plan['screenY'], plan['depth']], 'f4')
        polygons = [np.array(p, 'i4') for p in plan['polygons']]
        width, height = np.max(np.concatenate(polygons), axis=0) + 3
        self.stencil = np.zeros((height, width), 'u1')
        for p in polygons:
            cv2.fillPoly(self.stencil, [p], 1)

    def inside(self, points):
        x, y, depth = (points @ self.axes[:, :3].T + self.axes[:, 3]).T
        u, v = np.rint(x).astype('i4'), np.rint(y).astype('i4')
        h, w = self.stencil.shape
        ok = (depth < 0) & (u >= 0) & (v >= 0) & (u < w) & (v < h)
        ok[ok] = self.stencil[v[ok], u[ok]] != 0
        return ok


    def panels(self, points, tri, pigment):
        # Follow each cyan patch through the depth of a pane and across the scan's UV seams.
        bounds = np.all((points >= self.bounds[0]) & (points <= self.bounds[1]), axis=1)
        seeds = self.inside(points) & bounds
        r, g, b = pigment.T
        cyan = np.minimum(g, b)
        chosen = np.flatnonzero(bounds & (cyan - r > .018) & (cyan - r > .12 * cyan))
        if not len(chosen):
            return seeds
        welded, inverse = np.unique(points[chosen], axis=0, return_inverse=True)
        remap = np.full(len(points), -1, 'i4')
        remap[chosen] = inverse
        face = remap[tri]
        face = face[np.any(face >= 0, axis=1)]
        edge = np.concatenate([face[:, [0, 1]], face[:, [1, 2]], face[:, [2, 0]]])
        edge = edge[edge.min(1) >= 0]
        graph = coo_matrix((np.ones(len(edge), 'u1'), edge.T), shape=(len(welded), len(welded)))
        _, labels = connected_components(graph, directed=False)
        label = labels[inverse]
        count = np.bincount(label)
        fraction = np.bincount(label, weights=seeds[chosen]) / count
        classes = fraction > .12
        for k in np.flatnonzero(count > 15):
            cloud = points[chosen[label == k]]
            axes = np.linalg.eigvalsh(np.cov(cloud.T))
            classes[k] &= axes[1] > .035 * axes[2]
        big = count[label] > 15
        if big.any():
            at = np.flatnonzero(bounds)
            dist, near = cKDTree(points[chosen[big]]).query(points[at])
            close = dist <= self.reach
            seeds[at[close]] = classes[label[big][near[close]]]
        return seeds


def regions(rgb, orm, panel):
    r, g, b = rgb.T
    chroma = np.minimum(g, b) - r
    cyan = ramp(.026, .12, chroma) * ramp(.13, .41, chroma / np.maximum(.03, np.minimum(g, b)))
    glass = cyan * panel
    lamp = ramp(.22, .44, chroma) * ramp(.50, .73, chroma / np.maximum(.03, np.minimum(g, b)))
    glow = lamp * (~panel) * ramp(.39, .69, np.minimum(g, b))
    metal = orm[:, 2]
    grey = (r + 2 * g + b) * .25
    silver = ramp(.22, .40, grey + .07 * metal)
    trim = ramp(.50, .73, grey + .06 * metal)
    engine = ramp(.075, .255, grey + .085 * metal)
    neutral = 1 - glass - glow
    return np.column_stack([silver * (1 - trim) * neutral, silver * trim * neutral,
                            (1 - silver) * (1 - engine) * neutral, glass, glow, (1 - silver) * engine * neutral]
                           ) * np.array([.58, .45, .58, .78, .96, .58], 'f4')


def reference_colours(folder):
    program = """
      import {defaultPalette} from './shared/pack/palette.ts';
      const mod = await import('./content/creatures/' + process.argv[1] + '.ts');
      const palette = defaultPalette();
      console.log(JSON.stringify(mod.REGIONS.map(r => {
        const i = 4 * r.colors[0][0];
        return [...palette.slice(i, i + 3)];
      })));
    """
    out = subprocess.check_output(['bun', '-e', program, folder.name], cwd=folder.parents[4], text=True)
    return linear(np.array(json.loads(out), 'f4') / 255)


def optical_apertures(masks, pigment, low, uv, plan):
    side = masks.shape[0]
    rgb = srgb(cv2.resize(pigment, (side, side), interpolation=cv2.INTER_AREA))
    g = np.minimum(rgb[:, :, 1], rgb[:, :, 2])
    saturation = (g - rgb[:, :, 0]) / np.maximum(.02, g)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    for index, sat, minimum in [(3, .38, .08), (4, .55, .39)]:
        strength = masks[:, :, index]
        core = (saturation >= sat) & (g >= minimum) & (strength > .10)
        # The bilinear footprint of a lit texel must stay within the coloured aperture.
        inner = cv2.erode(core.astype('u1'), kernel) != 0
        strength *= inner
    forbidden = np.zeros((side, side), 'u1')
    owners = np.isin(low['joints'][:, 0], [list(low['bones']).index(key) for key in plan['unlitBones']])
    face = low['tri'][:int(low['exterior_count'])]
    inert = owners[face].sum(1) >= 2
    inert |= low['points'][face, 1].max(1) < plan['unlitBelow']
    for coordinates in uv[:len(face)][inert]:
        cv2.fillConvexPoly(forbidden, np.rint(coordinates * side - .5).astype('i4'), 1)
    # These castings have no apertures. Their UV gutters must stay dark too.
    masks[:, :, 3:5] *= (cv2.dilate(forbidden, np.ones((5, 5), 'u1')) == 0)[:, :, None]


def neutral_base(colour, masks, palette, neutral_top=None):
    # The pack measures grey from the mean masked luminance at the 256 mip.
    size = colour.shape[0]
    neutral = masks[:, :, :3]
    if neutral_top and neutral_top < len(masks):
        neutral = cv2.resize(neutral, (neutral_top, neutral_top), interpolation=cv2.INTER_AREA)
        neutral = np.floor(neutral * 255 + .5) / 255
    parts = (neutral, masks[:, :, 3:])
    share = sum(cv2.resize(group.sum(2), (size, size), interpolation=cv2.INTER_LINEAR) for group in parts)
    cast = sum(cv2.resize(group @ palette[i * 3:i * 3 + 3], (size, size), interpolation=cv2.INTER_LINEAR)
               for i, group in enumerate(parts))
    sample = cv2.resize(masks.sum(2), (256, 256), interpolation=cv2.INTER_AREA)
    if not sample.any():
        return pixels(srgb(colour))
    low, high = .001, 1.
    for _ in range(16):
        grey = (low + high) * .5
        corrected = np.clip(colour / (1 - share[:, :, None] + cast / grey), 0, 1)
        small = cv2.resize(corrected, (256, 256), interpolation=cv2.INTER_AREA)
        measured = (sample * (small @ [.2126, .7152, .0722])).sum() / sample.sum()
        if measured > grey:
            low = grey
        else:
            high = grey
    if grey < .005:
        raise ValueError("Default dyes are too bright for the scan. Use its measured palette.")
    base = pixels(srgb(corrected))
    back = linear(base.astype('f4') / 255) * (1 - share[:, :, None] + cast / round(grey, 4))
    error = np.abs(pixels(srgb(back)).astype('i2') - pixels(srgb(colour)))
    print(f'Dye-neutral grey {grey:.4f}, default pigment error {error.mean():.2f}/255 per channel', flush=True)
    return base


def wear(points, albedo, extent):
    # Scrapes cross adjacent plates at a shared height; the recesses collect oxide.
    x, y, z = (points / extent).T
    scratch = np.zeros_like(x)
    for cz, cy, length in [(-.15, .31, .09), (.04, .30, .055), (.28, .27, .045), (-.18, .16, .052)]:
        u = (z - cz) / length
        for offset in (0, .009):
            v = (y - cy - offset - .23 * (z - cz) - .003 * np.sin(2 * u)) / .003
            scratch = np.maximum(scratch, np.exp(-np.minimum(40, v * v + u ** 4)))
    scratch *= ramp(.025, .085, np.abs(x))
    light = albedo.mean(1)
    groove = 1 - ramp(.11, .33, light)
    stain = np.sin(85 * z + 49 * y) * np.cos(63 * x - 27 * y)
    damage = np.column_stack([.50 + .20 * light, .38 + .18 * light, .29 + .19 * light, scratch * .93])
    rust = np.column_stack([.27 + .11 * light, .12 + .09 * light, .068 + .08 * light,
                            np.clip(.16 + .24 * groove + .20 * stain, 0, 1)])
    return damage, rust
