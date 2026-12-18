"""Bake the Argentavis's maps from the placed sculpt onto the game body's atlas.

  .cache/pitbull-bake/bin/python assets/source/core/creatures/argentavis/tex/bake.py

Each texel of the shell, and of one model card of each feather kind and side, casts a ray from just outside its surface
back along its normal to the sculpt, and takes the sculpt's colour, finish and surface direction there. The direction
is written in the body's own tangent frames (var/argentavis/body.npz), as the game will read it. Writes
argentavis_{base,normal,packed,mask,hurt,decay}.png beside this file.
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, PngImagePlugin
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE.parent.parent / 'carbonemys/tex'))
from embreex.mesh_construction import TriangleMesh  # noqa: E402
from embreex.rtcore_scene import EmbreeScene  # noqa: E402
from paint import Source, linear, ramp, srgb  # noqa: E402
from sculpt_transfer import raster, sample  # noqa: E402
from beak import share as beak_share  # noqa: E402
from frame import place, place_normals  # noqa: E402

ROOT = HERE.parents[5]
OUT = ROOT / 'var/argentavis'
RAW = ROOT / 'assets/raw/generated/argentavis.glb'
SIZE = 2048
HALF = SIZE // 2
# The card each feather kind's pictures are cut from: a well-shown feather of the sculpt.
MODELS = ('sec_06_l', 'pri_05_l', 'tail_05')
REACH = .07


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


class Sculpt:
    def __init__(self):
        src = Source(RAW)
        prim = src.doc['meshes'][0]['primitives'][0]
        a = prim['attributes']
        self.tri = src.accessor(prim['indices']).reshape(-1, 3).astype(np.int64)
        self.pos = place(src.accessor(a['POSITION']).astype(np.float64))
        self.normal = unit(place_normals(src.accessor(a['NORMAL']).astype(np.float64)))
        self.uv = src.accessor(a['TEXCOORD_0']).astype(np.float64)
        pbr = src.doc['materials'][prim['material']]['pbrMetallicRoughness']
        self.base = np.asarray(src.image(pbr['baseColorTexture']), np.float32) / 255
        self.mr = np.asarray(src.image(pbr['metallicRoughnessTexture']), np.float32) / 255
        self.scene = EmbreeScene()
        TriangleMesh(self.scene, np.ascontiguousarray(self.pos, 'f4'), np.ascontiguousarray(self.tri, 'i4'))
        self.tree = cKDTree(self.pos[self.tri].mean(1))
        self.misses = 0

    def cast(self, origin, direction):
        hit = self.scene.run(np.ascontiguousarray(origin, 'f4'), np.ascontiguousarray(direction, 'f4'), output=1)
        return hit['primID'], np.stack([1 - hit['u'] - hit['v'], hit['u'], hit['v']], 1), hit['tfar']

    def read(self, p, n):
        """Colour, roughness, metal and surface normal of the sculpt seen from p along -n, nearest surface failing that."""
        face, w, far = self.cast(p + n * REACH, -n)
        ok = (face >= 0) & (far < 2 * REACH)
        back_face, back_w, back_far = self.cast(p - n * REACH, n)
        use_back = ~ok & (back_face >= 0) & (back_far < 2 * REACH)
        face = np.where(ok, face, np.where(use_back, back_face, -1))
        w = np.where(ok[:, None], w, back_w)
        lost = face < 0
        if lost.any():
            self.misses += int(lost.sum())
            _, near = self.tree.query(p[lost])
            face[lost] = near
            w[lost] = 1 / 3
        t = self.tri[face]
        uv = np.einsum('nij,ni->nj', self.uv[t], w)
        normal = unit(np.einsum('nij,ni->nj', self.normal[t], w))
        colour = sample(self.base, uv)
        mr = sample(self.mr, uv)
        return colour, mr[:, 1], mr[:, 2], normal


def load_body():
    d = dict(np.load(OUT / 'body.npz'))
    c = np.load(OUT / 'cards.npz')
    names = list(c['names'])
    keep_card = {names.index(m) + 1 for m in MODELS}
    corner_feather = d['feather'].round().astype(int)
    tri_feather = corner_feather.reshape(-1, 3)[:, 0]
    # The shell's triangles and the model cards' own; the other cards share the model cards' pictures.
    chosen = (tri_feather == 0) | np.isin(tri_feather, list(keep_card))
    return d, tri_feather, chosen


def regions(colour, p, feather, n):
    """Paint the dye regions as ARK's: 0 body, 1 wing tips (the flight and tail feathers), 2 head feathers, 3 crest,
    4 underside, 5 beak and legs, 6 undyed (eyes, mouth, talons)."""
    r, g, b = colour.T
    hi, lo = colour.max(1), colour.min(1)
    sat = (hi - lo) / np.maximum(hi, 1e-6)
    light = colour @ [.3, .59, .11]
    x, y, z = p.T
    out = np.zeros(len(p), np.int8)
    wing = (np.abs(x) > .62) & (z > .85)
    cream = (light > .5) & (sat < .45)
    orange = (sat > .55) & (r > .45) & (g < .7 * r) & (light > .25)
    yellow = (r > .5) & (g > .3) & (b < .35) & (sat > .45)
    # The underside faces down: breast, belly, under the wings and the thighs' backs.
    out[(n[:, 2] < -.3) & (z > .3)] = 4
    out[cream & (y > -1.) & (z < 1.15) & ~wing] = 4
    head = (y < -.95) & (z > 1.02)
    out[head | (cream & (y < -.6) & (z > 1.) & ~wing)] = 2
    # The crest: the orange hackles of the nape and the mantle between the shoulders.
    nape = (y > -1.25) & (y < -.45) & (z > 1.12) & (np.abs(x) < .5) & (n[:, 2] > -.2)
    out[nape & (sat > .45) & (r > .35)] = 3
    beak = (y < -1.32) & (z > .7) & (z < 1.45)
    out[beak & (yellow | orange | (y < -1.43))] = 5
    legs = z < .46
    out[legs & yellow] = 5
    out[legs & ~yellow & (light < .2)] = 6
    # The mouth is what lies between the cutting edges: the part of the jaw's turn it takes is neither all nor none.
    jaw = beak_share(p)
    out[(jaw > .06) & (jaw < .94)] = 6
    eye = (y < -1.2) & (z > 1.25) & (z < 1.45) & (np.abs(x) > .06) & (np.abs(x) < .2) & (sat > .6) & (r > .6)
    out[eye] = 6
    out[feather > 0] = 1
    return out


# How far along each kind of card the sculpt's coverts lie over it, and how far on the bake reads in their place.
COVERED = {'sec': (.37, .4), 'pri': (.6, .38), 'tail': (.33, .4)}


def card_ends(feather):
    names = list(np.load(OUT / 'cards.npz')['names'])
    ends = {f['name']: f for f in json.loads((HERE.parent / 'feathers.json').read_text())}
    for k in np.unique(feather[feather > 0]):
        card = ends[names[k - 1]]
        yield k, card['name'], np.array(card['root']), np.array(card['tip'])


def clear_of_coverts(p, feather):
    """Where each texel reads the sculpt: a card's root lies under the coverts, so it reads further along its feather."""
    seen = p.copy()
    for k, name, root, tip in card_ends(feather):
        at = np.flatnonzero(feather == k)
        along = (p[at] - root) @ (tip - root) / np.dot(tip - root, tip - root)
        cut, step = COVERED[name.split('_')[0]]
        moved = at[along < cut]
        seen[moved] += step * (tip - root)
    return seen


