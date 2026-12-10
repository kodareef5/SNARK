"""Carry the scan's colour, roughness, shape and shade onto the close mesh's atlas."""
import io

from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, zoom
from scipy.spatial import cKDTree

from kit import unit

# The scan is the kit's rest pose at a tenth of its size.
SCAN_SCALE = 10
# Samples a texel, on a 2 by 2 grid.
JITTER = [(.25, .25), (.75, .25), (.25, .75), (.75, .75)]
# How far a ray looks for the scan from the close mesh, in metres: outward, and inward to the floor of a closed gap.
REACH_OUT = .06
REACH_IN = .30
# A ray passes this many faces that look the other way before it gives up.
PASSES = 3
# The reach and count of the occlusion rays, and how much of the shade is kept: the game lights the griffin too.
SHADE_REACH = .30
SHADE_RAYS = 32
SHADE_KEEP = .75
# Texels of the empty atlas this near a chart copy its edge; farther ones blend into a smooth fill that costs few bytes.
GUTTER = 8


def dot(a, b):
    return np.einsum('...i,...i->...', a, b)


def linear(srgb):
    return np.where(srgb <= .04045, srgb / 12.92, ((srgb + .055) / 1.055) ** 2.4)


def srgb(value):
    value = np.clip(value, 0, 1)
    return np.where(value <= .0031308, value * 12.92, 1.055 * value ** (1 / 2.4) - .055)


def sample(image, uv):
    """Bilinear samples of an image at glTF texture coordinates (rows down), in 0..1."""
    xy = uv * np.array(image.shape[1::-1], 'f4') - .5
    loc = np.floor(xy).astype('i4')
    u, v = (xy - loc).astype('f4').T
    x, y = loc.T
    h, w = image.shape[:2]
    a = image[y % h, x % w] * (1 - u[:, None]) + image[y % h, (x + 1) % w] * u[:, None]
    b = image[(y + 1) % h, x % w] * (1 - u[:, None]) + image[(y + 1) % h, (x + 1) % w] * u[:, None]
    return (a * (1 - v[:, None]) + b * v[:, None]) / 255


def raster(uv, side, jitter):
    """For each texel, the face whose texture triangle holds the sample point, and its barycentric weights."""
    face = np.full((side, side), -1, 'i4')
    bary = np.zeros((side, side, 3), 'f4')
    for i, t in enumerate(uv * side):
        a, b, c = t
        ab, ac = b - a, c - a
        det = ab[0] * ac[1] - ab[1] * ac[0]
        if abs(det) < 1e-12:
            continue
        x0, y0 = np.maximum(0, np.floor(t.min(0)).astype(int))
        x1, y1 = np.minimum(side, np.ceil(t.max(0)).astype(int) + 1)
        yy, xx = np.ogrid[y0:y1, x0:x1]
        x, y = xx + jitter[0] - a[0], yy + jitter[1] - a[1]
        u, v = (x * ac[1] - y * ac[0]) / det, (ab[0] * y - ab[1] * x) / det
        take = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
        face[y0:y1, x0:x1][take] = i
        patch = bary[y0:y1, x0:x1]
        patch[..., 0][take] = (1 - u - v)[take]
        patch[..., 1][take] = u[take]
        patch[..., 2][take] = v[take]
    return face.ravel(), bary.reshape(-1, 3)


