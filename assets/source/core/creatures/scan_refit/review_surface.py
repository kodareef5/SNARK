"""Compare the fitted high surface with its low mesh in the packed review poses."""
import argparse
import csv
import itertools
import json
from pathlib import Path

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import binary_fill_holes, distance_transform_edt, label
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import min_weight_full_bipartite_matching
from scipy.spatial import cKDTree


def unit(v):
    return v / np.maximum(1e-20, np.linalg.norm(v, axis=-1, keepdims=True))


def posed(points, joints, weights, pose):
    out = np.empty_like(points)
    for start in range(0, len(points), 32768):
        sl = slice(start, start + 32768)
        blend = np.einsum('nk,nkij->nij', weights[sl], pose[joints[sl]])
        out[sl] = np.einsum('nij,nj->ni', blend[:, :, :3], points[sl]) + blend[:, :, 3]
    return out


def source_faces(archive, packed, uv):
    source = archive['points'][archive['tri']]
    source_uv = archive['uv'].copy()
    source_uv[:, :, 1] = 1-source_uv[:, :, 1]
    _, candidates = cKDTree(source.mean(1)).query(packed.mean(1), k=min(12, len(source)))
    if candidates.ndim == 1:
        candidates = candidates[:, None]
    near, charts = source[candidates], source_uv[candidates]
    metric = np.full(candidates.shape, np.inf)
    position_error = metric.copy()
    for order in itertools.permutations(range(3)):
        gap = np.linalg.norm(near[:, :, order] - packed[:, None], axis=3).max(2)
        texel = np.linalg.norm(charts[:, :, order] - uv[:, None], axis=3).max(2)
        score = gap + .01*texel
        position_error = np.where(score < metric, gap, position_error)
        metric = np.minimum(metric, score)
    rows = np.broadcast_to(np.arange(len(packed))[:, None], candidates.shape)
    costs = csr_matrix(((metric + 1e-12).ravel(), (rows.ravel(), candidates.ravel())),
                       shape=(len(packed), len(source)))
    rows, faces = min_weight_full_bipartite_matching(costs)
    chosen = (candidates[rows] == faces[:, None]).argmax(1)
    if position_error[rows, chosen].max() > .001:
        raise ValueError('Packed vertices differ from the corresponding source triangle by more than a millimetre')
    return faces


class Surface:
    def __init__(self, path, matrices, source=None):
        if path.is_dir():
            def read(name, dtype, cols):
                return np.fromfile(path / name, dtype).reshape(-1, cols)
            rest = read('rest.f32', 'f4', 3)
            joints, weights = read('joints.u8', 'u1', 4), read('weights.f32', 'f4', 4)
            self.tri = read('tri.u32', 'u4', 3).astype('i4')
            self.ids = np.arange(len(self.tri))
            if source:
                with np.load(source) as low:
                    self.ids = source_faces(low, rest[self.tri], read('uv.f32', 'f4', 2)[self.tri])
                    n = len(low['tri'])
                    self.core = self.ids >= int(low.get('joint_skin_start', n))
                    self.cap = (self.ids >= int(low.get('exterior_count', n))) & ~self.core
            else:
                self.cap = np.zeros(len(self.ids), bool)
                self.core = np.zeros(len(self.ids), bool)
        else:
            with np.load(path) as data:
                rest, self.tri, joints, weights = (data[k] for k in ('points','tri','joints','weights'))
                self.ids = np.arange(len(self.tri))
                self.core = self.ids >= int(data.get('joint_skin_start', len(self.tri)))
                self.cap = (self.ids >= int(data.get('exterior_count', len(self.tri)))) & ~self.core
        self.points = posed(rest, joints, weights, matrices)
        self.bones = joints[np.arange(len(rest)), weights.argmax(1)][self.tri[:, 0]]
        self.scene = EmbreeScene()
        self.geometry = TriangleMesh(self.scene, self.points, self.tri)

    def shoot(self, eye, directions):
        return self.scene.run(np.broadcast_to(eye, directions.shape).copy(), directions, output=1)


def camera(shot, fov, width, height):
    around, above = np.radians([shot['around'], shot['above']])
    back = np.array([np.sin(around)*np.cos(above), np.sin(above), np.cos(around)*np.cos(above)])
    right = unit(np.cross([0, 1, 0], back))
    up = np.cross(back, right)
    eye = np.array(shot['centre']) + back*shot['distance']
    y, x = np.indices((height, width), 'f4')
    rays = -back + 2*np.tan(fov/2)/height * ((x-width/2+.5)[:, :, None]*right - (y-height/2+.5)[:, :, None]*up)
    return eye.astype('f4'), unit(rays.reshape(-1, 3)).astype('f4'), unit(.6*back-.35*right+.8*up)


