"""Build SNARK's hide material in the original UV atlas after fitting the skin."""
from io import BytesIO
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent


def source_images():
    raw = (HERE.parent / 'source.glb').read_bytes()
    end = 20 + int.from_bytes(raw[12:16], 'little')
    doc = json.loads(raw[20:end])

    def picture(reference):
        texture = doc['textures'][reference['index']]
        image = texture['source']
        view = doc['bufferViews'][doc['images'][image]['bufferView']]
        start = end + 8 + view.get('byteOffset', 0)
        return np.array(Image.open(BytesIO(raw[start:start + view['byteLength']])).convert('RGB'))

    mat = doc['materials'][0]
    pbr = mat['pbrMetallicRoughness']
    pigment = picture(pbr['baseColorTexture'])
    normal = picture(mat['normalTexture']).astype(np.float32) * (2 / 255) - 1
    normal[:, :, :2] *= mat['normalTexture'].get('scale', 1)
    normal /= np.maximum(1e-6, np.linalg.norm(normal, axis=2, keepdims=True))
    packed = picture(pbr['metallicRoughnessTexture'])
    packed[:, :, 0] = 255
    packed[:, :, 2] = np.rint(packed[:, :, 2] * pbr['metallicFactor'])
    return pigment, normal, packed


def smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def anatomy(skin, size, cavity):
    points, triangles = skin['points'], skin['tri']
    faces = points[triangles]
    area = np.cross(faces[:, 1] - faces[:, 0], faces[:, 2] - faces[:, 0])
    normals = np.zeros_like(points)
    for corner in range(3):
        np.add.at(normals, triangles[:, corner], area)
    normals /= np.maximum(1e-8, np.linalg.norm(normals, axis=1, keepdims=True))
    bones = skin['bones'][skin['joints']]
    weights = skin['weights']
    crest = np.sum(weights * np.char.startswith(bones, 'crest'), axis=1)
    limbs = np.sum(weights * (np.char.endswith(bones, '_l') | np.char.endswith(bones, '_r')), axis=1)
    fields = np.column_stack([points, normals, crest, limbs, cavity]).astype(np.float32)
    atlas = np.zeros((size, size, fields.shape[1]), np.float32)
    covered = np.zeros((size, size), bool)
    uvs = skin['uv'].copy()
    uvs[:, :, 1] = 1 - uvs[:, :, 1]
    for tri, uv in zip(triangles, uvs * size):
        x0, y0 = np.maximum(np.floor(uv.min(axis=0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(uv.max(axis=0)).astype(int), size)
        if x0 >= x1 or y0 >= y1:
            continue
        a, b, c = uv
        ab, ac = b - a, c - a
        det = ab[0] * ac[1] - ac[0] * ab[1]
        if abs(det) < 1e-8:
            continue
        y, x = np.ogrid[y0:y1, x0:x1]
        x, y = x + .5 - a[0], y + .5 - a[1]
        w1 = (ac[1] * x - ac[0] * y) / det
        w2 = (ab[0] * y - ab[1] * x) / det
        w0 = 1 - w1 - w2
        on = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
        atlas[y0:y1, x0:x1][on] = np.column_stack([w0[on], w1[on], w2[on]]) @ fields[tri]
        covered[y0:y1, x0:x1] |= on
    # Twelve pixels of padding keep the anatomical masks on their islands through the approach mips.
    for _ in range(12):
        grown = covered.copy()
        for axis, delta in ((0, 1), (0, -1), (1, 1), (1, -1)):
            fill = ~grown & np.roll(covered, delta, axis)
            atlas[fill] = np.roll(atlas, delta, axis)[fill]
            grown |= fill
        covered = grown
    return atlas, covered


def height_from_normals(normal):
    """Find the least-squares height field whose central differences fit the source normals."""
    size = normal.shape[0]
    slope = normal[:, :, :2] / np.maximum(.12, normal[:, :, 2:])
    dx = 1j * np.sin(2 * np.pi * np.fft.rfftfreq(size))[None, :]
    dy = 1j * np.sin(2 * np.pi * np.fft.fftfreq(size))[:, None]
    rhs = dx.conj() * np.fft.rfft2(-slope[:, :, 0]) + dy.conj() * np.fft.rfft2(slope[:, :, 1])
    relief = np.fft.irfft2(rhs / (np.abs(dx) ** 2 + np.abs(dy) ** 2 + .0004), s=(size, size), axes=(0, 1))
    lo, hi = np.percentile(relief, [.03, 99.97])
    return (np.clip((relief - lo) / (hi - lo), 0, 1) * 65535).round().astype(np.uint16)


def regions(atlas, covered, base, packed):
    _, _, _, _, up, _, crest, limbs, _ = np.moveaxis(atlas, 2, 0)
    r, g, b = np.moveaxis(base.astype(np.float32), 2, 0)
    # The source paints the crest and the transverse dorsal bars slate blue.
    blue = smooth(-3, 8, b - r) * smooth(0, 7, g - r)
    back = np.maximum(smooth(.28, .82, up), blue) * (1 - limbs)
    belly = smooth(-.15, -.80, up) * (1 - limbs) * (1 - back)
    sides = 1 - back - belly
    crest = smooth(.06, .72, crest)
    mask = np.stack([back * (1 - crest), sides * (1 - crest), belly * (1 - crest), crest], axis=-1)
    # The eye has a glossy island. The tongue and mouth have pink pigment.
    dry = smooth(24, 110, packed[:, :, 1].astype(np.float32))
    mouth = smooth(6, 21, r - g) * smooth(-3, 9, b - g)
    strength = covered * dry * (1 - mouth) * (.51 + .18 * blue + .12 * crest)
    return np.floor(mask * strength[:, :, None] * 255).astype(np.uint8)


def hide_surface(atlas, covered, base, normal, source):
    _, y, z, _, _, _, crest, _, cavity = np.moveaxis(atlas, 2, 0)
    rough = source[:, :, 1].astype(np.float32) / 255
    dry = smooth(.08, .64, rough)
    bill = smooth(2.59, 2.94, z)
    horn = np.maximum(bill, smooth(.30, .83, crest))
    keratin = np.maximum(horn, smooth(.23, .08, y))
    shade = base.astype(np.float32).mean(axis=2) / 255
    grain = np.clip(np.linalg.norm(normal[:, :, :2], axis=2), 0, .50)
    leather = .82 - .16 * keratin - .11 * shade + .12 * grain
    rough = (1 - dry) * (.13 + .16 * rough) + dry * leather
    occlusion = np.where(covered, 1 - .52 * cavity, 1)
    rough = np.where(covered, rough, .79)
    return np.rint(255 * np.stack([occlusion, rough, np.zeros_like(rough)], axis=2)).astype(np.uint8)


def layers(atlas, covered, base):
    x, y, z, outward, _, _, _, _, _ = np.moveaxis(atlas, 2, 0)
    rake = np.zeros_like(x)
    for forward, height, length, slope in ((.48, 1.65, .43, -.39), (-.82, 1.57, .34, .44)):
        along = (z - forward) / length
        for n in range(3):
            gap = (y - height - n * .053 - slope * (z - forward) - .018 * along ** 2) / .020
            rake = np.maximum(rake, np.exp(-np.minimum(80, gap ** 2 + along ** 4)))
    shade = base.astype(np.float32).mean(axis=2) / 255
    strength = np.clip(rake * smooth(.45, .78, abs(outward)) * covered, 0, 1)
    fresh = np.stack([.38 + .12 * shade, .115 + .08 * shade, .08 + .075 * shade, .88 * strength], axis=2)
    mottle = np.sin(3.8 * z + 4.6 * y + .7 * np.sin(12 * x)) * np.cos(7.6 * x + 5.2 * y)
    rotten = np.stack([.21 + .24 * shade, .24 + .16 * shade, .19 + .10 * shade,
                       (.28 + .17 * mottle + .13 * shade) * covered], axis=2)

    def small(field):
        image = Image.fromarray(np.rint(np.clip(field, 0, 1) * 255).astype(np.uint8))
        return np.array(image.resize((256, 256), Image.Resampling.BOX))

    hurt, decay = small(fresh), small(rotten)
    decay[hurt[:, :, 3] > 0, 3] = 0
    return hurt, decay



def paint_tack():
    """Rebuild the original leather, quilt and brass atlas shared by the saddle levels."""
    size = 512
    v, u = np.mgrid[:size, :size] / size
    part = np.minimum(3, (u * 4).astype(int))
    x, y = u * 210, v * 190
    i, j = np.floor(x), np.floor(y)
    fx, fy = smooth(0, 1, x - i), smooth(0, 1, y - j)

    def noise(a, b):
        return (np.sin(a * 127.1 + b * 311.7 + 3 * 13.19) * 43758.5453) % 1

    grain = ((noise(i, j) * (1 - fx) + noise(i + 1, j) * fx) * (1 - fy)
             + (noise(i, j + 1) * (1 - fx) + noise(i + 1, j + 1) * fx) * fy - .5)
    weave = np.sin(u * 820) * np.sin(v * 779)
    colors = np.array([[107, 87, 63], [140, 93, 57], [89, 61, 43], [154, 133, 87]])[part]
    base = colors * (1 + .14 * grain[..., None] + np.where(part == 0, .10 * weave, 0)[..., None])
    edge = (np.cos(v * 110) > .68) & ((u * 4 % 1) < .21)
    base += (np.array([207, 173, 109]) - base) * (edge * .64)[..., None]
    relief = .45 + .23 * grain + .10 * weave * (part == 0) + .12 * edge
    dy, dx = np.gradient(relief)
    normal = np.stack([-dx * 2.7, dy * 2.7, np.ones_like(dx)], axis=2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    brass = part == 3
    rough = np.where(brass, .39 + .08 * grain, .76 + .09 * grain)
    metal = np.where(brass, .82 + .07 * grain, 0)
    packed = np.stack([.86 + .12 * (.5 + grain), rough, metal], axis=2)
    for role, data in [('base', base), ('normal', (normal * .5 + .5) * 255), ('packed', packed * 255)]:
        Image.fromarray(np.clip(data, 0, 255).astype(np.uint8)).save(HERE / f'parasaur_tack_{role}.png')
    Image.fromarray((np.clip(relief, 0, 1) * 65535).astype(np.uint16)).save(HERE / 'parasaur_tack_height.png')


def build():
    base, normal, packed = source_images()
    skin = np.load(HERE.parent / 'skin.npz')
    with tempfile.TemporaryDirectory() as work:
        target = Path(work) / 'cavity.npy'
        subprocess.run(['blender', '-b', '-t', '1', '--factory-startup', '--python-exit-code', '1',
                        '-P', str(HERE / 'cavity.py'), '--', str(target)], check=True)
        atlas, covered = anatomy(skin, base.shape[0], np.load(target))
    masks = regions(atlas, covered, base, packed)
    hurt, decay = layers(atlas, covered, base)
    fourth = np.zeros_like(base)
    fourth[:, :, 0] = masks[:, :, 3]
    for role, data in [('base', base), ('normal', np.rint((normal + 1) * 127.5).astype(np.uint8)),
                       ('packed', hide_surface(atlas, covered, base, normal, packed)), ('height', height_from_normals(normal)),
                       ('mask', masks[:, :, :3]), ('mask2', fourth), ('hurt', hurt), ('decay', decay)]:
        Image.fromarray(data).save(HERE / f'parasaur_hide_{role}.png')
    for i, name in enumerate(('back', 'sides', 'belly', 'crest')):
        w = masks[:, :, i].astype(np.float32)
        if w.sum() == 0:
            raise ValueError(f'The {name} has no dye coverage')
        mean = (base * w[:, :, None]).sum(axis=(0, 1)) / w.sum()
        print(f'{name}: coverage {w.mean() / 255:.2%}, mean paint {mean.round().astype(int).tolist()}')


if __name__ == '__main__':
    build()
    paint_tack()