def shaded_roots(colour, p, feather):
    """Darkens each feather's inner third: a folded wing shows its roots below the coverts, a spread one hides them."""
    out = colour.copy()
    for k, _, root, tip in card_ends(feather):
        at = feather == k
        along = (p[at] - root) @ (tip - root) / np.dot(tip - root, tip - root)
        out[at] *= (.4 + .6 * np.clip(along / .35, 0, 1))[:, None]
    return out


def greyed(colour, region):
    """The base under the dye: brightness alone where a region dyes, each region levelled to one grey, so the
    game's dye gives the region's colour and the texture gives only its pattern. Prints each region's colour."""
    lin = np.where(colour <= .04045, colour / 12.92, ((colour + .055) / 1.055) ** 2.4)
    lum = lin @ [.2126, .7152, .0722]
    dyed = region < 6
    level = lum[dyed].mean()
    out = lin.copy()
    for k in range(6):
        at = region == k
        if at.any():
            out[at] = (lum[at] * level / lum[at].mean())[:, None]
            mean = lin[at].mean(0)
            srgb = np.where(mean <= .0031308, mean * 12.92, 1.055 * mean ** (1 / 2.4) - .055)
            print(f'bake: region {k} colour 0x' + ''.join(f'{round(v * 255):02x}' for v in srgb))
    return np.where(out <= .0031308, out * 12.92, 1.055 * np.clip(out, 0, None) ** (1 / 2.4) - .055)