def render(surface, eye, rays, light, shape, path):
    hit = surface.shoot(eye, rays)
    seen = hit['primID'] >= 0
    # The shared matte material shows geometric creases without the two renderers' different finishes.
    normals = unit(hit['Ng'][seen])
    intensity = np.clip(.30 + .70*np.maximum(0, normals @ light), 0, 1)
    rgb = np.full((len(seen), 3), [214, 219, 221], 'u1')
    rgb[seen] = np.outer(intensity, [204, 202, 198]).astype('u1')
    Image.fromarray(rgb.reshape(*shape, 3)).save(path)
    return seen.reshape(shape), hit['primID'].reshape(shape), hit['tfar'].reshape(shape)


def inspect(high, low, shot, plan, names, out, width, height, body_box):
    eye, rays, light = camera(shot, plan['fovY'], width, height)
    shape = height, width
    name = shot['name']
    high_mask, hi, hd = render(high, eye, rays, light, shape, out / (name + '-high.png'))
    low_mask, li, ld = render(low, eye, rays, light, shape, out / (name + '-low.png'))
    added, missing = low_mask & ~high_mask, high_mask & ~low_mask
    overlap = high_mask & low_mask
    cap = low_mask & low.cap[li]
    core = low_mask & low.core[li]
    high_open = binary_fill_holes(high_mask) & ~high_mask
    low_open = binary_fill_holes(low_mask) & ~low_mask
    # An enclosed gap between legs can change by a contour pixel without becoming a hole in the skin.
    hole_labels, count = label(low_open)
    holes = np.zeros(shape, bool)
    for i in range(1, count+1):
        opening = hole_labels == i
        if not np.any(opening & high_open):
            holes |= opening & high_mask
    gap_contour = low_open & high_mask & ~holes
    hole_bones, hole_counts = np.unique(high.bones[hi[holes]], return_counts=True)
    error = np.abs(ld[overlap] - hd[overlap])
    mismatch = np.zeros(shape, bool)
    mismatch[overlap] = error > .02
    owner, counts = np.unique(high.bones[hi[mismatch]], return_counts=True)
    worst = {names[owner[i]]: int(counts[i]) for i in counts.argsort()[::-1][:6]}
    visible_bones = high.bones[hi[overlap]]
    region_depth = {}
    for b in np.unique(visible_bones):
        depths = error[visible_bones == b]
        if len(depths) >= 100:
            region_depth[names[b]] = round(float(np.percentile(depths, 95))*1000, 2)
    diff = np.full((*shape, 3), 220, 'u1')
    diff[overlap] = (57, 65, 67)
    diff[missing] = (220, 105, 10)
    diff[added] = (15, 133, 196)
    diff[holes] = (235, 0, 56)
    Image.fromarray(diff).save(out / (name + '-difference.png'))
    metrics = dict(highPixels=int(high_mask.sum()), missingPixels=int(missing.sum()), addedPixels=int(added.sum()),
                symmetricPercent=round(100*(added | missing).sum()/high_mask.sum(), 4),
                highEnclosedBackground=int(high_open.sum()), lowEnclosedBackground=int(low_open.sum()),
                holePixels=int(holes.sum()), sharedOpeningContourPixels=int(gap_contour.sum()),
                holesByHighBone={names[b]: int(n) for b, n in zip(hole_bones, hole_counts)},
                holeDepthIntoOutlinePixels=round(float(distance_transform_edt(high_mask)[holes].max()), 2) if holes.any() else 0.,
                visibleCapPixels=int(cap.sum()), visibleJointLinerPixels=int(core.sum()),
                depthMedianMM=round(float(np.median(error))*1000, 2),
                depthP95MM=round(float(np.percentile(error, 95))*1000, 2),
                depthOver20mm=int(mismatch.sum()), worstBonesOver20mm=worst,
                worstBoneP95MM=dict(sorted(region_depth.items(), key=lambda pair: -pair[1])[:6]))
    if name.endswith('profile'):
        left, top, right, bottom = body_box
        crop = np.s_[top:bottom, left:right]
        metrics['cropCapPixels'] = int(cap[crop].sum())
        metrics['cropJointLinerPixels'] = int(core[crop].sum())
        metrics['cropHolePixels'] = int(holes[crop].sum())
        both = overlap[crop]
        recession = ld[crop][both] - hd[crop][both]
        metrics['cropRecessOver20mm'] = int((recession > .020).sum())
        metrics['cropRecessOver100mm'] = int((recession > .100).sum())
        cap_map = np.asarray(Image.open(out / (name + '-low.png'))).copy()
        cap_map[cap] = [227, 94, 34]
        cap_map[core] = [34, 145, 185]
        Image.fromarray(cap_map).crop(body_box).save(out / (name + '-body-caps.png'))
    pixels = np.flatnonzero(low_mask)
    samples = (li[low_mask], eye + rays[pixels]*ld[low_mask, None], pixels, added[low_mask])
    return metrics, low_mask, cap, samples


