"""The flight feather cards: thin lens-shaped plates laid on the sculpt's own flight feathers, one bone each.

Each card is built in the spread pose. Its shaft follows the middle of the sculpt's wing sheet, its tip is where the
sculpt's feather ends, and it banks a few degrees so neighbours overlap like shingles. Every card of a kind (secondary,
primary, tail) maps its top and its underside to the same two feather pictures in the atlas (atlas.py), cut from one
well-shown feather of the sculpt.
"""

import numpy as np

from anatomy import CARD_BANK, CARD_THICKNESS, PRIMARY_PIVOT, feather_plan, tail_plan
from atlas import FEATHER_RECTS, MARGIN
from silhouette import CELL, X0, Y0

# Along the shaft: stations and the half-width there, as a share of the card's width. The last station is the tip.
STATIONS = np.array([0, .14, .34, .55, .74, .87, .95, 1.])
PROFILE = {
    'sec': np.array([.30, .42, .48, .5, .5, .47, .36, 0]),
    'pri': np.array([.30, .45, .5, .47, .40, .32, .22, 0]),
    'tail': np.array([.30, .42, .48, .5, .5, .48, .38, 0]),
}
LONGEST = {'sec': .95, 'pri': 1.45, 'tail': .85}


def kind_of(name):
    return name.split('_')[0]


class Surface:
    """The sculpt's top and bottom heights on the silhouette grid (silhouette.py)."""

    def __init__(self, top, bot):
        self.top, self.bot = top, bot
        self.mask = ~np.isnan(top)

    def cell(self, x, y):
        i = np.clip(((np.asarray(y) - Y0) / CELL).astype(int), 0, self.top.shape[0] - 1)
        j = np.clip(((np.asarray(x) - X0) / CELL).astype(int), 0, self.top.shape[1] - 1)
        return i, j

    def covered(self, x, y):
        return self.mask[self.cell(x, y)]

    def middle(self, x, y):
        i, j = self.cell(x, y)
        return (self.top[i, j] + self.bot[i, j]) / 2

    def length(self, root, d, longest, gaps=4):
        """Metres from the root to where the sculpt's feather ends along d, over gaps of up to `gaps` cm."""
        steps = np.arange(0, longest, .01)
        pts = np.asarray(root)[None] + steps[:, None] * np.asarray(d)[None]
        cover = self.covered(pts[:, 0], pts[:, 1])
        last, gap = 0., 0
        for s, c in zip(steps, cover):
            if c:
                last, gap = s, 0
            else:
                gap += 1
                if gap > gaps and last > .2:
                    break
        return last


