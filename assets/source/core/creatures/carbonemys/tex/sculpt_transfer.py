"""Transfer the sculpt's materials and perturbed surface normals to the animated game mesh."""

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree
from PIL import Image

from atlas_layout import SIZE, MOUTH_HEIGHT
from normal_blocks import soften
from paint import anatomy, layers, linear, reference_base, reference_colours, srgb, BOX


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def dot(a, b):
    return np.einsum('...i,...i->...', a, b)


def sample(image, uv):
    h, w = image.shape[:2]
    p = uv * np.array([w, h], dtype='f4') - 0.5
    at = np.floor(p).astype('i4')
    u, v = (p - at).T.astype('f4')
    x, y = at.T
    return (image[y % h, x % w] * (1 - u[:, None]) + image[y % h, (x + 1) % w] * u[:, None]) * (
        1 - v[:, None]
    ) + (image[(y + 1) % h, x % w] * (1 - u[:, None]) + image[(y + 1) % h, (x + 1) % w] * u[:, None]) * v[
        :, None
    ]


def raster(uv, size):
    # One triangle and barycentric coordinates at each sample of the non-overlapping atlas.
    face = np.full((size, size), -1, 'i4')
    bary = np.zeros((size, size, 2), 'f4')
    for i, t in enumerate(uv * size):
        a, b, c = t
        lo = np.maximum(0, np.floor(t.min(0)).astype(int))
        hi = np.minimum(size, np.ceil(t.max(0)).astype(int))
        ab, ac = b - a, c - a
        det = ab[0] * ac[1] - ab[1] * ac[0]
        if abs(det) < 1e-12:
            continue
        x0, y0 = lo
        x1, y1 = hi
        y, x = np.ogrid[y0:y1, x0:x1]
        x, y = x + 0.5 - a[0], y + 0.5 - a[1]
        u = (x * ac[1] - y * ac[0]) / det
        v = (ab[0] * y - ab[1] * x) / det
        good = (u >= 0) & (v >= 0) & (u + v <= 1)
        patch = bary[y0:y1, x0:x1]
        face[y0:y1, x0:x1][good] = i
        patch[..., 0][good] = u[good]
        patch[..., 1][good] = v[good]
    return face, bary


def interp(a, t, w):
    return np.einsum('ijk,ij->ik', a[t], w)


class Sculpt:
    def __init__(self, src):
        p = src.doc['meshes'][0]['primitives'][0]
        self.attr = {
            k: src.accessor(v) for k, v in p['attributes'].items() if k not in ('JOINTS_0', 'WEIGHTS_0')
        }
        self.tri = src.accessor(p['indices']).reshape(-1, 3).astype('i4')
        pos = self.attr['POSITION']
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, pos, self.tri)
        self.tree = cKDTree(pos[self.tri].mean(axis=1))
        self.images = [np.asarray(src.image({'index': i})) for i in range(3)]
        self.fallback = 0
        self.samples = 0
        self.back = 0
        self.distance = 0

    def nearest(self, points, n):
        # Search both ways along the cage normal. Adjacent shell and neck skins must face the cage.
        n = np.ascontiguousarray(n, dtype='f4')
        points = np.ascontiguousarray(points, dtype='f4')
        best = np.full(len(n), np.inf, 'f4')
        face = np.zeros(len(n), 'i4')
        uv = np.zeros((len(n), 2), 'f4')
        for sign in (1, -1):
            direction = n * sign
            hit = self.scene.run(points - direction * 1e-6, direction, output=1)
            far = hit['tfar']
            ok = (hit['primID'] >= 0) & (far < 0.024) & (dot(unit(hit['Ng']), n) > 0.12) & (far < best)
            best[ok] = far[ok]
            face[ok] = hit['primID'][ok]
            uv[ok] = np.column_stack([hit['u'][ok], hit['v'][ok]])
        missing = ~np.isfinite(best)
        self.fallback += np.count_nonzero(missing)
        self.samples += len(n)
        if missing.any():
            # Project grazing silhouettes to the nearest compatible high-detail triangle.
            target = points[missing]
            _, candidates = self.tree.query(target, k=12)
            v = self.attr['POSITION'][self.tri[candidates]]
            a, b, c = v[:, :, 0], v[:, :, 1], v[:, :, 2]
            ab, ac = b - a, c - a
            aq = target[:, None, :] - a
            e, f, g = dot(ab, ab), dot(ab, ac), dot(ac, ac)
            h, i = dot(aq, ab), dot(aq, ac)
            det = np.maximum(e * g - f * f, 1e-20)
            u = np.maximum(0, (g * h - f * i) / det)
            vv = np.maximum(0, (e * i - f * h) / det)
            den = np.maximum(1, u + vv)
            u, vv = u / den, vv / den
            gap = np.linalg.norm(a + u[:, :, None] * ab + vv[:, :, None] * ac - target[:, None, :], axis=-1)
            fit = gap + 0.008 * np.maximum(0, 0.3 - dot(unit(np.cross(ab, ac)), n[missing, None, :]))
            which = np.argmin(fit, axis=1)
            r = np.arange(len(which))
            face[missing] = candidates[r, which]
            uv[missing] = np.column_stack([u[r, which], vv[r, which]])
            best[missing] = gap[r, which]
        self.distance = max(self.distance, np.max(best))
        return self.tri[face], np.column_stack([1 - uv.sum(axis=1), uv]).astype('f4')

    def read(self, points, n):
        t, w = self.nearest(points, n)
        uv = interp(self.attr['TEXCOORD_0'], t, w)
        norm = unit(interp(self.attr['NORMAL'], t, w))
        tangent = interp(self.attr['TANGENT'], t, w)
        tan = unit(tangent[:, :3] - norm * dot(tangent[:, :3], norm)[:, None])
        bitan = np.cross(norm, tan) * np.sign(tangent[:, 3, None])
        colour = sample(self.images[0], uv) / 255
        orm = sample(self.images[1], uv) / 255
        # The sculpt binds a metallic/roughness map but no occlusion texture.
        orm[:, 0] = 1
        bump = unit(sample(self.images[2], uv) / 127.5 - 1)
        lifted = unit(tan * bump[:, 0, None] + bitan * bump[:, 1, None] + norm * bump[:, 2, None])
        return colour, orm, lifted


