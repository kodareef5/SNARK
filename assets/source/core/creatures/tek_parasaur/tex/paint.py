"""Paint replaceable enameled plates, machined drive parts and a separate luminous optic."""
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
CELL = 256
# PNG rows run from the top. Each swatch gives pigment, roughness, metal and dye slot.
FINISHES = [
    ((192, 191, 180), .39, .02, 0), ((177, 182, 182), .43, .02, 1),
    ((168, 170, 168), .50, .03, 2), ((185, 166, 145), .33, .79, 3),
    ((56, 66, 73), .48, .83, -1), ((125, 143, 151), .34, .93, -1),
    ((151, 106, 75), .35, .91, -1), ((59, 71, 79), .53, .08, -1),
    ((195, 195, 187), .35, .03, 0), ((191, 199, 199), .22, .93, -1),
    ((38, 42, 44), .78, .01, -1), ((172, 161, 145), .32, .85, -1),
    ((76, 87, 88), .49, .65, -1), ((183, 183, 171), .43, .02, 1),
    ((53, 57, 56), .75, .01, -1), ((128, 143, 151), .37, .81, -1),
]


def byte(values):
    return np.clip(np.rint(values), 0, 255).astype(np.uint8)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def paint(rgb, target, weight):
    return rgb * (1 - weight[..., None]) + target * weight[..., None]


def segment(x, y, a, b, width):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = np.clip(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy), 0, 1)
    return 1 - smooth(width * .50, width * 1.5, np.hypot(x - a[0] - t * dx, y - a[1] - t * dy))


def mottling(rng, grid, side=CELL):
    coarse = Image.fromarray(rng.random((grid, grid)).astype('float32'))
    return np.asarray(coarse.resize((side, side), Image.Resampling.BICUBIC)) - .5


def screws(x, y, centers):
    depth, ring = np.zeros_like(x), np.zeros_like(x)
    for cx, cy in centers:
        radius = np.hypot(x - cx, y - cy)
        rim = np.exp(-((radius - .026) / .008) ** 2)
        hexagon = np.maximum.reduce([abs((x - cx) * np.cos(a) + (y - cy) * np.sin(a)) for a in (0, np.pi / 3, -np.pi / 3)])
        depth = np.maximum(depth, 1 - smooth(.010, .016, hexagon))
        ring = np.maximum(ring, rim)
    return depth, ring