def pose_slivers(high, low, names, out, visible, results):
    from review_slivers import check
    check(high, low, names, out, visible)
    views = json.loads((out / 'visible-slivers.json').read_text())
    for name, measurements in views.items():
        results[name]['visibleSlivers'] = measurements


def body_crop(out, poses, before, before_poses, shape, box, walk):
    width, height = (2*(b-a) for a, b in zip(box[:2], box[2:]))
    rows = [('Idle · fitted high', 'profile-high.png'), ('Idle · level 0', 'profile-low.png'),
            ('Idle · desktop BC', 'profile.rgba')]
    if walk and 'walk-profile' in json.loads((before / 'surface.json').read_text()):
        rows.extend([('Walk · fitted high', 'walk-profile-high.png'), ('Walk · level 0', 'walk-profile-low.png')])
    sheet = Image.new('RGB', (2*width+2, len(rows)*(height+36)), (24,31,33))
    pen = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=17)
    for col, (revision, surfaces, pack) in enumerate([('Before', before, before_poses), ('After', out, poses)]):
        for i, (material, file) in enumerate(rows):
            frame = (Image.frombytes('RGBA', shape, (pack / file).read_bytes()).convert('RGB')
                     if file.endswith('.rgba') else Image.open(surfaces / file))
            x, y = col*(width+2), i*(height+36)
            sheet.paste(frame.crop(box).resize((width,height), Image.Resampling.LANCZOS), (x,y+36))
            pen.text((x+12,y+8), f'{revision}   /   {material}   /   2×', fill='white', font=font)
    sheet.save(out / 'body-crop.jpg', quality=95, subsampling=0)


def approved_distances(approved, after):
    reference = dict(packSha256=json.loads((approved / 'review' / 'pack.json').read_text())['sha256'], poses={})
    for clip in ('idle', 'walk'):
        file = Path('walk/slivers.csv' if clip == 'walk' else 'slivers.csv')
        if not (after / file).exists():
            continue
        measurements = []
        for path in (approved / 'surface' / file, after / file):
            with path.open() as rows:
                measurements.append({int(r['source_face']): float(r['outside_mm']) for r in csv.DictReader(rows)})
        a, b = measurements
        common = a.keys() & b.keys()
        reference['poses'][clip] = dict(eligibleFaceChanges=len(a.keys() ^ b.keys()),
            over10mmFaceChanges=len({f for f in a if a[f] > 10} ^ {f for f in b if b[f] > 10}),
            maxDistanceChangeMM=max((abs(a[f]-b[f]) for f in common), default=0.))
    return reference


