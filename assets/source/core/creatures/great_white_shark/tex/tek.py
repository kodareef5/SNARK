"""Bake titanium plates, blackened hardware and technical textiles for the shark saddle."""
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
SIZE = 1024
GUNMETAL, CUSHION, WEB, TITANIUM, RUBBER, COBALT, PVD, GLASS = range(8)

# sRGB conductor color, linear roughness and metallic. Upholstery uses a dielectric response.
FINISH = [
    ((71, 81, 88), 135, 235), ((39, 54, 62), 182, 0),
    ((46, 59, 65), 199, 0), ((174, 185, 186), 113, 247),
    ((29, 39, 44), 191, 0), ((52, 83, 109), 124, 16),
    ((111, 128, 136), 87, 239), ((20, 41, 51), 35, 4),
]


def field(rng, width, height, shape):
    """Pull small noise fields along the mill direction without a repeating stripe."""
    pixels = rng.integers(0, 256, size=(height, width), dtype=np.uint8)
    smooth = Image.fromarray(pixels).resize((shape[1], shape[0]), Image.Resampling.BICUBIC)
    return np.asarray(smooth, dtype=float) / 127.5 - 1


def track(u, v, points):
    distance = np.full_like(u, np.inf)
    for (x, y), (end_x, end_y) in zip(points, points[1:]):
        # The plate island is twice as long fore to aft as it is across.
        vx, vy = end_x - x, (end_y - y) * 2
        along = np.clip(((u - x) * vx + (v - y) * 2 * vy) / (vx * vx + vy * vy), 0, 1)
        distance = np.minimum(distance, np.hypot(u - x - along * vx, 2 * (v - y) - along * vy))
    return distance


def color_mix(base, other, amount):
    return base * (1 - amount[..., None]) + np.asarray(other) * amount[..., None]


def metal_surface(tile, u, v, rng):
    tone, roughness, metallic = FINISH[tile]
    grain = .54 * field(rng, 155, 5, u.shape) + .46 * field(rng, 67, 13, u.shape)
    wash = field(rng, 11, 7, u.shape)
    scuff = np.zeros_like(u)
    for _ in range(22):
        x, y = rng.uniform(.07, .93, 2)
        length, angle = rng.uniform(.018, .12), rng.uniform(-.22, .22)
        d = track(u, v, [(x, y), (x + angle * length, y + length)])
        scuff = np.maximum(scuff, np.exp(-(d / .0036) ** 2) * rng.uniform(.22, .72))

    # The broad faces carry a shallow milled return with a raised, burnished shoulder.
    routed = tile in (PVD, COBALT, GUNMETAL, TITANIUM)
    if routed:
        points = [(.14, .12), (.14, .38), (.22, .45), (.22, .62)]
        if tile == TITANIUM:
            points = [(.12,.18),(.12,.67),(.23,.77),(.40,.77)]
        elif tile == GUNMETAL:
            points = [(.77, .24), (.77, .59), (.85, .66), (.85, .82)]
        elif tile == COBALT:
            points = [(.22, .17), (.22, .42), (.31, .50)]
        d = track(u, v, points)
        cut = np.exp(-(d / .009) ** 2)
        lip = np.exp(-((d - .017) / .0065) ** 2)
    else:
        cut = lip = np.zeros_like(u)

    edge = np.minimum.reduce((u, 1-u, 2*v, 2*(1-v)))
    bevel = np.clip(edge / .036, 0, 1)
    polished = np.exp(-((edge - .020) / .011) ** 2) * (.70 + .22 * wash)
    color = np.asarray(tone) + (4*grain + 4*wash)[..., None]
    color = color_mix(color, (48, 59, 67), .67 * cut)
    color = color_mix(color, (211, 215, 213), .35*polished + .18*lip + .26*scuff)
    # Captive countersunk fasteners follow the loaded corners of the long plates.
    socket = np.zeros_like(u)
    seat = np.zeros_like(u)
    if tile in (TITANIUM,PVD,COBALT):
        for x,y in [(.18,.13),(.82,.83)]:
            xx,yy = u-x,2*(v-y)
            radius = np.hypot(xx, yy)
            hexagon = np.maximum.reduce([abs(xx*np.cos(t)+yy*np.sin(t)) for t in (0,np.pi/3,2*np.pi/3)])
            socket = np.maximum(socket,np.clip((.023-hexagon)/.008,0,1))
            seat = np.maximum(seat,np.exp(-((radius-.044)/.009)**2))
        color = color_mix(color,(31,42,49),.87*socket+.55*seat)
    rough = roughness + 17*grain + 12*wash + 35*cut - 33*polished - 23*lip - 28*scuff
    orm = np.stack([253-64*cut-81*socket-31*seat, rough+40*socket+12*seat, metallic-46*cut], axis=2)
    height = .39*grain + .29*wash + 1.95*bevel - 2.6*cut + .78*lip - .67*scuff - 3.4*socket - 1.7*seat
    return color, orm, height


