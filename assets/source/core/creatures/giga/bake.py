"""Transfer the sculpt, preserving the markings under six blended colours."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import numpy as np

HERE = Path(__file__).resolve().parent


def pigment(p, rgb, ramp):
    x, y, z = p.T
    red, green, blue = rgb.T
    r = abs(x)
    light = .28*red+.58*green+.14*blue
    crest = ramp(.081, .187, red-green)*ramp(.36, .22, green)
    bib = ramp(.30, .64, light)
    face = ramp(5.18, 6.53, z)
    scute = ramp(.27, .105, r)*ramp(4.8, 4.21, z)*ramp(4.36, 5.52, y)
    bars = ramp(.234, .132, light)*ramp(.38, .77, r)*ramp(3.3, 4.2, y)
    leg = ramp(3.97, 2.72, y)*ramp(.42, .91, r)
    eye = ramp(.28, .116, np.hypot(y-7.13, z-7.16))
    mouth = ramp(6.85, 7.78, z)*ramp(6.65, 6.32, y)
    toes = ramp(.53, .31, y)*ramp(.49, .88, z)
    remaining = (1-eye)*(1-mouth)*(1-toes)
    return remaining, [(3, face, .53), (5, scute, .67), (2, crest, .78),
                       (4, leg, .72), (1, bib, .69), (0, 1, .62+.18*bars)]


def transfer(folder, markings, wound_frame, finish=None):
    sys.path[:0] = [str(folder), str(HERE.parent)]
    sys.argv = [__file__, folder.name]
    import reef_maps
    from equus import bake as painter

    def weights(p, rgb):
        left, dyes = markings(p, rgb, reef_maps.ramp)
        result = np.zeros((len(p), 6), 'f4')
        for i, field, strength in dyes:
            amount = left*np.clip(field, 0, 1)
            result[:, i] = amount*strength
            left -= amount
        return result

    # Use the same tangent projection and wound brush as the horse.
    paint = painter.layers
    painter.HERE = folder
    painter.markings = weights
    painter.layers = lambda uv, p, tri, image: paint(uv, wound_frame(p), tri, image)
    dest = folder/'tex'
    dest.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=dest) as work:
        painter.OUT = Path(work)
        painter.bake()
        if finish:
            finish(folder, painter)
        for path in painter.OUT.glob('*.png'):
            path.replace(dest/path.name)


if __name__ == '__main__':
    from iris import paint
    transfer(HERE, pigment, lambda p: (p-[0, 0, 1.87])/[2.5, 3.36, 4.34], paint)
