"""Project the rest-pose scan and its PBR maps into the mirrored game atlas."""

import argparse
import io
import json
from pathlib import Path
import subprocess
import sys
import time

import cv2
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from bake_blocks import normal_steps
from bake_masks import part_masks
from bake_optics import Apertures, painted_support
from bake_parts import part_field
from bake_paint import Crystal, linear, neutral_base, pixels, reference_colours, regions, wear
from bake_panes import PanePrint, ScanPane
from fit import apply, matrices
from source import read_glb


def dot(a, b):
    return np.einsum('...i,...i->...', a, b)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def interp(corners, bary):
    return np.einsum('ijk,ij->ik', corners, bary)


def sample(image, uv):
    xy = uv * np.array(image.shape[1::-1], 'f4') - .5
    loc = np.floor(xy).astype('i4')
    u, v = (xy - loc).astype('f4').T
    x, y = loc.T
    h, w = image.shape[:2]
    a = image[y % h, x % w] * (1 - u[:, None]) + image[y % h, (x + 1) % w] * u[:, None]
    b = image[(y + 1) % h, x % w] * (1 - u[:, None]) + image[(y + 1) % h, (x + 1) % w] * u[:, None]
    return (a * (1 - v[:, None]) + b * v[:, None]) / 255


def raster(uv, faces, side, jitter):
    face = np.full((side, side), -1, 'i4')
    bary = np.empty((side, side, 2), 'f4')
    for i in faces:
        t = uv[i] * side
        a, b, c = t
        ab, ac = b - a, c - a
        det = ab[0] * ac[1] - ab[1] * ac[0]
        if abs(det) < 1e-9:
            continue
        x0, y0 = np.maximum(0, np.floor(t.min(0)).astype(int))
        x1, y1 = np.minimum(side, np.ceil(t.max(0)).astype(int))
        yy, xx = np.ogrid[y0:y1, x0:x1]
        x, y = xx + jitter[0] - a[0], yy + jitter[1] - a[1]
        u, v = (x * ac[1] - y * ac[0]) / det, (ab[0] * y - ab[1] * x) / det
        take = (u >= 0) & (v >= 0) & (u + v <= 1)
        face[y0:y1, x0:x1][take] = i
        patch = bary[y0:y1, x0:x1]
        patch[..., 0][take] = u[take]
        patch[..., 1][take] = v[take]
    return face.ravel(), bary.reshape(-1, 2)


def closest(points, normal, triangles):
    # For each candidate, use its face projection inside the triangle and its nearest edge outside.
    a, b, c = triangles.transpose(2, 0, 1, 3)
    ab, ac, aq = b - a, c - a, points[:, None] - a
    bb, bc, cc = dot(ab, ab), dot(ab, ac), dot(ac, ac)
    qb, qc = dot(aq, ab), dot(aq, ac)
    det = np.maximum(bb * cc - bc * bc, 1e-18)
    u, v = (cc * qb - bc * qc) / det, (bb * qc - bc * qb) / det
    gap = np.linalg.norm(aq - ab * u[..., None] - ac * v[..., None], axis=-1)
    gap[(u < 0) | (v < 0) | (u + v > 1)] = np.inf
    for start, edge, corner in [(a, ab, 0), (a, ac, 1), (b, c - b, 2)]:
        delta = points[:, None] - start
        t = np.clip(dot(delta, edge) / np.maximum(dot(edge, edge), 1e-18), 0, 1)
        dist = np.linalg.norm(delta - t[..., None] * edge, axis=-1)
        use = dist < gap
        gap[use] = dist[use]
        u[use] = (t[use] if corner == 0 else 0 if corner == 1 else 1 - t[use])
        v[use] = (0 if corner == 0 else t[use])
    penalty = np.maximum(.15 - dot(unit(np.cross(ab, ac)), normal[:, None]), 0)
    best = np.argmin(gap + .025 * penalty, axis=1)
    rows = np.arange(len(points))
    return best, np.column_stack([u[rows, best], v[rows, best]])


