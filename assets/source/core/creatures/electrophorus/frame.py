"""Turn the nose down +Z and distribute the flanks over four pairs of charts."""
import numpy as np

TARGET = 3490


def orient(p):
    return p[:, (2, 1, 0)] * [1, 1, -1]


def place(p):
    return orient(p)*2.75 + [0, .045, .4]


def chart(p, n):
    x, y, z = p
    if abs(x) > .11 and 1 < z < 1.24:
        return 'fin', x > 0, n.x*x > 0
    return 'flank', x > 0, int((z+1.65)/.83)


def regions(p, colour):
    x, y, z = p.T
    r, g, b = colour.T
    labels = np.zeros(len(p), 'u1')
    stripe = .253 + .019*np.maximum(z-.44, 0) + .014*np.minimum(z+.52, 0)
    labels[y > stripe+.008] = 2
    labels[(r > b*.95) & (y < .206)] = 1
    labels[(y < .108 + .055*np.maximum(-z, 0)) & (z < 1.28) & (b > r)] = 3
    labels[(abs(x) > .097) & (y < .22) & (z > 1.08)] = 4
    marbling = (g > .355) & (b > r+.18) & (y > .19)
    labels[marbling | ((abs(y-stripe) < .011) & (z < 1.275))] = 5
    eye = (z-1.487)**2+(y-.277)**2 < .023**2
    mouth = (z > 1.321) & (y > .125) & (y < .256) & (r > .68*g)
    labels[eye | mouth] = 6
    return labels


def finish(folder, base):
    from PIL import Image
    from feather_dyes import feather
    from paint import linear, srgb, to_image

    feather('electrophorus', 256, .008)
    inks = [Image.open(folder/f'electrophorus_dyes{i}.png') for i in (1, 2)]
    weights = np.dstack([image.resize(base.size, Image.Resampling.BILINEAR) for image in inks]).astype('f4')/255
    rgb = linear(np.asarray(base, 'f4')/255)
    light = rgb.mean(2, keepdims=True)
    # Match the brightness of the underpainting to the feathered dyes at the stripe and throat.
    reference = [np.median(light[weight > .55]) for weight in weights.transpose(2, 0, 1)]
    coverage = weights.sum(2, keepdims=True)
    mean = np.sum(weights*reference, 2, keepdims=True)+.12*(1-coverage)
    undercoat = (.9*light+.1*rgb)*(.12/mean)
    to_image(srgb(undercoat*coverage+rgb*(1-coverage))).save(folder/'electrophorus_base.png')
