"""Paint the saddle's leather, wood, cloth and metal on their original atlas."""
from pathlib import Path

import numpy as np
from PIL import Image


def build(folder):
    size = 1024
    row, col = np.indices((size, size), dtype=np.float32)
    u, v = (col + .5) / size, 1 - (row + .5) / size

    def hash2(x, y):
        return np.mod(np.sin(x * 127.1 + y * 311.7) * 43758.5453, 1)

    def noise(frequency):
        x, y = u * frequency, v * frequency
        a, b = np.floor(x), np.floor(y)
        x, y = x - a, y - b
        x, y = x*x*(3-2*x), y*y*(3-2*y)
        return ((1-y) * ((1-x)*hash2(a,b) + x*hash2(a+1,b))
                + y * ((1-x)*hash2(a,b+1) + x*hash2(a+1,b+1)))

    grain, broad = noise(190), noise(34)
    wood, metal, cloth = (u < .5) & (v < .48), (u >= .5) & (v < .49), (u > .5) & (v > .5)
    base = np.zeros((*u.shape, 3))
    for mask, color in [(np.ones_like(u, bool), [.35,.207,.128]), (cloth,[.272,.31,.25]),
                        (wood,[.39,.255,.142]), (metal,[.55,.41,.23])]:
        color = np.array(color)
        linear = np.where(color <= .04045, color/12.92, ((color+.055)/1.055)**2.4)
        base[mask] = linear * (.83 + .24*broad[mask,None] + .12*grain[mask,None])
    weave = np.sin(u*700)*np.sin(v*620)
    height = .00054*grain + .00038*broad + .00032*weave*cloth
    seam = (np.abs(np.sin(u*27)) > .994) & (np.sin(v*213) > .15) & (v > .5)
    base[seam] *= 1.38
    height[seam] += .0008
    dy, dx = np.gradient(height, 2/size)
    normal = np.stack([-dx,dy,np.ones_like(height)], -1)
    normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
    pictures = {
        'base': np.where(base <= .0031308, 12.92*base, 1.055*np.clip(base,0,1)**(1/2.4)-.055),
        'packed': np.stack([.98-.035*broad,np.where(metal,.37,.71+.11*grain),metal*.78], -1),
        'normal': normal*.5+.5,
        'height': (height-height.min())/max(.0001,height.max()-height.min()),
    }
    for name, values in pictures.items():
        path = folder / f'turtle_saddle_{name}.png'
        temp = path.with_suffix('.tmp.png')
        Image.fromarray(np.clip(np.rint(values*255),0,255).astype('uint8')).save(temp)
        temp.replace(path)


if __name__ == '__main__':
    build(Path(__file__).resolve().parent)