class High:
    def __init__(self, archive, scan, paint, source_apertures=False):
        self.points = archive['points']
        self.normals = archive['normals']
        self.pose = archive['assembly_pose'] if 'assembly_pose' in archive else None
        if self.pose is not None:
            joints, weights = archive['joints'], archive['weights']
            for i in range(0, len(self.points), 32768):
                sl = slice(i, i + 32768)
                m = matrices(self.pose, joints[sl], weights[sl])
                self.points[sl] = apply(m, self.points[sl])
                self.normals[sl] = unit(np.linalg.solve(m[:, :, :3].transpose(0, 2, 1), self.normals[sl, :, None])[:, :, 0])
        self.tri = archive['tri']
        self.uv = archive['uv']
        self.images = {role: np.array(Image.open(io.BytesIO(jpeg)).convert('RGB')) for role, jpeg in scan['images'].items()}
        # A corrected scan carries its own traced crystal and light lines, one region per face.
        self.face_region = archive['face_region'] if 'face_region' in archive else None
        pigment = sample(self.images['base'], scan['uv'])
        self.parts = part_field(scan, pigment, paint['parts'])
        self.crystal = None if self.face_region is not None else Crystal(paint['crystal']).panels(scan['points'], scan['tri'], pigment)
        self.registered = (ScanPane(paint['registeredPane'], paint['crystal'], scan, self.points, self.crystal)
                           if source_apertures and 'registeredPane' in paint else None)
        self.panes = PanePrint(paint['panes'], scan, self.images['base'], self.crystal, sample) if 'panes' in paint and not source_apertures else None
        self.optics = Apertures(paint['optics'], paint['panes']) if 'optics' in paint and not source_apertures else None
        self.source_apertures = source_apertures
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, self.points, self.tri)
        self.tree = cKDTree(self.points[self.tri].mean(axis=1))
        self.extent = np.ptp(self.points, axis=0).max()
        self.missed = 0
        self.sampled = 0

    def target(self, low, frames):
        points, normals, tangents = low['points'], frames['normals'], frames['tangents']
        if self.pose is not None:
            m = matrices(self.pose, low['joints'], low['weights'])
            points = apply(m, points).astype('f4')
            linear = m[:, :, :3][low['tri']]
            normals = unit(np.linalg.solve(linear.swapaxes(-1, -2), normals[..., None])[..., 0]).astype('f4')
            tangents = unit((linear @ tangents[..., None])[..., 0]).astype('f4')
        return points, normals, tangents

    def project(self, points, normal, return_face=False):
        best = np.full(len(normal), np.inf, 'f4')
        idx = np.zeros(len(normal), 'i4')
        uv = np.zeros((len(normal), 2), 'f4')
        for sign in (1, -1):
            direction = np.ascontiguousarray(normal * sign, dtype='f4')
            hit = self.scene.run(points - direction * .00001, direction, output=1)
            near = hit['tfar']
            take = (hit['primID'] >= 0) & (near < self.extent * .044) & (near < best)
            take[take] &= dot(unit(hit['Ng'][take]), normal[take]) > .05
            idx[take], best[take] = hit['primID'][take], near[take]
            uv[take] = np.column_stack([hit['u'][take], hit['v'][take]])
        missing = ~np.isfinite(best)
        self.missed += missing.sum()
        self.sampled += len(points)
        if missing.any():
            pts = points[missing]
            candidates = self.tree.query(pts, k=12)[1]
            choose, b = closest(pts, normal[missing], self.points[self.tri[candidates]])
            idx[missing], uv[missing] = candidates[np.arange(len(pts)), choose], b
        return (idx if return_face else self.tri[idx]), np.column_stack([1 - uv.sum(1), uv])

    def occlusion(self, points, normals, rays):
        # A fixed cosine-weighted Fibonacci disk keeps flat surfaces quiet in the preview.
        axis = np.zeros_like(normals)
        axis[:, 1] = np.abs(normals[:, 1]) < .9
        axis[:, 0] = 1 - axis[:, 1]
        tangent = unit(np.cross(normals, axis))
        bitangent = np.cross(normals, tangent)
        origin = np.ascontiguousarray(points + normals * (self.extent * .00038), dtype='f4')
        radius = self.extent * .055
        distance = np.empty(len(points), 'f4')
        seen = np.zeros(len(points), 'f4')
        for i in range(rays):
            r = np.sqrt((i + .5) / rays)
            phi = i * 2.399963229728653
            d = tangent * (r * np.cos(phi)) + bitangent * (r * np.sin(phi)) + normals * np.sqrt(1 - r * r)
            # Embree replaces every maximum distance with that ray's hit distance.
            distance.fill(radius)
            shade = self.scene.run(origin, np.ascontiguousarray(d, dtype='f4'), dists=distance, query='DISTANCE')
            seen += np.minimum(1, shade / radius)
        return seen / rays

    def paint(self, ids, bary, base, panel, face):
        # Vote on the physical surface before the ray samples from different flanks meet.
        corners = self.parts[ids]
        opaque = np.stack([np.einsum('ij,ij->i', corners == k, bary) for k in (0, 1, 2, 5)], axis=1)
        part = np.array([0, 1, 2, 5], 'u1')[opaque.argmax(1)]
        masks, permission = regions(base, panel, part)
        if self.face_region is not None:
            # Traced light lines are the only lamps; cyan found elsewhere keeps its part.
            region = self.face_region[face]
            stray = (region != 255) & (region != 4) & (masks[:, 4] > 0)
            masks[stray] = np.eye(6, dtype='f4')[part[stray]]
            masks[region == 4] = np.eye(6, dtype='f4')[4]
        return masks, permission

    def read(self, points, normal, rays, guide, optical_guide):
        face, bary = self.project(points, normal, return_face=True)
        ids = self.tri[face]
        tri = self.points[ids]
        p = interp(tri, bary)
        high_normal = unit(interp(self.normals[ids], bary))
        uv = self.uv[ids]
        texel = interp(uv, bary)
        base = sample(self.images['base'], texel)
        panel = (self.face_region[face] == 3 if self.face_region is not None
                 else dot(self.crystal[ids], bary) > .5)
        if self.registered:
            self.registered.apply(base, panel, points, self.images['base'], sample)
        support = self.optics.sample(optical_guide) if self.optics else None
        if self.panes:
            self.panes.apply(base, panel, guide)
        masks, glass_permission = self.paint(ids, bary, base, panel, face)
        if self.source_apertures:
            support = panel.astype('u1') | ((~panel).astype('u1') << 1)
        if not rays:
            return linear(base), np.zeros_like(base), high_normal, masks, support, glass_permission
        packed = sample(self.images['packed'], texel)
        packed[:, 0] = self.occlusion(p, high_normal, rays)
        bump = unit(sample(self.images['normal'], texel) * 2 - 1)
        ab, ac = tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
        u, v = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        det = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
        along = (ab * v[:, 1, None] - ac * u[:, 1, None]) * np.sign(det[:, None])
        tangent = unit(along - high_normal * dot(along, high_normal)[:, None])
        # The source UV starts at the top. Green points toward smaller image y.
        bitangent = np.cross(high_normal, tangent) * -np.sign(det[:, None])
        detail = unit(tangent * bump[:, :1] + bitangent * bump[:, 1:2] + high_normal * bump[:, 2:3])
        return linear(base), packed, detail, masks, support, glass_permission