def comparison(before, after, before_pack, after_pack, width, height, approved=None):
    report = dict(resolution=[width, height],
                  silhouette='symmetric difference divided by high foreground area',
                  holes='4-connected enclosed low background over high skin, excluding shared openings',
                  distances='signed point-to-triangle distance in millimetres, positive outside by three ray parities',
                  slivers='edge at least 50 mm and at least ten times the shortest altitude',
                  visibleSlivers='face maxima cover a whole visible face; pixel distances use only the visible fragment')
    if approved:
        report['revisions'] = dict(before='historical pack in the body crop', after='final pack',
                                   approved='accepted geometry before the final material revision')
        report['approved'] = approved_distances(approved, after)
    with (after / 'sliver-distances.csv').open('w') as listing:
        writer = csv.writer(listing, lineterminator='\n')
        for label, path, pack in [('before', before, before_pack), ('after', after, after_pack)]:
            views = json.loads((path / 'surface.json').read_text())
            report[label] = dict(views=views, sliverPoses=[])
            if pack and (pack / 'pack.json').is_file():
                metadata = json.loads((pack / 'pack.json').read_text())
                report[label]['packSha256'] = metadata['sha256']
                if 'texturePngSha256' in metadata:
                    report[label]['texturePngSha256'] = metadata['texturePngSha256']
            for key, directory in [('profile', path), ('walk', path / 'walk')]:
                if key not in views or not (directory / 'slivers.csv').is_file():
                    continue
                clip, frame = views[key].get('clip', 'idle'), views[key].get('frame', 0)
                report[label]['sliverPoses'].append(dict(clip=clip, frame=frame,
                    **json.loads((directory / 'slivers.json').read_text())))
                with (directory / 'slivers.csv').open() as file:
                    rows = csv.reader(file)
                    header = next(rows)
                    if label == 'before' and key == 'profile':
                        writer.writerow(['revision', 'clip', 'frame'] + header)
                    writer.writerows([label, clip, frame] + row for row in rows)
    (after / 'surface-comparison.json').write_text(json.dumps(report, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--high', required=True, type=Path)
    parser.add_argument('--low', required=True, type=Path)
    parser.add_argument('--poses', required=True, type=Path)
    parser.add_argument('--source-low', type=Path, help='match packed faces to authored face IDs and end caps')
    parser.add_argument('--species', default='tek_trike')
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--slivers', action='store_true')
    parser.add_argument('--walk', action='store_true', help='also compare mid-stride skin and casting ends')
    parser.add_argument('--before', type=Path, help='baseline surface audit for the two-times profile crop')
    parser.add_argument('--before-poses', type=Path, help='baseline review directory containing the ModelView render')
    parser.add_argument('--approved', type=Path, help='approved run with review/pack.json and surface sliver tables')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    plan = json.loads((args.poses / 'shots.json').read_text())
    spec = json.loads((Path(__file__).resolve().parent.parent / args.species / 'review.json').read_text())
    body_box = tuple(spec['bodyCrop'])
    names = json.loads((args.poses / 'pack.json').read_text())['names']
    side, quarter = [next(s for s in plan['shots'] if s['name'] == name) for name in ('profile','quarter')]
    if 'auditViews' in spec:
        by_name = {shot['name']: shot for shot in plan['shots']}
        views = [by_name[name] for name in spec['auditViews']]
        if any(shot['matrices'] != side['matrices'] for shot in views):
            raise ValueError('Rest views must use one packed pose')
    else:
        views = [side, quarter, dict(side, above=spec['belowAngle'], name='below')]
    pose = np.array(side['matrices'], 'f4').reshape(-1, 3, 4)
    high, low = Surface(args.high, pose), Surface(args.low, pose, args.source_low)
    results, visible = {}, {}
    for shot in views:
        result, low_mask, cap, visible[shot['name']] = inspect(high, low, shot, plan, names, args.out,
                                                              plan['width'], plan['height'], body_box)
        rgba = args.low / (shot['name'] + '.rgba')
        if rgba.is_file():
            rgb = np.fromfile(rgba, 'u1').reshape(*low_mask.shape, 4)[:, :, :3]
            game_mask = (rgb != rgb[0,0]).any(-1)
            result['modelViewMaskDisagreementPixels'] = int((game_mask != low_mask).sum())
            if shot['name'] == 'profile':
                x, y, right, bottom = body_box
                luma = rgb[y:bottom, x:right] @ np.array([.2126,.7152,.0722])
                cap = cap[y:bottom, x:right]
                skin = low_mask[y:bottom, x:right] & ~cap
                result['cropDarkCapPixels'] = int((cap & (luma < 35)).sum())
                result['cropMedianCapLuma'] = round(float(np.median(luma[cap])), 2) if cap.any() else None
                result['cropMedianSkinLuma'] = round(float(np.median(luma[skin])), 2)
        results[shot['name']] = dict(clip=shot['clip'], frame=shot['frame'], **result)
        print(shot['name'], json.dumps(result), flush=True)
    if args.slivers:
        pose_slivers(high, low, names, args.out, visible, results)
    if args.walk:
        walk = next(s for s in plan['shots'] if s['name'] == 'walk')
        pose = np.array(walk['matrices'], 'f4').reshape(-1,3,4)
        moving_high, moving_low = Surface(args.high, pose), Surface(args.low, pose, args.source_low)
        visible = {}
        for shot in (walk, dict(side, name='walk-profile', clip=walk['clip'], frame=walk['frame'])):
            result, _, _, visible[shot['name']] = inspect(moving_high, moving_low, shot, plan, names, args.out,
                                                         plan['width'], plan['height'], body_box)
            results[shot['name']] = dict(clip=shot['clip'], frame=shot['frame'], **result)
            print(shot['name'], json.dumps(results[shot['name']]), flush=True)
        if args.slivers:
            walk_out = args.out / 'walk'
            walk_out.mkdir(exist_ok=True)
            pose_slivers(moving_high, moving_low, names, walk_out, visible, results)
    (args.out / 'surface.json').write_text(json.dumps(results, indent=2) + '\n')
    if args.before and args.before_poses:
        body_crop(args.out, args.poses, args.before, args.before_poses, (plan['width'], plan['height']), body_box, args.walk)
    if args.slivers and args.before:
        comparison(args.before, args.out, args.before_poses, args.low, plan['width'], plan['height'], args.approved)


if __name__ == '__main__':
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    main()
