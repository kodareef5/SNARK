"""Orthographic review pictures of a textured mesh, in metres, for the Argentavis's sheets."""

from pathlib import Path
import sys

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
OUT = ROOT / 'var/argentavis'
RAW = ROOT / 'assets/raw/generated/argentavis.glb'
sys.path.insert(0, str(HERE.parent / 'carbonemys/tex'))
sys.path.insert(0, str(HERE))
from paint import Source  # noqa: E402
from sculpt_transfer import sample  # noqa: E402
from frame import place, place_normals  # noqa: E402

VIEWS = {
    'side': [1, 0, 0], 'front': [0, -1, 0], 'top': [0, 0, 1], 'below': [0, 0, -1],
    'back': [0, 1, 0], 'three-quarter': [1, -.9, .55], 'rear-quarter': [-1, 1, .6],
}


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def sculpt():
    """The raw sculpt placed in metres, with corner normals, corner UVs and its base picture."""
    src = Source(RAW)
    prim = src.doc['meshes'][0]['primitives'][0]
    a = prim['attributes']
    tri = src.accessor(prim['indices']).reshape(-1, 3).astype(np.int64)
    pos = place(src.accessor(a['POSITION']).astype(np.float64))
    normal = unit(place_normals(src.accessor(a['NORMAL']).astype(np.float64)))
    uv = src.accessor(a['TEXCOORD_0']).astype(np.float64)
    mat = src.doc['materials'][prim['material']]['pbrMetallicRoughness']
    base = np.asarray(src.image(mat['baseColorTexture']), np.float32)
    return dict(pos=pos, tri=tri, normal=normal[tri], uv=uv[tri], base=base)


def render(mesh, toward, centre, span, size=(640, 480), colour=None, grid=0.):
    """One orthographic picture looking along -toward. colour(face, w) may give each hit its own RGB."""
    width, height = size
    back = unit(np.array(toward, float))
    up_ref = np.array([0, 0, 1.]) if abs(back[2]) < .999 else np.array([0, 1., 0])
    right = unit(np.cross(up_ref, back))
    up = np.cross(back, right)
    y, x = np.mgrid[:height, :width]
    x = (x + .5 - width / 2) * span / width
    y = (height / 2 - y - .5) * span / width
    origin = np.asarray(centre) + 20 * back + x[..., None] * right + y[..., None] * up
    scene = EmbreeScene()
    TriangleMesh(scene, np.ascontiguousarray(mesh['pos'], 'f4'), np.ascontiguousarray(mesh['tri'], 'i4'))
    hit = scene.run(np.ascontiguousarray(origin.reshape(-1, 3), 'f4'),
                    np.ascontiguousarray(np.broadcast_to(-back, (width * height, 3)), 'f4'), output=1)
    pixels = np.full((height * width, 3), [222, 226, 228], np.float32)
    if grid:
        # Lines every `grid` metres across the background, darker every metre and on the axes.
        u = (x + np.dot(centre, right)).ravel()
        v = (y + np.dot(centre, up)).ravel()
        px = span / width
        for value in (u, v):
            near = lambda step: np.abs((value + step / 2) % step - step / 2) < px * .6
            pixels[near(grid)] = [196, 203, 207]
            pixels[near(1.)] = [160, 172, 178]
            pixels[np.abs(value) < px * .8] = [96, 120, 132]
    ok = hit['primID'] >= 0
    face = hit['primID'][ok]
    w = np.stack([1 - hit['u'][ok] - hit['v'][ok], hit['u'][ok], hit['v'][ok]], 1)
    n = unit(np.einsum('nij,ni->nj', mesh['normal'][face], w))
    n = np.where((n @ back)[:, None] < 0, -n, n)
    light = unit(back * .7 + up * .8 - right * .45)
    if colour is not None:
        base = colour(face, w)
    elif 'uv' in mesh:
        base = sample(mesh['base'], np.einsum('nij,ni->nj', mesh['uv'][face], w))
    else:
        base = np.broadcast_to([180., 172., 160.], n.shape)
    lambert = np.maximum(0, n @ light)
    pixels[ok] = base * (.5 + .55 * lambert[:, None])
    picture = Image.fromarray(np.clip(pixels, 0, 255).astype('u1').reshape(height, width, 3))
    return picture


def panel(pictures, cols, title=None):
    w, h = pictures[0][1].size
    top = 34 if title else 0
    rows = (len(pictures) + cols - 1) // cols
    result = Image.new('RGB', (cols * w, top + rows * (h + 26)), '#e1e4e5')
    draw = ImageDraw.Draw(result)
    font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 15)
    if title:
        draw.text((12, 8), title, font=ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 18), fill='#1d2b30')
    for i, (label, picture) in enumerate(pictures):
        x, y = i % cols * w, top + i // cols * (h + 26)
        draw.text((x + 10, y + 5), label, font=font, fill='#26363c')
        result.paste(picture, (x, y + 26))
    return result