def swatch(index):
    pigment, rough, metal, dye = FINISHES[index]
    rng = np.random.default_rng(40291 + index)
    y, x = (np.indices((CELL, CELL)) + .5) / CELL
    # Eight perimeter pixels also give each island its own mip padding.
    x = np.clip((x - .045) / .91, 0, 1)
    y = np.clip((y - .045) / .91, 0, 1)
    broad = mottling(rng, 6)
    fine = mottling(rng, 33)
    grit = rng.uniform(-.5, .5, x.shape)
    brushed = np.sin(2 * np.pi * (y * 42 + .14 * broad)) * .55 + fine * .9
    edge = np.minimum.reduce([x, y, 1 - x, 1 - y, (x + y - .085) * .707, (2 - x - y - .105) * .707])
    seam = np.exp(-((edge - .065) / .009) ** 2)
    lip = np.exp(-((edge - .084) / .012) ** 2)
    ceramic = index in (0, 1, 2, 7, 8, 13)
    rubber = index in (10, 14)
    coating = .00010 * grit + .00018 * fine if ceramic or rubber else .00027 * brushed
    rgb = np.array(pigment) * (1 + (.034 * broad + .015 * fine + .016 * grit)[..., None])
    height = .015 + coating + .00035 * broad
    ao = np.full(x.shape, .984)
    roughness = rough + .044 * fine + .030 * broad
    metallic = np.full(x.shape, metal)
    share = np.full(x.shape, .88 if dye != 3 else .84)
    if ceramic or index in (3, 4, 6):
        line = seam * (.25 if index in (4, 8) else .77)
        rgb = paint(rgb, np.array([67, 73, 72]), line * .43)
        rgb += (lip * 4)[..., None]
        ao -= line * .21
        height += .0005 * lip - .00094 * line
        roughness += .064 * line
        share *= 1 - .32 * line
    if ceramic or index in (3, 6):
        # Fractures break up along the rubbed edges and expose fine titanium alloy.
        chips = smooth(.67, .82, .47 * broad + .64 * fine + .25 * grit + np.exp(-abs(edge - .024) / .032) * .78)
        scars = np.zeros_like(x)
        for _ in range(4 if index in (0, 2, 6, 13) else 2):
            px, py = rng.uniform(.12, .88, 2)
            scars = np.maximum(scars, segment(x, y, (px, py), (px + rng.uniform(.05, .21), py - rng.uniform(.02, .09)), rng.uniform(.0018, .0038)))
        exposed = np.maximum(chips, scars * (.28 + .45 * smooth(-.25, .25, fine)))
        rgb = paint(rgb, np.array([133, 140, 142]), exposed * .92)
        metallic = metallic * (1 - exposed) + .88 * exposed
        roughness = roughness * (1 - exposed) + .32 * exposed
        share *= 1 - exposed
        height -= .00044 * exposed
    if index in (0, 1, 3, 8, 13):
        centers = {0: [(.86, .13)], 1: [(.13, .17), (.86, .81)], 3: [(.15, .13)],
                   8: [(.14, .18)], 13: [(.12, .15), (.88, .85)]}[index]
        pit, rim = screws(x, y, centers)
        rgb = paint(rgb, np.array([62, 69, 70]), .82 * pit + .36 * rim)
        height -= .00155 * pit + .0007 * rim
        metallic = metallic * (1 - rim) + .90 * rim
        share *= 1 - np.maximum(pit, rim)
        ao -= .28 * pit + .17 * rim
    if index in (0, 1, 2, 3, 5, 13):
        # Stepped press lines stop inside the panel edge, leaving flat faces between highlights.
        x0 = .16 if index%2 else .73
        direction = 1 if x0 < .5 else -1
        route = [(x0,.17),(x0,.53),(x0+direction*.1,.64),(x0+direction*.1,.78)]
        cut = np.maximum.reduce([segment(x,y,a,b,.006) for a,b in zip(route,route[1:])])
        land = np.maximum.reduce([segment(x,y,(a[0]+.013,a[1]),(b[0]+.013,b[1]),.004) for a,b in zip(route,route[1:])])
        rgb = paint(rgb,np.array([52,63,69]),.69*cut)
        height += .0011*land-.0029*cut
        roughness += .13*cut-.075*land
        ao -= .40*cut
        share *= 1-.60*cut
    if index in (5, 9, 11, 15):
        rgb += (brushed * 7.0)[..., None]
        roughness += brushed * .09
    if index == 4 or rubber:
        if index == 14:
            grid = np.maximum(np.cos(2 * np.pi * (x * 12 + y * 10)), np.cos(2 * np.pi * (x * 12 - y * 10)))
        else:
            grid = np.cos(2 * np.pi * (y * (10 if rubber else 4)))
        ribs = smooth(.35, .86, grid) * smooth(.055, .17, edge)
        height -= .0012 * ribs
        rgb *= (1 - .23 * ribs)[..., None]
        ao -= .20 * ribs
        roughness += .06 * ribs
    if index == 12:
        well = smooth(.06, .11, edge)
        openings = well * smooth(-.25, .66, np.cos(2 * np.pi * (x * 7 - y * 1.7)))
        rgb = paint(rgb, np.array([22, 31, 34]), openings * .92)
        height -= .0022 * openings
        ao -= .56 * openings
        roughness += .14 * openings
    if index == 13:
        # Amber maintenance chevrons are screen-printed under the clear coat.
        band = smooth(.10, .12, y) * (1 - smooth(.24, .26, y)) * smooth(.14, .16, x) * (1 - smooth(.72, .74, x))
        marking = band * smooth(.10, .24, (7.4 * x + 5.8 * y) % 1) * .91
        rgb = paint(rgb, np.array([158, 111, 45]), marking)
        share *= 1 - marking
    if index == 13:
        # A separate strip in the hatch tile carries the non-emissive, backed optical glass.
        port = x>.674
        edge_dark = np.clip((x-.674)*18,0,1)*smooth(.01,.13,y)*smooth(.01,.13,1-y)
        rhs = np.stack([17+5*edge_dark,31+12*edge_dark,39+15*edge_dark],axis=2)
        rgb = np.where(port[...,None],rhs,rgb)
        metallic = np.where(port,.015,metallic)
        roughness = np.where(port,.13+.016*fine,roughness)
        ao = np.where(port,.97,ao)
        height = np.where(port,.015+.00007*broad,height)
        share = np.where(port,0,share)
    masks = np.zeros((*x.shape, 4))
    if dye >= 0:
        masks[:, :, dye] = share
    return byte(rgb), height, byte(np.stack([ao, roughness, metallic], axis=2) * 255), byte(255 * masks)


