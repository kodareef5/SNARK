"""Bake the lengthened scan into the greatsword's atlas: base colour, normal and packed occlusion, roughness and metal.

    python bake.py SCAN.glb [--scratch DIR]

Reads low0.npz and SCRATCH/high.npz (shape.py). Only the first half's faces are baked: the mirror shares their texels,
and its Mikk frames are the mirror of theirs, so one normal map serves both flats. Writes tex/greatsword_*.png and
the normal's conditioned steps, tex/normal/*.png.
"""
import argparse
import io
from pathlib import Path
import shutil
import subprocess
import sys

import cv2
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, zoom
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'creatures' / 'scan_refit'))
from bake_blocks import normal_steps  # noqa: E402
from source import read_glb  # noqa: E402

SIDE = 2048
NORMAL_SIDE = 1024
# Samples a texel, on a 2 by 2 grid.
JITTER = [(.25, .25), (.75, .25), (.25, .75), (.75, .75)]
# The farthest a ray looks for the scan from the close mesh, and the reach of the occlusion rays, in metres.
REACH = .15
SHADE_REACH = .25
SHADE_RAYS = 24
# Occlusion is eased toward white: the game lights the sword too, and full scan crevices read as soot.
SHADE_KEEP = .7
# Texels of the empty atlas this near a chart copy its edge; farther ones blend into a smooth fill that costs few bytes.
GUTTER = 8
# How strongly the base colour and the normal are denoised: the scan's grain costs bytes and reads as noise in play.
BASE_DENOISE = 7
NORMAL_DENOISE = 4


def dot(a, b):
    return np.einsum('...i,...i->...', a, b)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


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
    def __init__(self, high, images):
        self.points, self.tri, self.uv = high['points'], high['tri'], high['uv']
        n = np.cross(self.points[self.tri[:, 1]] - self.points[self.tri[:, 0]],
                     self.points[self.tri[:, 2]] - self.points[self.tri[:, 0]])
        self.face_normals = unit(n)
        normals = np.zeros_like(self.points)
        for k in range(3):
            np.add.at(normals, self.tri[:, k], n)
        self.normals = unit(normals)
        self.images = {role: np.array(Image.open(io.BytesIO(data)).convert('RGB')) for role, data in images.items()}
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, self.points, self.tri)
        self.tree = cKDTree(self.points[self.tri].mean(1))
        self.missed = 0

    def project(self, points, normals):
        """The scan's face and weights where each point's normal line meets it, nearest first; else its nearest face."""
        best = np.full(len(points), np.inf, 'f4')
        face = np.zeros(len(points), 'i4')
        uv = np.zeros((len(points), 2), 'f4')
        for sign in (1, -1):
            direction = np.ascontiguousarray(normals * sign, dtype='f4')
            hit = self.scene.run(np.ascontiguousarray(points - direction * 1e-5, dtype='f4'), direction, output=1)
            near = hit['tfar']
            take = (hit['primID'] >= 0) & (near < REACH) & (near < best)
            take[take] &= dot(self.face_normals[hit['primID'][take]], normals[take]) > .05
            face[take], best[take] = hit['primID'][take], near[take]
            uv[take] = np.column_stack([hit['u'][take], hit['v'][take]])
        missing = ~np.isfinite(best)
        self.missed += missing.sum()
        if missing.any():
            near = self.tree.query(points[missing])[1]
            face[missing] = near
            uv[missing] = 1 / 3
        return face, np.column_stack([1 - uv.sum(1), uv])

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
        face, bary = self.project(points, normals)
        ids = self.tri[face]
        corners = self.points[ids]
        surface = np.einsum('ijk,ij->ik', corners, bary)
        smooth = unit(np.einsum('ijk,ij->ik', self.normals[ids], bary))
        uv = self.uv[ids]
        texel = np.einsum('ijk,ij->ik', uv, bary)
        base = sample(self.images['base'], texel)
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


def write_normal_steps(vectors, out, scratch):
    """The normal map and its steps, each conditioned for the player's BC5 and the picture gate (scan_refit)."""
    rgb = np.rint(vectors * 127.5 + 127.5).astype('u1')
    xy = cv2.fastNlMeansDenoisingColored(rgb, None, NORMAL_DENOISE, NORMAL_DENOISE, 5, 15)[..., :2] / 127.5 - 1
    rgb = np.rint(unit(np.dstack([xy, np.sqrt(np.maximum(.0025, 1 - (xy ** 2).sum(-1)))])) * 127.5 + 127.5).astype('u1')
    Image.fromarray(rgb).save(out / 'greatsword_normal.png')
    work = scratch / 'normal-steps'
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    Image.fromarray(rgb).save(work / 'body_normal.png')
    normal_steps(work, NORMAL_SIDE)
    shutil.rmtree(out / 'normal', ignore_errors=True)
    shutil.copytree(work / 'normal', out / 'normal')


