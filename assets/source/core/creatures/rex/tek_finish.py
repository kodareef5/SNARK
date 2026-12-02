"""Bake the Rex saddle's rolled plate, black casting and enamel into one trim sheet."""
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent / "tex"
# Each island has an sRGB body colour, a roughness and a metallic value.
FINISHES = [
    ((123, 132, 136), 128, 226), ((68, 77, 82), 144, 201),
    ((157, 103, 50), 147, 26), ((42, 47, 48), 166, 176),
    ((50, 48, 43), 207, 3), ((36, 38, 37), 195, 2),
    ((176, 181, 177), 93, 239), ((46, 50, 49), 146, 193),
]


def blend(color, target, factor):
    return color + (np.asarray(target) - color) * factor[..., None]


def cutline(x, y, points):
    distance = np.full_like(x, np.inf, dtype=float)
    for (u, v), (s, t) in zip(points, points[1:]):
        dx, dy = s-u, t-v
        along = np.clip(((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy), 0, 1)
        distance = np.minimum(distance, np.hypot(x-u-along*dx, y-v-along*dy))
    return distance


def grain(rng, w, h, shape):
    tile = Image.fromarray(rng.integers(0, 256, size=(h, w), dtype=np.uint8))
    return np.asarray(tile.resize(shape[::-1], Image.Resampling.BICUBIC), dtype=float)/127.5-1.


def metal(i, u, v, rng, color, rough, metallic):
    field = grain(rng, 6, 8, u.shape)
    mill = grain(rng, 4, 112, u.shape)
    cast = grain(rng, 62, 97, u.shape)
    edge = np.minimum.reduce([u, 1-u, 2*v, 2-2*v])
    exposure = np.clip(.7 + 1.1*field + .55*mill, 0, 1)
    wear = exposure*np.exp(-(edge/.038)**2)
    score = np.zeros_like(u)
    for _ in range(13):
        x, y, length, slope = rng.uniform((0, 0, .035, -.55), (1, 2, .17, .55))
        distance = cutline(u, 2*v, [(x, y), (x + slope*length, y + length)])
        score = np.maximum(score, rng.uniform(.2, .72)*np.exp(-(distance/.006)**2))

    # Two pressings have different stepped seams; the structural edge and casting stay uninterrupted.
    grooves = {
        0: [(.12, .29), (.12, .77), (.24, .89), (.24, 1.31)],
        1: [(.68, .26), (.80, .38), (.80, .74)],
    }
    recess = np.zeros_like(u)
    if i in grooves:
        recess = .9*np.exp(-(cutline(u, 2*v, grooves[i])/.013)**2)

    height = .19*mill + .15*cast - 2.4*recess - 1.4*score
    roughness = rough + 7*field + 6*mill + 32*recess
    occlusion = 251 - 42*recess
    color += (4*field + 1.8*mill + 1.1*cast)[..., None]
    color = blend(color, (40, 47, 46), .64*recess)
    if i == 2:
        # Chips expose conductive steel through the dielectric warning paint.
        chipped = np.clip(1.25*wear + .72*score - .14, 0, 1)
        oxide = np.clip(.67*wear + .58*field - .26, 0, .6)
        color = blend(color, (79, 57, 42), oxide)
        color = blend(color, (148, 150, 141), chipped)
        roughness += 27*oxide - 47*chipped
        metallic = metallic + (220-metallic)*chipped
        height -= 1.5*chipped
    else:
        breakage = np.clip(.77*wear + .62*score, 0, .76)
        color = blend(color, (183, 184, 172), breakage*(.44 if i == 6 else .74))
        roughness -= breakage*41
        metallic = metallic + (242-metallic)*breakage
        if i in (1, 3):
            patina = np.clip(.52*field - .18, 0, .31)
            color = blend(color, (75, 56, 42), patina)
            roughness += 41*patina
            metallic -= 42*patina
            height += .30*cast
    return color, height, occlusion, roughness, metallic


def contact(i, u, v, rng, color, rough):
    leather = grain(rng, 38, 72, u.shape)
    if i == 4:
        running = np.cos(2*np.pi*(u*10 + v*3))
        cross = np.cos(2*np.pi*(u*8 - v*26))
        contact = np.clip(.5 + running*cross, 0., 1.)
        color += (3*leather + 3*contact)[..., None]
    else:
        left = np.abs((7*u + 14*v) % 1 - .5)
        right = np.abs((7*u - 14*v) % 1 - .5)
        contact = np.clip(5*np.minimum(left, right), 0., 1.)
        color += (2*leather + 8*contact - 5)[..., None]
    return color, 1.1*contact + .29*leather, 243+9*contact, rough - 17*contact, FINISHES[i][2]


def tag(u, v, rng, color, rough, metallic):
    # The long edge reads along V. The glyphs use original cut-stencil paths in plate coordinates.
    x, y = 108*v, 42*u
    paths = [
        [(17,31), (17,11), (26,11), (30,15), (30,17)],
        [(30,20), (27,23), (17,23)], [(23,23), (30,31)],
        [(36,11), (50,31)], [(49,11), (45,17)], [(41,23), (35,31)],
        [(54,21), (61,21)],
        [(69,16), (69,14), (72,11), (79,11), (82,14), (82,26)],
        [(82,29), (80,31), (72,31), (69,28), (69,19)],
        [(88,16), (88,14), (91,11), (98,11), (101,14), (101,18), (88,29), (88,31), (101,31)],
    ]
    stencil = np.zeros_like(x)
    for path in paths:
        for (a, b), (c, d) in zip(path, path[1:]):
            dx, dy = c-a, d-b
            length = np.hypot(dx, dy)
            along = ((x-a)*dx + (y-b)*dy)/length
            across = np.abs((x-a)*dy - (y-b)*dx)/length
            wall = np.minimum.reduce([along+.87, length-along+.87, 1.72-across])
            stencil = np.maximum(stencil, np.clip(.5+wall/.55, 0., 1.))
    key = np.clip(np.minimum.reduce([x-6, 10-x, y-11, 31-y])/.4, 0., 1.)
    nick = np.clip((np.abs(y - (15+.8*(x-6)))-1.05)/.48, 0., 1.)
    key *= nick
    mill = grain(rng, 4, 73, u.shape)
    stock = grain(rng, 12, 14, u.shape)
    color += (2.2*mill + 3.5*stock)[..., None]
    paint = np.clip(stencil*(.95 + .04*stock + .025*mill), 0, 1)
    color = blend(color, (203, 202, 181), paint)
    color = blend(color, (169, 117, 56), key*.94)
    ink = np.maximum(paint, key)
    height = .2*mill + .12*stock - .7*stencil
    return color, height, 250 - 6*stencil, rough + 5*mill + 24*ink, metallic*(1.-.90*ink)


def bake():
    size, h, w = 512, 256, 128
    yy, xx = np.mgrid[:h, :w]
    u = np.clip(((xx+.5)/w-.055)/.89, 0, 1)
    v = np.clip((1.-(yy+.5)/h-.055)/.89, 0, 1)
    sheets = [Image.new("RGB", (n, n)) for n in (size, size//2, size//2)]
    # Padding repeats the nearest authored texel on every map, including the tangent normal.
    padded_x = np.clip(np.arange(w), round(w*.055), w-1-round(w*.055))
    padded_y = np.clip(np.arange(h), round(h*.055), h-1-round(h*.055))
    for i, (tone, rough, metallic) in enumerate(FINISHES):
        rng = np.random.default_rng(292703+i)
        color = np.broadcast_to(tone, (h, w, 3)).astype(float)
        if i == 7:
            color, height, ao, roughness, metallic = tag(u, v, rng, color, rough, metallic)
        elif i in (4, 5):
            color, height, ao, roughness, metallic = contact(i, u, v, rng, color, rough)
        else:
            color, height, ao, roughness, metallic = metal(i, u, v, rng, color, rough, metallic)
        orm = np.stack(np.broadcast_arrays(ao, roughness, metallic), axis=2)
        dy, dx = np.gradient(height)
        normal = np.stack([-.47*dx, .47*dy, np.ones_like(u)], axis=2)
        normal /= np.linalg.norm(normal, axis=2, keepdims=True)
        for atlas, values in zip(sheets, (color, 127.5*(normal+1), orm)):
            tile = values[np.ix_(padded_y, padded_x)]
            image = Image.fromarray(np.rint(tile).clip(0,255).astype(np.uint8))
            cell = (atlas.width//4, atlas.height//2)
            if image.size != cell:
                image = image.resize(cell, Image.Resampling.LANCZOS)
            atlas.paste(image, ((i%4)*cell[0], (1-i//4)*cell[1]))
    OUT.mkdir(exist_ok=True)
    for image, role in zip(sheets, ("base", "normal", "mro")):
        image.save(OUT / ("tek_"+role+".png"), optimize=True)


if __name__ == "__main__":
    bake()