def padded(image, valid, radius):
    dist, ix = distance_transform_edt(~valid, return_indices=True)
    extend = (dist > 0) & (dist <= radius)
    image[extend] = image[ix[0][extend], ix[1][extend]]


def picture(x):
    return Image.fromarray(np.clip(np.rint(x * 255), 0, 255).astype('u1'))


def bake(low, sculpt, uvs, frames, folder, size=SIZE, supersample=2):
    high = Sculpt(sculpt)
    zoom = size * supersample
    # Keep MSAA accumulators at the final image resolution, weighting only covered samples.
    acc = np.zeros((size * size, 9), 'f4')
    count = np.zeros(size * size, 'i4')
    frame_tree = cKDTree(np.column_stack([frames['pos'], frames['uv']]))
    prims = low.doc['meshes'][0]['primitives']
    mat = low.doc['materials']
    mask_size = size // 2
    fields = np.zeros((mask_size, mask_size, 5), 'f4')
    roles = np.full((mask_size, mask_size), -1, 'i1')
    closure = np.asarray(sculpt.image({'index': 3}))
    names = np.array([low.doc['nodes'][j]['name'] for j in low.doc['skins'][0]['joints']])
    for k in (0, 4):
        role = prims[k]['material']
        tri = low.accessor(prims[k]['indices']).reshape(-1, 3)
        attr = {j: low.accessor(v) for j, v in prims[k]['attributes'].items()}
        pos = attr['POSITION']
        shaped = names[attr['JOINTS_0']]
        weight = attr['WEIGHTS_0'].astype('f4')
        weight /= weight.sum(axis=1, keepdims=True)
        field = np.column_stack(
            [pos, (weight * (shaped == 'Shell')).sum(1), (weight * np.char.endswith(shaped, '.Toes')).sum(1)]
        )
        f, b = raster(uvs[k], mask_size)
        uses = np.nonzero(f >= 0)
        w = b[uses]
        fields[uses] = interp(field, tri[f[uses]], np.column_stack([1 - w.sum(axis=1), w]))
        roles[uses] = role
        del f, b
        f, b = raster(uvs[k], zoom)
        present = np.flatnonzero(f.ravel() >= 0)
        print('Projecting', k, len(present), 'subpixels', flush=True)
        corners = np.column_stack([pos[tri].reshape(-1, 3), uvs[k].reshape(-1, 2)])
        dist, frame = frame_tree.query(corners)
        if dist.max() > 1e-5:
            raise ValueError(f'game tangent frame does not match target corners ({dist.max()})')
        frame = frame.reshape(-1, 3)
        for ii in range(0, len(present), 65536):
            idx = present[ii : ii + 65536]
            fi = f.ravel()[idx]
            t = tri[fi]
            w = b.reshape(-1, 2)[idx]
            w = np.column_stack([1 - w.sum(axis=1), w])
            point = interp(pos, t, w)
            n = unit(interp(frames['normal'], frame[fi], w))
            if role == 0:
                tangent = interp(frames['tangent'], frame[fi], w)
                tangent = unit(tangent - n * dot(n, tangent)[:, None])
                sign = np.sign(interp(frames['sign'], frame[fi], w))
                bitangent = np.cross(n, tangent) * sign
                color, packed, normal = high.read(point, n)
                tangent_n = np.column_stack([dot(normal, tangent), dot(normal, bitangent), dot(normal, n)])
                high.back += np.count_nonzero(tangent_n[:, 2] < 0)
                tangent_n[:, 2] = np.maximum(0.03, tangent_n[:, 2])
                tangent_n = unit(tangent_n)
            else:
                color = sample(closure, interp(attr['TEXCOORD_0'], t, w)) / 255
                packed = np.broadcast_to([1, 0.84, 0], color.shape)
                tangent_n = np.broadcast_to([0, 0, 1], color.shape)
            at = idx // zoom // supersample * size + idx % zoom // supersample
            np.add.at(acc, at, np.column_stack([linear(color), packed, tangent_n]))
            np.add.at(count, at, 1)
        del f, b, present
    canvas = acc.reshape(size, size, 9)
    valid = count.reshape(size, size) > 0
    canvas[valid] /= count.reshape(size, size)[valid, None]
    canvas[~valid] = [0.115, 0.078, 0.041, 1, 0.80, 0, 0, 0, 1]
    canvas[:, :, 0:3] = srgb(canvas[:, :, 0:3])
    canvas[:, :, 6:9] = unit(canvas[:, :, 6:9])
    for i, m in enumerate((1, 3)):
        p = mat[m]['pbrMetallicRoughness']
        patch = np.s_[-round(MOUTH_HEIGHT * size / SIZE) :, i * size // 2 : (i + 1) * size // 2]
        canvas[patch] = [*srgb(np.array(p['baseColorFactor'][:3])), 1, p['roughnessFactor'], 0, 0, 0, 1]
        valid[patch] = True
    padded(canvas, valid, max(3, round(size / 160)))
    pigment = picture(canvas[:, :, :3])
    sm = pigment.resize((mask_size, mask_size), BOX)
    mask = anatomy(fields, sm)
    mask[roles != 0] = 0
    mask[:, :, 5][roles == 2] = 46
    padded(mask, roles >= 0, max(2, round(mask_size / 160)))
    hurt, decay = layers(fields, sm)
    # Only the living exterior carries scratches and decay.
    show = np.asarray(Image.fromarray(np.uint8(roles == 0) * 255).resize(hurt.size, BOX)) / 255
    wear = []
    for im in (hurt, decay):
        a = np.array(im)
        a[:, :, 3] = np.rint(a[:, :, 3] * show).astype('u1')
        wear.append(Image.fromarray(a))
    output = {
        'base': reference_base(pigment, mask, reference_colours()),
        'normal': Image.fromarray(soften(picture((canvas[:, :, 6:9] * 127 + 128) / 255))),
        'packed': picture(canvas[:, :, 3:6]).resize((mask_size, mask_size), BOX),
        'mask': Image.fromarray(mask[:, :, :3]),
        'mask2': Image.fromarray(mask[:, :, 3:]),
        'hurt': wear[0],
        'decay': wear[1],
    }
    folder.mkdir(exist_ok=True, parents=True)
    for name, im in output.items():
        p = folder / f'razorback_{name}.png'
        temp = p.with_suffix('.tmp.png')
        im.save(temp)
        temp.replace(p)
    print(
        f'{high.samples:,} sculpt samples, {high.fallback / high.samples:.2%} nearest-surface fallback, max projection {high.distance * 4.04:.3f}m; {high.back / high.samples:.2%} below tangent horizon',
        flush=True,
    )
    print('Dye weights across visible texels:', mask[roles >= 0].mean(axis=0) / 255, flush=True)
    return pigment, valid
