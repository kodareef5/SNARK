"""After baking the small skins, run this script to turn their markings into dye weights."""
from pathlib import Path
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE/'carbonemys/tex'), str(HERE/'pitbull/tex')]
from colour_zones import PALETTE
from paint import Source
from sculpt_transfer import interp, raster, unit


def feather(name, size, width):
    folder = HERE/name/'tex'
    body = Source(folder.parent/'body.glb')
    prim = body.doc['meshes'][0]['primitives'][0]
    uv, pos, norm = [body.accessor(prim['attributes'][k]) for k in ('TEXCOORD_0', 'POSITION', 'NORMAL')]
    tri = body.accessor(prim['indices']).reshape(-1, 3)
    face, bary = raster(uv[tri], size)
    valid = face >= 0
    w = bary[valid]
    w = np.column_stack([1-w.sum(1), w])
    points = interp(pos, tri[face[valid]], w)
    normals = unit(interp(norm, tri[face[valid]], w))
    label = np.asarray(Image.open(folder/f'{name}_mask.png'))
    inks = []
    for colour in PALETTE:
        image = Image.fromarray(np.all(label == colour, axis=2).astype('u1')*255)
        inks.append(np.asarray(image.resize((size, size), Image.Resampling.BOX))[valid])
    inks = np.column_stack(inks).astype('f4')/255
    # Match across UV seams but keep the two faces of a membrane separate.
    tree = cKDTree(points)
    mixed = np.zeros_like(inks)
    for start in range(0, len(points), 8192):
        at = slice(start, start+8192)
        distance, ids = tree.query(points[at], k=48)
        facing = np.einsum('ij,ikj->ik', normals[at], normals[ids]).clip(0, 1)
        nearby = np.exp(-.5*(distance/width)**2)*facing**2
        weight = np.einsum('ij,ijk->ik', nearby, inks[ids])/nearby.sum(1, keepdims=True)
        # Keep each scale's core and taper its colour into its neighbours.
        mixed[at] = .15*inks[at]+.85*weight
    # Protect the eyes, teeth and tongue from dye that reaches the edge of a marking.
    mixed[:, 6] = np.maximum(inks[:, 6], mixed[:, 6])
    share = mixed[:, :6]
    share *= ((1-mixed[:, 6])/np.maximum(.0001, share.sum(1)))[:, None]
    # Quantise the cumulative sum so six rounded channels never exceed full coverage.
    cuts = np.rint(np.cumsum(share, axis=1)*255)
    pixels = np.zeros((size, size, 6), 'u1')
    pixels[valid] = np.diff(cuts, axis=1, prepend=0)
    nearest = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    pixels[~valid] = pixels[tuple(nearest[:, ~valid])]
    for i in range(2):
        Image.fromarray(pixels[..., i*3:i*3+3]).save(folder/f'{name}_dyes{i+1}.png')


if __name__ == '__main__':
    feather('dilophosaur', 512, .009)
    feather('dimorph', 512, .0031)
    feather('coelacanth', 256, .0043)
    feather('cnidaria', 256, .006)