class Scan:
    def __init__(self, scan):
        self.points = np.ascontiguousarray(scan['points'] * SCAN_SCALE, dtype='f4')
        self.tri, self.uv = np.ascontiguousarray(scan['tri'], dtype='i4'), scan['uv']
        self.face_normals = unit(np.cross(self.points[self.tri[:, 1]] - self.points[self.tri[:, 0]],
                                          self.points[self.tri[:, 2]] - self.points[self.tri[:, 0]]))
        self.normals = unit(scan['normals'].astype('f4'))
        self.images = {role: np.array(Image.open(io.BytesIO(data)).convert('RGB')) for role, data in scan['images'].items()}
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, self.points, self.tri)
        self.tree = cKDTree(self.points[self.tri].mean(1))
        self.missed = self.cast = 0

    def along(self, points, direction, reach, facing):
        """The first face along each ray that looks back along `facing`, with its distance and where on it."""
        n = len(points)
        face = np.full(n, -1, 'i4')
        far = np.full(n, np.inf, 'f4')
        where = np.zeros((n, 2), 'f4')
        origin = np.ascontiguousarray(points - direction * 1e-4, dtype='f4')
        gone = np.zeros(n, 'f4')
        live = np.arange(n)
        direction = np.ascontiguousarray(direction, dtype='f4')
        for _ in range(PASSES):
            if not len(live):
                break
            hit = self.scene.run(np.ascontiguousarray(origin[live]), np.ascontiguousarray(direction[live]), output=1)
            found = (hit['primID'] >= 0) & (gone[live] + hit['tfar'] < reach)
            ids = hit['primID'][found]
            rows = live[found]
            good = dot(self.face_normals[ids], facing[rows]) > .05
            take = rows[good]
            face[take], far[take] = ids[good], gone[take] + hit['tfar'][found][good]
            where[take] = np.column_stack([hit['u'][found][good], hit['v'][found][good]])
            # A face that looks the other way is passed: the ray goes on from just beyond it.
            passed = rows[~good]
            step = hit['tfar'][found][~good] + 2e-4
            origin[passed] += direction[passed] * step[:, None]
            gone[passed] += step
            live = passed
        return face, far, where

    def project(self, points, normals):
        """The scan's face and weights where each point's normal line meets it, nearest first; else its nearest face."""
        points = np.ascontiguousarray(points, dtype='f4')
        normals = np.ascontiguousarray(normals, dtype='f4')
        face, best, where = self.along(points, -normals, REACH_IN, normals)
        out_face, out_far, out_where = self.along(points, normals, REACH_OUT, normals)
        nearer = out_far < best
        face[nearer], best[nearer], where[nearer] = out_face[nearer], out_far[nearer], out_where[nearer]
        missing = face < 0
        self.cast += len(points)
        self.missed += int(missing.sum())
        if missing.any():
            face[missing] = self.tree.query(points[missing])[1]
            where[missing] = 1 / 3
        return face, np.column_stack([1 - where.sum(1), where])

    def occlusion(self, points, normals):
        axis = np.zeros_like(normals)
        axis[:, 1] = np.abs(normals[:, 1]) < .9
        axis[:, 0] = 1 - axis[:, 1]
        tangent = unit(np.cross(normals, axis))
        bitangent = np.cross(normals, tangent)
        origin = np.ascontiguousarray(points + normals * 2e-3, dtype='f4')
        seen = np.zeros(len(points), 'f4')
        distance = np.empty(len(points), 'f4')
        for i in range(SHADE_RAYS):
            r = np.sqrt((i + .5) / SHADE_RAYS)
            phi = i * 2.399963229728653
            d = tangent * (r * np.cos(phi)) + bitangent * (r * np.sin(phi)) + normals * np.sqrt(1 - r * r)
            distance.fill(SHADE_REACH)
            shade = self.scene.run(origin, np.ascontiguousarray(d, dtype='f4'), dists=distance, query='DISTANCE')
            seen += np.minimum(1, shade / SHADE_REACH)
        return seen / SHADE_RAYS

    def read(self, points, normals, shade):
        """Linear base colour, the packed map and the shaded normal of the scan under each point of the close mesh."""
        face, bary = self.project(points, normals)
        ids = self.tri[face]
        corners = self.points[ids]
        surface = np.einsum('ijk,ij->ik', corners, bary)
        smooth = unit(np.einsum('ijk,ij->ik', self.normals[ids], bary))
        uv = self.uv[ids]
        texel = np.einsum('ijk,ij->ik', uv, bary)
        base = linear(sample(self.images['base'], texel))
        packed = sample(self.images['packed'], texel)
        packed[:, 0] = self.occlusion(surface, smooth) if shade else 1
        bump = unit(sample(self.images['normal'], texel) * 2 - 1)
        ab, ac = corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]
        du, dv = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        det = du[:, 0] * dv[:, 1] - du[:, 1] * dv[:, 0]
        along = (ab * dv[:, 1, None] - ac * du[:, 1, None]) * np.sign(det[:, None])
        tangent = unit(along - smooth * dot(along, smooth)[:, None])
        # The scan's texture rows run down, so its green points toward smaller v.
        bitangent = np.cross(smooth, tangent) * -np.sign(det[:, None])
        detail = unit(tangent * bump[:, :1] + bitangent * bump[:, 1:2] + smooth * bump[:, 2:3])
        return base, packed, detail


def nearest(image, known):
    """Each unknown texel takes its nearest known one."""
    _, (y, x) = distance_transform_edt(~known, return_indices=True)
    return image[y, x]


