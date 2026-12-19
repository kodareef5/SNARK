"""Bake the sixteen mill finishes in one atlas. The last tile powers the light guides."""
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
# Albedo, roughness and metallic response.
FINISH = [
    ('151e29', 106, 150), ('374759', 97, 195), ('687e92', 83, 203), ('c4d4df', 77, 213),
    ('cedbe2', 106, 46), ('788b9d', 108, 70), ('161a20', 197, 8), ('060c15', 163, 4),
    ('995728', 96, 193), ('ed973b', 81, 130), ('0a425b', 85, 107), ('0d7284', 70, 111),
    ('283648', 112, 105), ('596777', 122, 180), ('b8c6d0', 63, 241), ('38efff', 57, 10),
]


def bake():
    n = 256
    rng = np.random.default_rng(704)
    images = np.zeros((4, 4*n, 4*n, 3), dtype=np.uint8)
    y, x = np.mgrid[:n, :n]
    for i, (colour, rough, metal) in enumerate(FINISH):
        tile = images[:, i//4*n:(i//4+1)*n, i%4*n:(i%4+1)*n]
        grain = rng.normal(0, 1, x.shape)
        brush = rng.normal(0, 1, (n, 1))
        wear = np.zeros_like(grain)
        for _ in range(90):
            u, v, angle = rng.uniform(0, n), rng.uniform(0, n), rng.normal(0, .21)
            wear += np.maximum(0, 1-np.abs(y-v-angle*(x-u)))*np.maximum(0, 1-np.abs(x-u)/rng.uniform(4, 41))
        relief = grain*.012 + brush*.017 - wear*.1
        if i == 6:
            relief += .24*np.cos((x+y)*.46)*np.cos((x-y)*.46)
        dy, dx = np.gradient(relief)
        color = np.array(list(bytes.fromhex(colour)))
        tile[0] = np.clip(color + (grain*3 + brush*2 + wear*24)[..., None], 0, 255)
        tile[1] = np.clip(np.stack((128-dx*129, 128+dy*129, 255-64*(dx*dx+dy*dy)), axis=-1), 0, 255)
        tile[2, :, :, 0] = np.clip(247+relief*40, 0, 255)
        tile[2, :, :, 1] = np.clip(rough + grain*6 + brush*5 - wear*27, 0, 255)
        tile[2, :, :, 2] = metal
        if i == 15:
            tile[3, :, :, 0] = 255
    for image, role in zip(images, ('base', 'normal', 'packed', 'light')):
        path = HERE/f'tek_chainsaw_{role}.png'
        tmp = path.with_suffix('.new.png')
        Image.fromarray(image).save(tmp)
        tmp.replace(path)


if __name__ == '__main__':
    bake()
