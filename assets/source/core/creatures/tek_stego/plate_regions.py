"""Label the original scan faces before moving, mirroring or splitting them."""

from io import BytesIO

import numpy as np
from PIL import Image, ImageDraw


METAL, CRYSTAL, GLOW, BODY = 0, 3, 4, 255

# These outlines follow the ten glass insets in an orthographic view along raw Z.
PANE_OUTLINES = (
    ((288, 707), (350, 707), (366, 733), (358, 747), (296, 754)),
    ((408, 652), (454, 651), (507, 685), (513, 697), (435, 710)),
    ((530, 530), (595, 530), (665, 552), (654, 587), (673, 637),
     (639, 667), (574, 647)),
    ((632, 401), (719, 402), (802, 441), (799, 480), (820, 549),
     (776, 586), (688, 556)),
    ((805, 225), (927, 246), (950, 291), (1053, 345), (1046, 366),
     (1027, 404), (1046, 457), (975, 491), (867, 429)),
    ((1107, 2), (1150, 2), (1261, 73), (1275, 153), (1384, 239),
     (1374, 265), (1343, 305), (1345, 384), (1264, 408), (1120, 285)),
    ((1523, 245), (1662, 84), (1698, 88), (1732, 162), (1720, 192),
     (1752, 307), (1687, 340), (1653, 405), (1525, 385)),
    ((1776, 500), (1812, 408), (1937, 325), (1957, 329), (1961, 468),
     (1901, 488), (1860, 529), (1822, 502)),
    ((1918, 619), (1940, 559), (2036, 500), (2057, 504), (2044, 596),
     (2000, 612), (1973, 635)),
    ((2026, 686), (2037, 658), (2080, 633), (2097, 636), (2092, 689),
     (2061, 702), (2040, 701)),
)


# The narrow channels run through separate rails beside the glass.
CIRCUITS = (
    ((659, 579), (682, 590), (712, 616), (729, 636)),
    ((799, 467), (829, 488), (852, 520), (887, 551)),
    ((1045, 356), (1070, 377), (1102, 432), (1123, 464)),
    ((1376, 251), (1404, 289), (1413, 342), (1431, 408)),
    ((1285, 442), (1349, 433)),
    ((1748, 349), (1735, 390), (1713, 448), (1701, 497)),
    ((1930, 502), (1911, 530), (1873, 582)),
    ((2021, 612), (2009, 636), (1982, 667)),
)


def plate_regions(scan, plate_ids):
    """Return one region per source triangle, with 255 for the unclassified body."""
    labels = np.full(len(scan['tri']), BODY, 'u1')
    selected = np.flatnonzero(np.asarray(plate_ids) >= 0)
    if not selected.size:
        return labels
    with Image.open(BytesIO(scan['images']['base'])) as albedo:
        tex = np.asarray(albedo.convert('RGB'))
    stencil = Image.new('L', (2190, 828))
    draw = ImageDraw.Draw(stencil)
    for path in CIRCUITS:
        draw.line(path, width=24, fill=2)
    for outline in PANE_OUTLINES:
        draw.polygon(outline, fill=1)
    traced = np.asarray(stencil)
    barycentric = np.array([
        [1/3, 1/3, 1/3], [.7, .15, .15], [.15, .7, .15], [.15, .15, .7],
        [.45, .45, .10], [.45, .10, .45], [.10, .45, .45],
    ], 'f4')

    for start in range(0, len(selected), 16384):
        at = selected[start:start + 16384]
        faces = scan['tri'][at]
        xy = barycentric @ scan['points'][faces, :2]
        # The traced view spans raw X/Y with 2262 pixels per scan unit.
        col = np.rint((xy[..., 0] + .725) * 2262 - 370).astype('i4')
        row = np.rint((.555 - xy[..., 1]) * 2262 - 8).astype('i4')
        marks = traced[row.clip(0, traced.shape[0] - 1), col.clip(0, traced.shape[1] - 1)]
        uv = barycentric @ scan['uv'][faces]
        x, y = np.floor(uv * tex.shape[1::-1]).astype('i4').transpose(2, 0, 1)
        r, g, b = tex[y % tex.shape[0], x % tex.shape[1]].astype('f4').transpose(2, 0, 1)
        teal = np.minimum(g, b)
        chroma = teal - r
        saturation = .44 - .24 * np.clip((teal - 76) / 62, 0, 1)
        glass = (marks == 1) & (chroma > 8) & (chroma > saturation * teal)
        line = (marks == 2) & (chroma > 35) & (chroma > .48 * teal) & (teal > 55)
        votes = np.stack([np.sum(~(glass | line), axis=1), glass.sum(1), line.sum(1)], axis=1)
        labels[at] = np.asarray([METAL, CRYSTAL, GLOW], 'u1')[votes.argmax(1)]
    return labels