def vote(mask, valid, sigma=2.):
    """Each texel takes the region most of its neighbours have, so a region is a patch and not a speckle."""
    from scipy.ndimage import gaussian_filter
    score = np.stack([gaussian_filter(((mask == k) & valid).astype(np.float32), sigma) for k in range(7)])
    return np.where(valid, score.argmax(0).astype(np.int8), mask)


PALETTE = np.array([(255, 0, 0), (0, 255, 0), (0, 0, 255), (0, 255, 255), (255, 0, 255), (255, 255, 0), (0, 0, 0)], 'u1')


def wounds(p, skin):
    """Torn, bloodied patches that open in the game's three hurt stages: (how much, the stage's 0-255 arrival)."""
    x, y, z = p.T
    stain, arrival = np.zeros(len(p)), np.zeros(len(p))
    for side, at, height, size, stage in ((1, -.35, 1.0, .20, 1), (-1, .05, .85, .24, 2), (1, .35, .95, .18, 3),
                                          (-1, -.75, 1.15, .14, 1), (1, 1.6, 1.15, .30, 2), (-1, 2.2, 1.15, .26, 3)):
        if at > 1:
            d = np.hypot((np.abs(x) - at) / size, (y + .1) / (size * .8))
            near = (np.sign(x) == side) & (z > .9)
        else:
            d = np.hypot((y - at) / size, (z - height) / (size * .7))
            near = np.sign(x) == side
        mark = np.clip(1.4 - d, 0, 1) * (.75 + .25 * np.sin(23 * x + 17 * y + 11 * z)) * near * skin
        arrival = np.maximum(arrival, np.where(mark > .12, (240 - 70 * (stage - 1)) * (.6 + .4 * mark), 0))
        stain = np.maximum(stain, mark)
    return stain, arrival


def padded(image, valid, radius):
    dist, ix = distance_transform_edt(~valid, return_indices=True)
    grow = (dist > 0) & (dist <= radius)
    image[grow] = image[ix[0][grow], ix[1][grow]]


def save(image, name, srgb_tag=False):
    path = HERE / f'argentavis_{name}.png'
    temp = path.with_suffix('.tmp.png')
    info = PngImagePlugin.PngInfo()
    if srgb_tag:
        info.add(b'sRGB', bytes([0]))
    Image.fromarray(image).save(temp, pnginfo=info)
    temp.replace(path)


