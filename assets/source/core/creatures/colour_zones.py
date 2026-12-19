"""Split the sculpt's markings into dyes and keep its fine shading under each colour."""
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter

from paint import linear, srgb, to_image
from sculpt_transfer import interp, raster

PALETTE = np.array([(255, 0, 0), (0, 255, 0), (0, 0, 255), (0, 255, 255),
                    (255, 0, 255), (255, 255, 0), (0, 0, 0)], 'u1')


def zones(folder, base, uv, position, triangles, select):
    size = base.width//2
    face, bary = raster(uv, size)
    valid = face >= 0
    w = bary[valid]
    p = interp(position, triangles[face[valid]], np.column_stack([1-w.sum(1), w]))
    colour = np.asarray(base.resize((size, size), Image.Resampling.BOX), 'f4')/255
    labels = np.full(face.shape, 6, 'u1')
    labels[valid] = select(p, colour[valid])
    votes = [gaussian_filter(((labels == k) & valid).astype('f4'), .68) for k in range(7)]
    labels = np.argmax(votes, axis=0).astype('u1')
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    labels[~valid] = labels[tuple(nearest[:, ~valid])]
    name = folder.parent.name
    Image.fromarray(PALETTE[labels]).save(folder/f'{name}_mask.png')

    # A saturated blue shell has hardly any red. Use all channels to recover its relief.
    rgb = linear(np.asarray(base, 'f4')/255)
    strength = rgb.mean(2)
    for k in range(6):
        area = np.repeat(np.repeat(labels == k, 2, axis=0), 2, axis=1)
        light = strength[area, None]
        reference = np.median(light)
        rgb[area] = (.90*light + .10*rgb[area]) * (.12/reference)
    to_image(srgb(rgb)).save(folder/f'{name}_base.png')
