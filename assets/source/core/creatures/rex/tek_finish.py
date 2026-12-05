"""Bake the Rex saddle's rolled plate, black casting and enamel into one trim sheet."""
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent / "tex"
# Each island has an sRGB body colour, a roughness and a metallic value.
FINISHES = [
    ((148, 157, 155), 105, 233), ((86, 100, 105), 129, 218),
    ((174, 108, 39), 153, 13), ((47, 56, 59), 179, 171),
    ((50, 48, 43), 207, 3), ((36, 38, 37), 195, 2),
    ((175, 176, 165), 76, 241), ((46, 50, 49), 146, 193),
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

    sweep = np.sin(2*np.pi*(51*v + .62*field)) * (.42+.58*mill)
    height = .52*mill + .21*cast + .17*sweep - 3.5*recess - 2.2*score
    roughness = rough + 21*field + 15*mill + 8*sweep + 38*recess
    occlusion = 251 - 42*recess
    color += (9*field + 3.8*mill + 2*cast)[..., None]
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
            height += (.55 if i == 1 else 1.05)*cast
    return color, height, occlusion, roughness, metallic


# The four large faces take their own pressings and tool access points.
PANELS = [
    ([ (.22,.47), (.52,.67), (.84,.67), (1.26,.38), (1.65,.23) ],
     [( .34,.52), (1.23,.39)], ( .54,.75), 0),
    ([ (.16,.36), (.41,.19), (1.12,.19), (1.51,.40), (1.72,.37) ],
     [( .30,.45), (1.61,.43)], (1.36,.26), 0),
    ([ (.22,.27), (.54,.41), (.89,.67), (1.36,.68), (1.65,.56) ],
     [( .49,.33), (1.52,.56)], ( .71,.52), 0),
    ([ (.16,.33), (.34,.19), (.93,.19), (1.11,.34), (1.56,.34), (1.77,.46) ],
     [( .27,.32), (1.09,.26)], (1.41,.46), 1),
]


def panel(index, u, v, rng):
    seam, bolts, mark, stock = PANELS[index]
    tone, rough, metallic = FINISHES[stock]
    color = np.broadcast_to(tone, (*u.shape, 3)).astype(float)
    x, y = 2*u, v
    roll = grain(rng, 10, 6, u.shape)
    brush = grain(rng, 6, 190, u.shape)
    tooth = grain(rng, 141, 84, u.shape)
    distance = cutline(x,y,seam)
    channel = np.exp(-(distance/.011)**2)
    lip = np.exp(-((distance-.018)/.009)**2)
    oxide = np.clip(.38+roll*.52+brush*.14,0,1)*np.exp(-(distance/.048)**2)
    height = .84*brush + .36*tooth - 6*channel + 1.9*lip
    color += (11*roll + 3.5*brush + 1.9*tooth)[...,None]
    color = blend(color, (37,45,43), .69*channel+.19*oxide)
    color = blend(color, (183,185,169), .27*lip)
    ao = 251 - 93*channel - 14*oxide
    roughness = rough + 20*roll + 19*brush + 44*oxide - 30*lip
    metalness = metallic - 67*oxide
    for bx, by in bolts:
        radius = np.hypot(x-bx,y-by)
        socket = np.exp(-((radius-.031)/.0065)**2)
        crown = np.clip((.027-radius)/.007,0,1)
        slot = crown*np.exp(-((x-bx+.61*(y-by))/.0048)**2)
        height += 2.7*crown - 5.3*socket - 4.7*slot
        color = blend(color, (46,51,48), .8*socket+.9*slot)
        color = blend(color, (168,155,123), .72*crown*(1-slot))
        roughness += 32*socket - 46*crown*(1-slot)
        ao -= 91*socket + 87*slot
    # A chipped inspection mark crosses only the service cover that carries it.
    mx, my = mark
    bars = np.zeros_like(u)
    for j in range(3):
        px, py = x-mx-j*.041+.30*(y-my), y-my
        bars = np.maximum(bars,np.clip(np.minimum(.011-np.abs(px),.052-np.abs(py))*300,0,1))
    ink = bars*np.clip(.86+roll*.50+tooth*.39,0,1)
    color = blend(color,(180,124,53),ink)
    height += .65*ink
    metalness *= 1-.94*ink
    roughness += 34*ink
    return color, height, ao, roughness, metalness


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
    size = 1024
    base = Image.new("RGB",(size,size))
    packed = Image.new("RGB",(size,size))
    relief = np.zeros((size,size),dtype=np.float32)
    for i in range(len(FINISHES)+len(PANELS)):
        cols, row = (4,1-i//4) if i < 8 else (2,3-(i-8)//2)
        w, h = size//cols, size//4
        x0, y0 = (i % cols) * w, row * h
        yy, xx = np.mgrid[:h, :w]
        u = np.clip(((xx+.5)/w-.055)/.89, 0, 1)
        v = np.clip((1.-(yy+.5)/h-.055)/.89, 0, 1)
        rng = np.random.default_rng(292703+i)
        tone, rough, metallic = FINISHES[min(i,7)]
        color = np.broadcast_to(tone, (h, w, 3)).astype(float)
        if i >= 8:
            color, height, ao, roughness, metallic = panel(i-8,u,v,rng)
        elif i == 7:
            color, height, ao, roughness, metallic = tag(u, v, rng, color, rough, metallic)
        elif i in (4, 5):
            color, height, ao, roughness, metallic = contact(i, u, v, rng, color, rough)
        else:
            color, height, ao, roughness, metallic = metal(i, u, v, rng, color, rough, metallic)
        orm = np.stack(np.broadcast_arrays(ao, roughness, metallic), axis=2)
        # Every border repeats its last paint sample through the UV gutter on the sheet.
        gutter = np.ix_(np.clip(np.arange(h),round(h*.055),h-1-round(h*.055)),
                        np.clip(np.arange(w),round(w*.055),w-1-round(w*.055)))
        for atlas, values in ((base,color),(packed,orm)):
            atlas.paste(Image.fromarray(np.rint(values[gutter]).clip(0,255).astype(np.uint8)),(x0,y0))
        relief[y0:y0+h,x0:x0+w] = height[gutter]
    OUT.mkdir(exist_ok=True)
    base.save(OUT/"tek_base.png",optimize=True)
    packed.resize((512,512),Image.Resampling.BOX).save(OUT/"tek_mro.png",optimize=True)
    relief = np.asarray(Image.fromarray(relief).resize((512,512),Image.Resampling.BOX))
    dx = (np.roll(relief,-1,axis=1)-np.roll(relief,1,axis=1))*.23
    dy = (np.roll(relief,-1,axis=0)-np.roll(relief,1,axis=0))*.23
    normal = np.stack([-dx,dy,np.ones_like(dx)],axis=2)
    normal /= np.linalg.norm(normal,axis=2,keepdims=True)
    Image.fromarray(np.rint((normal+1)*127.5).astype(np.uint8)).save(OUT/"tek_normal.png",optimize=True)
    height = (relief-relief.min())*(65535/np.ptp(relief))
    Image.fromarray(np.rint(height).astype(np.uint16)).save(OUT/"tek_height.png",optimize=True)
    glass()


def glass():
    width = 128
    y, x = np.mgrid[:width,:width]
    x, y = (x+.5)/width*2-1, 1-(y+.5)/width*2
    radius = np.hypot(x,y)
    iris = np.clip(1-radius,0,1)
    leaves = (.5+.5*np.cos(np.arctan2(y,x)*12 + 2.4*radius))**7
    edge = np.exp(-((radius-.87)/.029)**2)
    colour = np.broadcast_to([16,32,36], (*x.shape,3)).astype(float)
    colour = blend(colour, (37,109,109), .66*iris+.20*leaves*iris)
    colour = blend(colour, (66,98,96), edge*.46)
    packed = np.stack([235+16*iris,36+16*iris+13*edge,np.zeros_like(x)],axis=2)
    for role,values in (("base",colour),("mro",packed)):
        image = Image.fromarray(np.rint(values).astype(np.uint8))
        if role == "mro":
            image = image.resize((64,64),Image.Resampling.BOX)
        image.save(OUT/f"tek_glass_{role}.png",optimize=True)


if __name__ == "__main__":
    bake()