def soft_surface(tile, u, v, rng):
    tone, roughness, metallic = FINISH[tile]
    grain = field(rng, 92, 137, u.shape)
    if tile == WEB:
        nap = np.cos(2*np.pi*(37*u + 14*v)) * np.cos(2*np.pi*(8*u - 107*v))
    elif tile == CUSHION:
        perforation = np.hypot((u*13 + np.floor(v*26)%2*.5)%1-.5, (v*26)%1-.5)
        nap = -.96*np.exp(-(perforation/.20)**2) + .18*grain
    else:
        nap = .64*np.cos(2*np.pi*(38*v + 4*u)) + .36*grain
    color = np.asarray(tone) + (6*nap + 1.8*grain)[..., None]
    orm = np.stack([247+8*nap, roughness+10*nap+4*grain, np.full_like(u, metallic)], axis=2)
    return color, orm, .62*nap


def optical_surface(tile, u, v, rng):
    grain = field(rng, 5, 7, u.shape)
    edge = np.minimum.reduce([u, 1-u, 2*v, 2*(1-v)])
    port = np.clip(edge/.14,0,1)
    color = np.stack([17+5*port, 30+14*port, 37+17*port],axis=2)
    orm = np.stack([239+10*port, 37-7*port+2*grain, np.full_like(u,4)],axis=2)
    return color,orm,.03*grain


def bake():
    atlas = {name: np.zeros((SIZE, SIZE, 3), dtype=np.uint8) for name in ('base', 'mro', 'normal')}
    width, height = SIZE//4, SIZE//2
    yy, xx = np.mgrid[0:height, 0:width]
    # Mesh islands reserve four percent at each edge. Extend their texels into that gutter.
    u = np.clip(((xx+.5)/width-.04)/.92, 0, 1)
    v = np.clip((1-(yy+.5)/height-.04)/.92, 0, 1)
    for index in range(8):
        rng = np.random.default_rng(57619 + index)
        surface = optical_surface if index == GLASS else soft_surface if index in (CUSHION, WEB, RUBBER) else metal_surface
        color, orm, tall = surface(index, u, v, rng)
        dy, dx = np.gradient(tall)
        normal = np.stack([-dx, dy, np.ones_like(dx)], axis=2)
        normal /= np.linalg.norm(normal, axis=2, keepdims=True)
        x, y = (index % 4) * width, (1-index//4) * height
        for name, result in [('base', color), ('mro', orm), ('normal', 127.5*(normal+1))]:
            atlas[name][y:y+height, x:x+width] = np.rint(result).clip(0, 255).astype(np.uint8)
    for name, data in atlas.items():
        image = Image.fromarray(data)
        if name != 'base':
            image = image.resize((SIZE//2, SIZE//2), Image.Resampling.LANCZOS)
        image.save(ROOT / f'tek_{name}.png', optimize=True)


if __name__ == '__main__':
    bake()
