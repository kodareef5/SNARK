"""Spread colour across the skin in model space, including across UV seams."""

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates


def feather(folder, mask, palette, position, tri, uv, raster, interp):
    size = len(mask)
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, tri[face[valid]], np.column_stack([1-w.sum(1), w]))
    # Average nearby scales in metres so a smaller UV island has the same edge.
    step = .018 if folder.parent.name == 'carno' else .009
    coords = (p-p.min(axis=0)).T/step
    voxels = coords.round().astype('i4')
    shape = tuple(voxels.max(1)+1)
    hits = np.ravel_multi_index(voxels, shape)
    labels = mask[valid]

    def density(choose):
        counts = np.bincount(hits[choose], minlength=np.prod(shape)).reshape(shape).astype('f4')
        return map_coordinates(gaussian_filter(counts, 1.8), coords, order=1, mode='nearest')

    total = density(labels < 6).clip(.0001)
    weights = np.zeros((*mask.shape, 6), 'f4')
    # Keep the tips of narrow stripes and individual feather markings in the broader gradient.
    for k in range(6):
        src = (mask == k).astype('f4')
        tight = gaussian_filter(src, 1.75)[valid]
        broad = density(labels == k)/total
        weights[valid, k] = .65*broad+.35*tight
    neutral = gaussian_filter((mask == 6).astype('f4'), 1.25)[valid]
    weights[valid] *= ((1-neutral)/weights[valid].sum(axis=1).clip(.0001))[:, None]
    near = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    weights[~valid] = weights[tuple(near[:, ~valid])]
    # Difference the cumulative weights so integer channels sum to at most 255.
    edges = np.rint(255*weights.cumsum(2)).clip(0, 255)
    packed = np.diff(edges, axis=2, prepend=0).astype('u1')
    for k, suffix in enumerate(('mask', 'mask2')):
        Image.fromarray(packed[..., 3*k:3*k+3]).save(folder/f'{folder.parent.name}_{suffix}.png')
    return .11+(packed.astype('f4')/255)@(palette-.11)
