"""Paint the two sRGB injury and decay overlays on the placed mesh."""

from pathlib import Path
import sys

import numpy as np
from PIL import Image, PngImagePlugin

HERE = Path(__file__).resolve().parent
WORK = HERE.parents[5] / 'var/pitbull'
sys.path.insert(0, str(HERE.parents[1] / 'carbonemys' / 'tex'))
sys.path.append(str(HERE.parent))
from sculpt_transfer import interp, padded, raster, unit
import decay
import wounds

SIZE = 1024


def write_maps():
    with np.load(WORK / 'atlas.npz') as src:
        atlas = dict(src)
    face, bary = raster(atlas['uv'], SIZE)
    valid = face >= 0
    with Image.open(HERE / 'pitbull_base.png') as image:
        base = np.asarray(image.convert('RGB').resize((SIZE, SIZE), Image.Resampling.BOX))
    painters = {'hurt': wounds.paint, 'decay': decay.paint}
    layers = {name: np.zeros((SIZE, SIZE, 4), dtype='u1') for name in painters}
    pixels = np.flatnonzero(valid)
    for start in range(0, len(pixels), 32768):
        y, x = np.unravel_index(pixels[start:start+32768], valid.shape)
        faces = face[y, x]
        uvw = bary[y, x]
        weights = np.column_stack((1 - uvw.sum(axis=1), uvw))
        pos = interp(atlas['pos'], atlas['tri'][faces], weights)
        normals = unit(np.einsum('ijk,ij->ik', atlas['normal'][faces], weights))
        coat = base[y, x].astype('f4') / 255
        for name, paint in painters.items():
            rgb, alpha = paint(pos, normals, coat, atlas['role'][faces])
            if alpha.dtype != np.uint8 or not np.isfinite(rgb).all():
                raise ValueError(f'Invalid colour or timing in {name}')
            layers[name][y, x, :3] = np.rint(255 * np.clip(rgb, 0, 1))
            layers[name][y, x, 3] = alpha
    # The game gives every occupied hurt pixel precedence over decay.
    layers['decay'][layers['hurt'][..., 3] > 0] = 0
    tag = PngImagePlugin.PngInfo()
    tag.add(b'sRGB', bytes([0]))
    for name, rgba in layers.items():
        rgba[rgba[..., 3] == 0] = 0
        padded(rgba, valid, 4)
        path = HERE / f'pitbull_{name}.png'
        temp = path.with_suffix('.tmp.png')
        Image.fromarray(rgba).save(temp, pnginfo=tag)
        temp.replace(path)


if __name__ == '__main__':
    write_maps()