def main():
    sculpt = Sculpt()
    d, tri_feather, chosen = load_body()
    uv = d['uv'].reshape(-1, 3, 2)
    img_uv = np.stack([uv[..., 0], 1 - uv[..., 1]], -1)
    tris = np.flatnonzero(chosen)
    face, bary = raster(img_uv[tris], SIZE)
    valid = face >= 0
    rows, cols = np.nonzero(valid)
    f = tris[face[valid]]
    w = np.column_stack([1 - bary[valid].sum(1), bary[valid]])
    corner = lambda name: np.einsum('nij,ni->nj', d[name].reshape(-1, 3, d[name].shape[-1])[f], w)
    p = corner('pos')
    n = unit(corner('normal'))
    t = corner('tangent')
    t = unit(t - n * np.sum(t * n, 1, keepdims=True))
    sign = np.sign(np.einsum('ni,ni->n', d['sign'].reshape(-1, 3)[f], w))
    sign[sign == 0] = 1
    bt = np.cross(n, t) * sign[:, None]
    colour, rough, metal, hn = np.zeros((len(p), 3)), np.zeros(len(p)), np.zeros(len(p)), np.zeros((len(p), 3))
    seen = clear_of_coverts(p, tri_feather[f])
    for k in range(0, len(p), 200000):
        s = slice(k, k + 200000)
        colour[s], rough[s], metal[s], hn[s] = sculpt.read(seen[s], n[s])
    print(f'bake: {len(p):,} texels, {sculpt.misses:,} took the nearest surface')
    tangent_n = np.stack([np.sum(hn * t, 1), np.sum(hn * bt, 1), np.sum(hn * n, 1)], 1)
    tangent_n[:, 2] = np.maximum(tangent_n[:, 2], .05)
    tangent_n = unit(tangent_n)

    feather = tri_feather[f]
    colour = shaded_roots(colour, p, feather)

    region = regions(colour, p, feather, n)
    base = np.zeros((SIZE, SIZE, 3), np.float32)
    normal = np.zeros((SIZE, SIZE, 3), np.float32)
    orm = np.zeros((SIZE, SIZE, 3), np.float32)
    mask = np.full((SIZE, SIZE), 6, np.int8)
    base[valid] = colour
    normal[valid] = tangent_n * .5 + .5
    orm[valid] = np.stack([np.ones(len(p)), rough, metal], 1)
    mask[valid] = region
    mask = vote(mask, valid)
    base[valid] = greyed(colour, mask[valid])
    for image in (base, normal, orm):
        padded(image, valid, 8)
    padded(mask, valid, 8)
    to8 = lambda a: np.rint(np.clip(a, 0, 1) * 255).astype('u1')
    save(to8(base), 'base')
    save(to8(normal), 'normal')
    save(np.asarray(Image.fromarray(to8(orm)).resize((HALF, HALF), Image.Resampling.BOX)), 'packed')
    save(PALETTE[mask[::2, ::2]], 'mask')

    # Wounds and decay at half size.
    small = np.zeros((SIZE, SIZE), bool)
    small[valid] = True
    hv = small[::2, ::2]
    pick = valid[::2, ::2]
    index = np.full((SIZE, SIZE), -1)
    index[valid] = np.arange(len(p))
    at = index[::2, ::2][pick]
    hp, hc, hf = p[at], colour[at], feather[at]
    skin = (hf == 0).astype(float)
    stain, arrival = wounds(hp, np.ones(len(hp)))
    blood = hc + (np.array([.38, .05, .06]) - hc) * np.sqrt(stain)[:, None]
    xw, yw, zw = hp.T
    mottle = np.sin(13 * yw + 4 * zw + 1.3 * np.cos(7 * xw)) * np.sin(11 * zw + 3 * np.sin(9 * xw))
    grey = hc @ [.213, .715, .072]
    old = (.3 * hc + .7 * grey[:, None]) * [.85, .88, .78]
    old = old + (np.array([.33, .29, .23]) - old) * (.4 * ramp(.2, .8, mottle))[:, None]
    late = np.clip(120 + 70 * mottle, 40, 220)
    late[arrival > 0] = 0
    info = (hv, pick)
    for kind, col, alpha in (('hurt', blood, arrival), ('decay', old, late)):
        rgba = np.zeros((HALF, HALF, 4), 'u1')
        rgba[pick, :3] = to8(col)
        rgba[pick, 3] = np.rint(alpha).astype('u1')
        rgba[rgba[..., 3] == 0] = 0
        padded(rgba, pick, 4)
        save(rgba, kind, srgb_tag=True)
    print('bake: wrote', ', '.join(f'argentavis_{k}.png' for k in ('base', 'normal', 'packed', 'mask', 'hurt', 'decay')))


main()