def pull_push(image, known):
    """The known texels spread smoothly over the unknown ones through a pyramid of their means."""
    colour = np.where(known[..., None], image, 0.)
    weight = known.astype('f8')[..., None]
    pyramid = []
    while len(colour) > 1:
        pyramid.append((colour, weight))
        n = len(colour) // 2
        colour = colour.reshape(n, 2, n, 2, -1).sum((1, 3))
        weight = weight.reshape(n, 2, n, 2, -1).sum((1, 3))
    smooth = colour / np.maximum(weight, 1e-9)
    for level, (colour, weight) in reversed(list(enumerate(pyramid))):
        up = zoom(smooth, (2, 2, 1), order=1, grid_mode=True, mode='nearest')
        share = weight / 4 ** level
        smooth = share * colour / np.maximum(weight, 1e-9) + (1 - share) * up
    return smooth


def fill(image, known, far=None):
    """The empty atlas: the nearest chart texel within GUTTER, so mips keep the edges, then `far` or a smooth fill."""
    distance = distance_transform_edt(~known)
    far = pull_push(image, known) if far is None else far
    t = np.clip((distance - GUTTER) / GUTTER, 0, 1)[..., None]
    return nearest(image, known) * (1 - t) + far * t


def bake(low, frames, scan, side):
    """The atlas as float pictures: linear base colour, packed map, tangent normal, and which texels a chart covers."""
    points = low['points'][low['tri']].astype('f8')
    uv = low['uv'].astype('f8').copy()
    uv[..., 1] = 1 - uv[..., 1]
    normals, tangents, sign = (frames[k].astype('f8') for k in ('normals', 'tangents', 'sign'))
    sign = sign.reshape(len(points), 3)
    high = Scan(scan)
    base = np.zeros((side * side, 3))
    packed = np.zeros((side * side, 3))
    normal = np.zeros((side * side, 3))
    count = np.zeros(side * side)
    shaded = np.zeros(side * side, bool)
    below = 0
    for k, jitter in enumerate(JITTER):
        face, bary = raster(uv, side, jitter)
        texels = np.flatnonzero(face >= 0)
        for start in range(0, len(texels), 1 << 20):
            at = texels[start:start + (1 << 20)]
            f, w = face[at], bary[at]
            p = np.einsum('ijk,ij->ik', points[f], w)
            n = unit(np.einsum('ijk,ij->ik', normals[f], w))
            t = np.einsum('ijk,ij->ik', tangents[f], w)
            t = unit(t - n * dot(t, n)[:, None])
            b = np.cross(n, t) * sign[f].mean(1)[:, None]
            colour, orm, detail = high.read(p, n, shade=k == 0)
            base[at] += colour
            packed[at] += orm
            if k == 0:
                shaded[at] = True
            seen = np.column_stack([dot(detail, t), dot(detail, b), dot(detail, n)])
            below += int((seen[:, 2] < .03).sum())
            # A scan face steeper than the close mesh can show is laid on its horizon.
            seen[:, 2] = np.maximum(.03, seen[:, 2])
            normal[at] += unit(seen)
            count[at] += 1
        print(f'bake: pass {k + 1} of {len(JITTER)}, {len(texels)} texels', flush=True)
    known = count > 0
    base[known] /= count[known, None]
    # Only the first pass casts occlusion rays.
    packed[known, 0] -= count[known] - 1
    packed[known, 1:] /= count[known, None]
    packed[:, 0] = 1 - SHADE_KEEP * (1 - packed[:, 0])
    square = (side, side)
    known = known.reshape(square)
    # A rim texel the first pass missed takes the shade of the nearest one it reached.
    packed[:, 0] = nearest(packed[:, 0].reshape(square), shaded.reshape(square)).ravel()
    print(f'bake: {high.missed} of {high.cast} samples ({high.missed / high.cast:.2%}) missed the scan and took its '
          f'nearest face; {below / high.cast:.2%} lay below the close mesh\'s horizon', flush=True)
    centre_face, centre_bary = raster(uv, side, (.5, .5))
    return dict(base=fill(base.reshape(*square, 3), known).astype('f4'),
                packed=fill(packed.reshape(*square, 3), known).astype('f4'),
                normal=unit(fill(normal.reshape(*square, 3), known, far=np.array([0., 0, 1]))).astype('f4'),
                known=known, face=centre_face.reshape(square), bary=centre_bary.reshape(*square, 3))