def register_flanks(left, right, counts, size):
    both = (counts[0] > 0) & (counts[1] > 0)
    mixed = (left + right) / np.maximum(1, (counts > 0).sum(0))[:, None]
    if not both.any():
        return mixed
    left = left.reshape(size, size, -1)
    right = right.reshape(size, size, -1)
    shared = both.reshape(size, size)
    def frame(field):
        luma = np.sqrt(np.maximum(0, field[:, :, :3] @ np.array([.2126, .7152, .0722], 'f4')))
        return pixels(np.where(shared, luma, 0))
    flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM).calc(frame(left), frame(right), None)
    y, x = np.indices((size, size), 'f4')
    uv = np.dstack((x, y)) + np.clip(flow, -24, 24)
    def warp(field):
        return cv2.remap(field, uv, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    aligned = warp(right)
    # A flow across a UV cut cannot sample the neighbouring chart.
    allowed = (warp(shared.astype('f4')) > .995) & (np.linalg.norm(aligned[:, :, 15:18] - left[:, :, 15:18], axis=2) < .23)
    aligned[~allowed] = right[~allowed]
    merged = .5 * (left + aligned)
    # A casting can have vents on one side only. Average the finish while keeping the source flank's engraving.
    log_diff = np.log((aligned[:, :, :3] + .008) / (left[:, :, :3] + .008))
    local = cv2.GaussianBlur(log_diff * shared[:, :, None], (0, 0), 4)
    local /= np.maximum(.01, cv2.GaussianBlur(shared.astype('f4'), (0, 0), 4))[:, :, None]
    match = np.exp(-np.square(log_diff.mean(2) / .38))[:, :, None]
    merged[:, :, :3] = np.maximum(0, (left[:, :, :3] + .008) * np.exp(.5 * (match * log_diff + (1 - match) * local)) - .008)
    mixed[both] = merged[shared]
    return mixed


def bake(folder, high, low, frames, quality, scratch, size=2048, paint_only=False):
    ss, rays = (2, 4) if quality == 'preview' else (3, 48)
    if paint_only:
        rays = 0
    points, normal, tangent = high.target(low, frames)
    tri, uv = low['tri'], low['uv'].copy()
    survey = low['survey_points'] if 'survey_points' in low else points
    uv[:, :, 1] = 1 - uv[:, :, 1]
    u, v = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    sense = u[:, 0] * v[:, 1] > u[:, 1] * v[:, 0]
    sign = frames['sign']
    # Each UV winding has one surface per texel. Midline charts have one contribution.
    halves = np.zeros((2, size * size, 19), 'f4')
    counts = np.zeros((2, size * size), 'u1')
    start = time.monotonic()
    exterior = int(low['exterior_count']) if 'exterior_count' in low else len(tri)
    paint = json.loads((folder / 'paint.json').read_text())
    if high.optics:
        high.optics.trace_survey(survey, tri)
    optical = high.optics is not None or high.source_apertures
    support = np.zeros((size, size), 'u1')
    if optical:
        support = np.full(size * size, 3, 'u1')
        plan = paint.get('optics', {})
        bones = [list(low['bones']).index(key) for key in plan.get('unlitBones', [])]
        inert = np.isin(low['joints'][:, 0], bones)[tri].sum(1) >= 2
        inert |= low['points'][tri, 1].max(1) < plan.get('unlitBelow', -np.inf)
    sides = low['flank'][:exterior] if high.source_apertures else 1 - sense[:exterior].astype('u1')
    for y in range(ss):
        for x in range(ss):
            for side in (0, 1):
                face, bary = raster(uv, np.flatnonzero(sides == side), size, ((x + .5) / ss, (y + .5) / ss))
                valid = np.flatnonzero(face >= 0)
                for first in range(0, len(valid), 32768):
                    pix = valid[first:first + 32768]
                    f, b = face[pix], bary[pix]
                    w = np.column_stack([1 - b.sum(axis=1), b])
                    p = interp(points[tri[f]], w)
                    n = unit(interp(normal[f], w))
                    t = interp(tangent[f], w)
                    t = unit(t - n * dot(n, t)[:, None])
                    bitan = np.cross(n, t) * np.sign(interp(sign[f], w))
                    flank = side if high.source_apertures else (f >= exterior // 2).astype('i4')
                    guide = optical_guide = None
                    if high.optics or high.panes:
                        original_guide = interp(survey[tri[f]], w)
                        guide = original_guide.copy()
                        opposite = flank.astype(bool)
                        paired = f[opposite] - exterior // 2
                        mapped = interp(survey[tri[paired]], w[opposite, ::-1])
                        optical_guide = guide.copy()
                        optical_guide[opposite] = mapped
                        mirror = np.max(abs(uv[paired, ::-1] - uv[f[opposite]]), axis=(1, 2)) < 1.e-5
                        guide[np.flatnonzero(opposite)[mirror]] = mapped[mirror]
                    base, packed, direction, masks, allowed, glass_permission = high.read(p, n, rays, guide, optical_guide)
                    if high.optics:
                        allowed[opposite] &= high.optics.sample(original_guide[opposite], visible=True)
                    if optical:
                        allowed[inert[f]] &= 2
                        support[pix] &= allowed
                    bump = unit(np.column_stack([dot(direction, t), dot(direction, bitan), np.maximum(.03, dot(direction, n))]))
                    # Mirrored positions meet on the same texel; wear uses distance from the midline.
                    p[:, 0] = np.abs(p[:, 0])
                    halves[flank, pix] += np.column_stack([base, packed, bump, masks, p, glass_permission])
                    counts[flank, pix] += 1
                print(f'{high.sampled:,} surface samples in {time.monotonic() - start:.1f} s', flush=True)

    valid = counts.any(0).reshape(size, size)
    halves /= np.maximum(counts[:, :, None], 1)
    canvas = register_flanks(*halves, counts, size)
    del halves
    canvas = canvas.reshape(size, size, -1)
    # Grow the border through the mip footprint without filling the empty atlas with texture noise.
    distance, src = distance_transform_edt(~valid, return_indices=True)
    border = (~valid) & (distance <= max(4, size // 150))
    canvas[border] = canvas[src[0, border], src[1, border]]
    empty = ~valid & ~border
    cap = linear(48 / 255)
    canvas[empty, :9] = [cap, cap, cap, .76, .55, .55, 0, 0, 1]
    small = min(512, size // 2)
    def shrink(field, side):
        return cv2.resize(field, (side, side), interpolation=cv2.INTER_AREA)
    votes = canvas[:, :, 9:15]
    if exterior < len(tri):
        # The recessed casting ends and their joint liners share a reserved swatch.
        swatch = np.zeros((size, size), 'u1')
        for face in np.rint(uv[exterior:] * size).astype('i4'):
            cv2.fillConvexPoly(swatch, face, 1)
        inside = cv2.dilate(swatch, np.ones((9, 9), 'u1')).astype(bool) & empty
        votes[inside, 5] = 1
    if optical:
        support = support.reshape(size, size)
        support[empty] = 0
        support[border] = support[src[0, border], src[1, border]]
        confidence = np.dstack((canvas[:, :, 18], votes[:, :, 4]))
        support = painted_support(support, canvas[:, :, :3], confidence)
        np.save(scratch / 'optical-support.npy', support)
    tex = folder / 'tex'
    tex.mkdir(exist_ok=True)
    if paint_only:
        cache = scratch / 'paint'
        cache.mkdir(exist_ok=True)
        for name, field in [('colour', canvas[:, :, :3]), ('votes', votes), ('support', support)]:
            np.save(cache / (name + '.npy'), field)
    output = dye_textures(folder, canvas[:, :, :3], votes, support, paint)
    if paint_only:
        save_textures(tex, output)
        return
    norm = pixels(unit(canvas[:, :, 6:9]) * .5 + .5)
    damage, rust = wear(canvas[:, :, 15:18].reshape(-1, 3), canvas[:, :, :3].reshape(-1, 3), high.extent)
    layers = []
    for layer in (damage, rust):
        layer = layer.reshape(size, size, 4)
        layer[empty, 3] = 0
        layers.append(pixels(shrink(layer, min(256, size))))
    hurt, decay = layers
    decay[hurt[:, :, 3] > 0, 3] = 0
    output.update(packed=pixels(shrink(canvas[:, :, 3:6], small)), normal=norm, hurt=hurt, decay=decay)
    save_textures(tex, output)
    read_top = 'console.log((await import(process.argv[1])).default.materials.body.tops?.normal ?? 0)'
    top = subprocess.check_output(['bun', '-e', read_top, str(folder / 'asset.ts')], text=True)
    normal_steps(tex, int(top) or None)
    print(f'Atlas coverage {valid.mean():.2%}. Nearest fallback {high.missed / high.sampled:.2%}.', flush=True)


def dye_textures(folder, colour, votes, support, paint):
    neutral, optical = part_masks(folder / 'tex', votes, support, paint['neutralTop'], paint['opticalTop'], paint['dyeStrengths'])
    masks = np.dstack([neutral, optical]).astype('f4') / 255
    base = neutral_base(colour, masks, reference_colours(folder))
    return dict(base=base, mask=neutral, mask2=optical)


def save_textures(tex, maps):
    for role, rgb in maps.items():
        path = tex / f'body_{role}.png'
        temp = path.with_suffix('.tmp.png')
        Image.fromarray(rgb).save(temp, compress_level=5)
        temp.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--quality', choices=['preview', 'final'], default='preview')
    parser.add_argument('--paint-only', action='store_true', help='Rebake part masks and their neutral base from the scan')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    args = parser.parse_args()
    start = time.monotonic()
    folder = HERE.parent / args.species
    plan = json.loads((folder / 'landmarks.json').read_text())
    source = read_glb(args.scan_dir / plan['source'])
    low = folder / 'low0.npz'
    parsed = np.load(low)
    high = High(np.load(args.scratch / 'high.npz'), source, json.loads((folder / 'paint.json').read_text()), 'flank' in parsed)
    frames = args.scratch / 'frames.npz'
    subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
                    '--python', str(HERE / 'bake_frames.py'), '--', str(low), str(frames)], check=True)
    bake(folder, high, parsed, np.load(frames), args.quality, args.scratch, paint_only=args.paint_only)
    print(f'{args.quality} bake: {time.monotonic() - start:.1f} s', flush=True)


if __name__ == '__main__':
    main()