def injuries():
    side = 128
    y, x = (np.indices((side, side)) + .5) / side
    cell = np.floor(x * 4) + 4 * np.floor(y * 4)
    x, y = (x * 4) % 1, (y * 4) % 1
    cut = np.zeros_like(x)
    for shift, width in [(-.055, .012), (.021, .02), (.074, .013)]:
        cut = np.maximum(cut, segment(x, y, (.16, .46 + shift), (.53, .31 + shift * .7), width))
    cut *= np.isin(cell, [0, 2, 3, 7, 8, 13]) * (.65 + .35 * np.cos(7 * x + 13 * y))
    stain = np.exp(-((x - .735 + .075 * np.sin(5 * y)) / (.03 + .065 * (1 - y))) ** 2 - ((y - .50) / .27) ** 2)
    stain *= np.isin(cell, [0, 1, 3, 4, 5, 6, 8, 12, 15])
    hurt = np.stack([118 - 45 * cut, 114 - 61 * cut, 103 - 63 * cut, 253 * cut], axis=2)
    decay = np.stack([77 - 31 * stain, 67 - 30 * stain, 55 - 24 * stain, 237 * stain], axis=2)
    decay[:, :, 3] = np.where(hurt[:, :, 3] >= .5, 0, decay[:, :, 3])
    Image.fromarray(byte(hurt)).save(HERE / 'shell_hurt.png')
    Image.fromarray(byte(decay)).save(HERE / 'shell_decay.png')


def emit_lens():
    side = 64
    y, x = (np.indices((side, side)) + .5) / side
    edge = np.minimum.reduce([x, 1 - x, y, 1 - y])
    glass = smooth(.091, .15, edge)
    radius = np.hypot((x - .49) * 1.12, y - .47)
    aperture = .36 + .27 * np.exp(-5.5 * radius ** 2) + .20 * np.exp(-((radius - .29) / .022) ** 2)
    ridges = .039 * np.cos(54 * np.pi * y) * smooth(.08, .14, edge)
    light = np.clip(aperture + ridges, 0, 1)
    core = np.exp(-((x - .47) / .135) ** 2 - ((y - .43) / .16) ** 2)
    bright = 96 + 130 * light + 29 * core
    rgb = np.stack([bright - 3, bright, bright + 3], axis=2)
    rgb = paint(rgb, np.array([25, 39, 43]), .94 * (1 - glass))
    weight = glass * (.99 - .11 * core)
    mask = np.zeros((side, side, 3), np.uint8)
    Image.fromarray(mask).save(HERE / 'lens_mask.png')
    mask[:, :, 1] = byte(weight * 255)
    Image.fromarray(mask).save(HERE / 'lens_mask2.png')
    mro = np.stack([.95 - .13 * (1 - glass), .25 - .11 * glass, .035 + .12 * (1 - glass)], axis=2)
    Image.fromarray(byte(rgb)).save(HERE / 'lens_base.png')
    Image.fromarray(byte(mro * 255)).save(HERE / 'lens_mro.png')


def build():
    tiles = [swatch(i) for i in range(16)]

    def atlas(column):
        return np.concatenate([np.concatenate([tile[column] for tile in tiles[i:i + 4]], axis=1) for i in range(0, 16, 4)], axis=0)

    base, height, packed, masks = [atlas(i) for i in range(4)]
    # Central differences match the engine's tangent basis with +Y up the image.
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * CELL
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * CELL
    normal = np.stack([-dx, dy, np.ones_like(dx)], axis=2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    mask2 = np.zeros_like(base)
    mask2[:, :, 0] = masks[:, :, 3]
    for name, data in [('shell_base', base), ('shell_mro', packed), ('shell_normal', byte((normal + 1) * 127.5)),
                       ('shell_height', np.rint((height - height.min()) / np.ptp(height) * 65535).astype(np.uint16)),
                       ('shell_mask', masks[:, :, :3]), ('shell_mask2', mask2)]:
        Image.fromarray(data).save(HERE / f'{name}.png')
    injuries()
    emit_lens()


if __name__ == '__main__':
    build()