def card(surface, name, root, d, width, flip=False):
    """One card's corners: positions, triangles, UVs and which side each triangle is (0 top, 1 underside)."""
    kind = kind_of(name)
    d = np.asarray(d, float) / np.linalg.norm(d)
    if kind == 'pri':
        # A primary's tip is where its finger ends, seen from the wrist where the fingers were found.
        reach = surface.length(PRIMARY_PIVOT, d, 1.8, gaps=14)
        tip = np.asarray(PRIMARY_PIVOT) + reach * d
        d = tip - np.asarray(root)
        length = max(np.linalg.norm(d), .45)
        d = d / length
    else:
        length = surface.length(root, d, LONGEST[kind])
    lateral = np.array([-d[1], d[0]])
    # Raise the edge toward the wing's tip and leading edge; on the tail, the edge toward the middle.
    raise_side = -1. if kind != 'tail' else (1. if lateral[0] * -np.sign(d[0] or 1) > 0 else -1.)
    if kind == 'tail' and abs(d[0]) < 1e-6:
        raise_side = 0.
    bank = np.sin(np.radians(CARD_BANK)) * raise_side
    half = PROFILE[kind] * width
    shaft = np.asarray(root)[None] + (STATIONS * length)[:, None] * d[None]
    zs = surface.middle(shaft[:, 0], shaft[:, 1])
    # Where the sculpt has a gap on the shaft line, hold the last height met.
    for k in range(len(zs)):
        if np.isnan(zs[k]):
            zs[k] = zs[k - 1] if k else np.nanmean(zs)
    thick = np.interp(STATIONS, [0, .7, 1], [CARD_THICKNESS[1], CARD_THICKNESS[1] * .8, CARD_THICKNESS[0]])
    pos, uv_top, uv_bot = [], [], []
    for s, (sx, sy), z, h, t in zip(STATIONS, shaft, zs, half, thick):
        for a in (-1., 0., 1.):
            x, y = np.array([sx, sy]) + a * h * lateral
            lift = a * h * bank
            pos.append([x, y, z + lift + (t if a == 0 else 0)])
            uv_top.append((s, a))
        for a in (-1., 0., 1.):
            x, y = np.array([sx, sy]) + a * h * lateral
            lift = a * h * bank
            pos.append([x, y, z + lift - (t if a == 0 else 0)])
            uv_bot.append((s, a))
    # Six corners a station: top edge, top shaft, top edge, bottom edge, bottom shaft, bottom edge.
    tri, side = [], []
    n = len(STATIONS)
    for k in range(n - 1):
        a0, a1 = 6 * k, 6 * (k + 1)
        for off, which in ((0, 0), (3, 1)):
            p = [a0 + off, a0 + off + 1, a0 + off + 2]
            q = [a1 + off, a1 + off + 1, a1 + off + 2]
            quads = [(p[0], p[1], q[1], q[0]), (p[1], p[2], q[2], q[1])]
            for a, b, c, e in quads:
                if which == 0:
                    tri += [(a, c, b), (a, e, c)]
                else:
                    tri += [(a, b, c), (a, c, e)]
                side += [which, which]
    pos = np.array(pos)
    tri = np.array(tri)
    side = np.array(side)
    # The tip station's three corners on each face meet at the shaft: drop the triangles that collapse.
    area = np.linalg.norm(np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]]), axis=1)
    keep = area > 1e-10
    tri, side = tri[keep], side[keep]
    # Close the root between the raised shaft above and the lowered one below, facing back along the shaft.
    back = pos[1] - pos[7]
    caps = []
    for cap in ((0, 1, 4), (1, 2, 4)):
        a, b, c = pos[list(cap)]
        caps.append(cap if np.cross(b - a, c - a) @ back > 0 else cap[::-1])
    tri = np.concatenate([tri, caps])
    side = np.concatenate([side, [0, 0]])
    params = np.array([(uv_top if i % 6 < 3 else uv_bot)[i // 6 * 3 + i % 3] for i in range(len(pos))])
    if flip:
        pos[:, 0] *= -1
        tri = tri[:, ::-1]
    return dict(pos=pos, tri=tri, side=side, param=params, kind=kind, length=length)


def feather_uv(kind, side, param):
    """Atlas coordinates of shaft parameters: along the feather 0 to 1, across -1 to 1."""
    u0, v0, u1, v1, upright = FEATHER_RECTS[(kind, 'top' if side == 0 else 'under')]
    s, a = param[:, 0], param[:, 1]
    if upright:
        return np.stack([(u0 + u1) / 2 + a * ((u1 - u0) / 2 - MARGIN), v0 + MARGIN + s * (v1 - v0 - 2 * MARGIN)], 1)
    return np.stack([u0 + MARGIN + s * (u1 - u0 - 2 * MARGIN), (v0 + v1) / 2 + a * ((v1 - v0) / 2 - MARGIN)], 1)


def build(surface):
    """Every card, the left wing's then the right's, then the tail. Returns the joined mesh and the bone list."""
    cards, names, parents, roots = [], [], [], []
    plan = feather_plan()
    for side_name, flip in (('l', False), ('r', True)):
        for name, parent, root, d, width in plan:
            c = card(surface, name, root, d, width, flip=flip)
            cards.append(c)
            names.append(f'{name}_{side_name}')
            parents.append(f'{parent}_{side_name}')
            r = np.array([root[0], root[1], surface.middle(root[0], root[1])])
            roots.append(r * [-1, 1, 1] if flip else r)
    for name, root, d, width in tail_plan():
        cards.append(card(surface, name, root, d, width))
        names.append(name)
        parents.append('tail')
        roots.append(np.array([root[0], root[1], surface.middle(root[0], root[1])]))
    pos, tri, uv, feather, lengths = [], [], [], [], []
    base = 0
    for k, c in enumerate(cards):
        # Split corners by face side so each side keeps its own picture.
        for which in (0, 1):
            faces = c['tri'][c['side'] == which]
            used = np.unique(faces)
            remap = np.full(len(c['pos']), -1)
            remap[used] = np.arange(len(used)) + base
            pos.append(c['pos'][used])
            uv.append(feather_uv(c['kind'], which, c['param'][used]))
            tri.append(remap[faces])
            feather.append(np.full(len(used), k + 1))
            base += len(used)
        lengths.append(c['length'])
    return dict(pos=np.concatenate(pos), tri=np.concatenate(tri), uv=np.concatenate(uv),
                feather=np.concatenate(feather), names=names, parents=parents,
                roots=np.array(roots), lengths=np.array(lengths))


if __name__ == '__main__':
    # Writes var/argentavis/cards.npz from the silhouette (silhouette.py) for unwrap.py.
    from studio import OUT
    heights = np.load(OUT / 'silhouette.npz')
    cards = build(Surface(heights['top'], heights['bot']))
    np.savez(OUT / 'cards.npz', **{k: v for k, v in cards.items() if k not in ('names', 'parents')},
             names=np.array(cards['names']), parents=np.array(cards['parents']))
    print(f"feathers: {len(cards['names'])} cards, {len(cards['tri'])} triangles")
