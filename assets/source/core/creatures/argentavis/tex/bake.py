"""Bake the Argentavis's maps from the placed sculpt onto the game body's atlas.

  .cache/pitbull-bake/bin/python assets/source/core/creatures/argentavis/tex/bake.py

Each texel of the shell, and of one model card of each feather kind and side, casts a ray from just outside its surface
back along its normal to the sculpt, and takes the sculpt's colour, finish and surface direction there. The direction
is written in the body's own tangent frames (var/argentavis/body.npz), as the game will read it. Writes
argentavis_{base,normal,packed,mask,hurt,decay}.png beside this file.
"""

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
    """Paint the dye regions: 0 body, 1 wing coverts, 2 flight feathers, 3 head and breast, 4 crest and mantle,
    5 beak and feet, 6 undyed."""
    lin = colour
    r, g, b = lin.T
    hi, lo = lin.max(1), lin.min(1)
    sat = (hi - lo) / np.maximum(hi, 1e-6)
    light = lin @ [.3, .59, .11]
    x, y, z = p.T
    out = np.zeros(len(p), np.int8)
    wing = (np.abs(x) > .62) & (z > .85)
    out[wing] = 1
    cream = (light > .55) & (sat < .4)
    orange = (sat > .55) & (r > .45) & (g < .7 * r) & (light > .25)
    out[(cream) & (y < -.2) & ~wing] = 3
    out[orange & ~wing] = 4
    out[orange & wing & (np.abs(x) < 1.3)] = 4
    beak = (y < -1.32) & (z > .7) & (z < 1.45)
    yellow = (r > .5) & (g > .3) & (b < .35) & (sat > .45)
    out[beak & yellow] = 5
    legs = z < .46
    out[legs & yellow] = 5
    out[legs & ~yellow & (light < .2)] = 6
    mouth = (y < -1.2) & (r > .35) & (g < .55 * r) & (b > .35 * r) & (z > .75) & (z < 1.25)
    out[mouth] = 6
    eye = (y < -1.2) & (z > 1.25) & (z < 1.45) & (np.abs(x) > .06) & (np.abs(x) < .2) & (sat > .6) & (r > .6)
    out[eye] = 6
    out[feather > 0] = 2
    return out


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
    for k in range(0, len(p), 200000):
        s = slice(k, k + 200000)
        colour[s], rough[s], metal[s], hn[s] = sculpt.read(p[s], n[s])
    print(f'bake: {len(p):,} texels, {sculpt.misses:,} took the nearest surface')
    tangent_n = np.stack([np.sum(hn * t, 1), np.sum(hn * bt, 1), np.sum(hn * n, 1)], 1)
    tangent_n[:, 2] = np.maximum(tangent_n[:, 2], .05)
    tangent_n = unit(tangent_n)

    feather = tri_feather[f]
    region = regions(colour, p, feather, n)
    base = np.zeros((SIZE, SIZE, 3), np.float32)
    normal = np.zeros((SIZE, SIZE, 3), np.float32)
    orm = np.zeros((SIZE, SIZE, 3), np.float32)
    mask = np.full((SIZE, SIZE), 6, np.int8)
    base[valid] = colour
    normal[valid] = tangent_n * .5 + .5
    orm[valid] = np.stack([np.ones(len(p)), rough, metal], 1)
    mask[valid] = region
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