def bake(scan_path, scratch):
    frames_path = scratch / 'frames.npz'
    subprocess.run(['blender', '-b', '--factory-startup', '-noaudio', '--python-exit-code', '1', '--python',
                    str(HERE / 'frames.py'), '--', str(frames_path)], check=True, capture_output=True)
    with np.load(HERE / 'low0.npz') as low, np.load(frames_path) as frames:
        half = len(low['tri']) // 2
        points = low['points'][low['tri'][:half]].astype('f8')
        uv = low['uv'][:half].astype('f8')
        normals, tangents, sign = (frames[k][:half].astype('f8') for k in ('normals', 'tangents', 'sign'))
    uv[..., 1] = 1 - uv[..., 1]
    with np.load(scratch / 'high.npz') as high:
        scan = Scan(high, read_glb(scan_path)['images'])
    base = np.zeros((SIDE * SIDE, 3))
    packed = np.zeros((SIDE * SIDE, 3))
    normal = np.zeros((SIDE * SIDE, 3))
    count = np.zeros(SIDE * SIDE)
    shaded = np.zeros(SIDE * SIDE, bool)
    for k, jitter in enumerate(JITTER):
        face, bary = raster(uv, SIDE, jitter)
        texels = np.flatnonzero(face >= 0)
        for start in range(0, len(texels), 1 << 20):
            at = texels[start:start + (1 << 20)]
            f, w = face[at], bary[at]
            p = np.einsum('ijk,ij->ik', points[f], w)
            n = unit(np.einsum('ijk,ij->ik', normals[f], w))
            t = unit(np.einsum('ijk,ij->ik', tangents[f], w))
            t = unit(t - n * dot(t, n)[:, None])
            b = np.cross(n, t) * sign[f].mean(1)[:, None]
            colour, orm, detail = scan.read(p, n, shade=k == 0)
            base[at] += colour
            packed[at] += orm
            if k == 0:
                shaded[at] = True
            normal[at] += np.column_stack([dot(detail, t), dot(detail, b), dot(detail, n)])
            count[at] += 1
        print(f'pass {k + 1} of {len(JITTER)}: {len(texels)} texels, {scan.missed} samples off the scan so far', flush=True)
    known = count > 0
    base[known] /= count[known, None]
    # Only the first pass casts occlusion rays.
    packed[known, 0] -= count[known] - 1
    packed[known, 1:] /= count[known, None]
    packed[:, 0] = 1 - SHADE_KEEP * (1 - packed[:, 0])
    packed[:, 0] = nearest(packed[:, 0].reshape(SIDE, SIDE), shaded.reshape(SIDE, SIDE)).ravel()
    known = known.reshape(SIDE, SIDE)
    out = HERE / 'tex'
    out.mkdir(exist_ok=True)
    image = np.rint(np.clip(fill(base.reshape(SIDE, SIDE, 3), known), 0, 1) * 255).astype('u1')
    Image.fromarray(cv2.fastNlMeansDenoisingColored(image, None, BASE_DENOISE, BASE_DENOISE, 5, 15)).save(out / 'greatsword_base.png')
    image = fill(packed.reshape(SIDE, SIDE, 3), known)
    Image.fromarray(np.rint(np.clip(image, 0, 1) * 255).astype('u1')).save(out / 'greatsword_packed.png')
    vectors = fill(normal.reshape(SIDE, SIDE, 3), known, far=np.array([0., 0, 1]))
    step = SIDE // NORMAL_SIDE
    vectors = unit(vectors.reshape(NORMAL_SIDE, step, NORMAL_SIDE, step, 3).sum((1, 3)))
    write_normal_steps(vectors, out, scratch)
    print(f'{scan.missed} of {known.sum() * len(JITTER)} samples missed the scan and took its nearest face', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scan', type=Path)
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-greatsword'))
    args = parser.parse_args()
    bake(args.scan, args.scratch)


if __name__ == '__main__':
    main()
