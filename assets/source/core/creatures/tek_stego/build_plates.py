"""Rebuild the unrigged high surface and preserve its source face correspondence."""

import argparse
import hashlib
import json
import sys
import tempfile
from pathlib import Path

from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
import numpy as np
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
from source import read_glb
from plate_cuts import cross2, isolate, split_surface
from plate_glb import write_glb
from plate_regions import BODY, METAL, plate_regions
from plate_socket import MotionFeet, make_skirt, trim_casting
from plate_back import repair_back


def unit(v):
    return v / np.maximum(1.e-20, np.linalg.norm(v, axis=-1, keepdims=True))


def compact(attributes, faces, face_source, face_region, plate=-1, crest=False):
    ids, tri = np.unique(faces, return_inverse=True)
    return dict(points=attributes[ids, :3], normals=attributes[ids, 3:6], uv=attributes[ids, 6:],
                tri=tri.reshape(-1, 3).astype('i4'), face_plate=np.full(len(faces), plate, 'i2'),
                face_source=np.broadcast_to(face_source, len(faces)).astype('i4'),
                face_region=np.broadcast_to(face_region, len(faces)).astype('u1'),
                face_crest=np.broadcast_to(crest, len(faces)).copy())


def join(meshes):
    result = {}
    for key in meshes[0]:
        if key != 'tri':
            result[key] = np.concatenate([m[key] for m in meshes])
    offsets = np.cumsum([0] + [len(m['points']) for m in meshes[:-1]], dtype='i4')
    result['tri'] = np.vstack([m['tri'] + n for m, n in zip(meshes, offsets)])
    return result


def orient(mesh, axes, scale):
    mesh['points'] = (mesh['points'] @ axes.T * scale).astype('f4')
    mesh['normals'] = (mesh['normals'] @ axes.T).astype('f4')
    return mesh


class DorsalSurface:
    def __init__(self, mesh):
        self.scene = EmbreeScene()
        self.surface = TriangleMesh(self.scene, mesh['points'], mesh['tri'])
        self.low = mesh['points'].min(0) - 1
        self.high = mesh['points'].max(0) + 1

    def boundary(self, points, axis, sign, allow_miss=False):
        start = np.array(points, dtype='f4')
        start[:, axis] = self.low[axis] if sign > 0 else self.high[axis]
        rays = np.zeros_like(start)
        rays[:, axis] = sign
        hits = self.scene.run(start, rays, output=1)
        missing = hits['primID'] < 0
        if missing.any() and not allow_miss:
            raise ValueError('A socket measurement missed the armour')
        position = start[:, axis] + sign * hits['tfar']
        position[missing] = np.inf
        return position

    def height(self, points, allow_miss=False):
        return self.boundary(points, 1, -1, allow_miss)

    def socket_normal(self, base, radii):
        # Fit the bearing surface across the footprint so a single shingle lip cannot set the lean.
        t = np.linspace(-1, 1, 21)
        x, z = np.meshgrid(t, t)
        disk = x*x + z*z <= 1
        offset = np.column_stack([x[disk], z[disk]]) * radii
        probes = np.tile(base, (len(offset), 1))
        probes[:, [0, 2]] += offset
        y = self.height(probes, allow_miss=True)
        keep = np.isfinite(y)
        if keep.sum() < len(probes) * .8:
            raise ValueError('The plate joint needs a wider armour bearing surface')
        g = np.column_stack([offset[keep], np.ones(keep.sum())])
        y = y[keep].astype('f8')
        coef = np.linalg.lstsq(g, y, rcond=None)[0]
        for _ in range(6):
            residual = abs(g @ coef - y)
            weight = 1 / np.maximum(1, residual / max(.002, 1.5 * np.median(residual)))
            coef = np.linalg.lstsq(g * weight[:, None], y * weight, rcond=None)[0]
        return unit(np.array([-coef[0], 1., -coef[1]]))

    def widths(self, plan):
        bases = np.array([p['base'] for p in plan['plates']])
        sections = bases.copy()
        sections[:, 0] = -plan['rawSymmetryZ'] * plan['metresPerUnit']
        high, low = self.height(sections), self.boundary(sections, 1, 1)
        sections[:, 1] = high - .35*(high - low)
        width = self.boundary(sections, 0, -1) - self.boundary(sections, 0, 1)
        offset = np.abs(bases[:,0]-sections[:,0])
        return [dict(bone=t['bone'], widthM=rounded(w), offsetM=rounded(d),
                     fractionOfHalfWidth=rounded(2*d/w))
                for t,w,d in zip(plan['plates'],width,offset)]


def plate_frame(mesh, rim, cap):
    points = mesh['points'].astype('f8')
    triangles = points[mesh['tri']]
    vertices = rim[cap]
    areas = np.linalg.norm(np.cross(vertices[:, 1]-vertices[:, 0], vertices[:, 2]-vertices[:, 0]), axis=1)
    centre = np.average(vertices.mean(1), axis=0, weights=areas)
    _, _, axes = np.linalg.svd(rim - centre, full_matrices=False)
    up = axes[-1] * np.sign(axes[-1, 1])
    along = axes[0] * np.sign(axes[0, 2])
    lateral = np.cross(up, along)
    height = (points - centre) @ up
    crown_faces = np.flatnonzero(height[mesh['tri']].mean(1) >= .9 * height.max())
    crown = triangles[crown_faces]
    weights = np.linalg.norm(np.cross(crown[:, 1]-crown[:, 0], crown[:, 2]-crown[:, 0]), axis=1)
    tip = np.average(crown.mean(1), axis=0, weights=weights)
    basis = np.column_stack([lateral, unit(tip-centre), along])
    ends = []
    for edge in (rim[:, 2].min(), rim[:, 2].max()):
        near = abs(rim[:, 2] - edge) < .05 * np.ptp(rim[:, 2])
        ends.append(rim[near].mean(0))
    face_normal = np.linalg.eigh(np.cov(points.T))[1][:, 0]
    measures = dict(baseLineM=np.round(ends, 5).tolist(),
                    heightAboveCutM=rounded(height.max() / up[1]),
                    lengthM=rounded(np.ptp(points[:, 2])),
                    thicknessM=rounded(np.ptp(points @ face_normal)),
                    baseLengthM=rounded(np.linalg.norm(ends[1]-ends[0])))
    return basis, centre, crown_faces, weights, measures


def place_casting(src, rim, cap, target, roof):
    basis, centre, crown_faces, weights, _ = plate_frame(src, rim, cap)
    base = np.asarray(target['base'], 'f8')
    size = np.array(target['scale'], 'f8')
    if target['mirror']:
        size[0] *= -1
    normal = roof.socket_normal(base, target['normalRadius'])
    lateral = unit(np.array([1., 0, 0]) - normal[0] * normal)
    outward = lateral if target['side'] == 'left' else -lateral
    angle = np.deg2rad(target['lean'])
    blade = normal * np.cos(angle) + outward * np.sin(angle)
    forward = np.cross(lateral, normal)
    yaw = Rotation.from_rotvec(normal * np.deg2rad(target['turn']))
    # The rim follows the armour and the crown stands over it, including on swept donors.
    target_frame = np.column_stack([yaw.apply(lateral), blade, yaw.apply(forward)])
    linear = target_frame @ np.diag(size) @ np.linalg.inv(basis)
    points = ((src['points'] - centre) @ linear.T + base).astype('f4')
    top = ((rim - centre) @ linear.T + base).astype('f4')
    landmark = (src['tri'][crown_faces], weights)
    return points, top, linear, landmark


def measure_axis(points, landmark, base, normal, side):
    faces, weights = landmark
    crown = np.average(points[faces].astype('f8').mean(1), axis=0, weights=weights)
    axis = unit(crown - base)
    lean = np.rad2deg(np.arctan2(np.linalg.norm(np.cross(normal, axis)), np.dot(normal, axis)))
    lateral = unit(np.array([1., 0, 0]) - normal[0]*normal)
    outward = np.dot(axis, lateral if side == 'left' else -lateral)
    if not 8 - 1e-4 <= lean <= 15 + 1e-4 or outward < np.sin(np.deg2rad(8))-1e-5:
        raise ValueError(f'The finished plate leans {lean:.2f} degrees with outward component {outward:.4f}')
    return dict(normal=normal.round(7).tolist(), crownM=crown.round(7).tolist(),
                axis=axis.round(7).tolist(), measuredLeanDegrees=round(float(lean), 4))


def pad_geometry(ring, foot):
    xz = ring[:, [0, 2]].astype('f8')
    centre = (xz.min(0) + xz.max(0)) / 2
    slope = np.linalg.lstsq(np.column_stack([xz-centre, np.ones(len(xz))]), ring[:, 1], rcond=None)[0][:2]
    anchor = np.asarray(foot['centre'])
    offset = (xz - centre) * foot['taper']
    return np.column_stack([anchor[0]+offset[:, 0], anchor[1]+offset@slope, anchor[2]+offset[:, 1]]).astype('f4')


def record_pad(ring, bottom):
    xz = bottom[:, [0, 2]].astype('f8')
    centre = (xz.min(0) + xz.max(0)) / 2
    grade = np.linalg.lstsq(np.column_stack([xz-centre, np.ones(len(xz))]), bottom[:, 1], rcond=None)[0]
    size = np.ptp(ring[:, [0, 2]].astype('f8'), axis=0)
    taper = np.mean(np.ptp(xz, axis=0) / size)
    foot = dict(taper=round(float(taper), 5), centre=np.round([centre[0], grade[2], centre[1]], 7).tolist())
    if np.max(abs(pad_geometry(ring, foot)-bottom)) > .000002:
        raise ValueError('A fitted pad no longer matches its stored taper and centre')
    return foot


def plan_text(plan):
    def entry(key, value):
        if key in ('cuts', 'plates'):
            encoded = '[\n    '+',\n    '.join(json.dumps(row) for row in value)+'\n  ]'
        else:
            encoded = json.dumps(value)
        return '  '+json.dumps(key)+': '+encoded
    return '{\n'+',\n'.join(entry(k, v) for k, v in plan.items())+'\n}\n'


def transplant(src, rim, cap, target, roof, feet, index):
    points, top, linear, landmark = place_casting(src, rim, cap, target, roof)
    if feet is not None:
        target['foot'] = record_pad(top, feet.floor(index, top, cap))
    bottom = pad_geometry(top, target['foot'])
    trimmed = trim_casting(np.vstack([points, top]), top, cap, bottom)
    points, top = np.split(trimmed, [len(points)])
    normals = unit(src['normals'] @ np.linalg.inv(linear)).astype('f4')
    tri = src['tri'][:, ::-1].copy() if target['mirror'] else src['tri']
    # The underside uses the exact same transformed contour as the shell.
    closed = dict(points=points, normals=normals, uv=src['uv'], tri=tri,
                  face_source=src['face_source'], face_region=src['face_region'],
                  face_plate=np.full(len(tri), index, 'i2'), face_crest=np.zeros(len(tri), bool))
    under = cap[:, ::-1] if target['mirror'] else cap
    skirt = make_skirt(closed, src['points'], rim, top, bottom, cap, index)
    corners = bottom[under]
    area_normal = np.cross(corners[:,1]-corners[:,0], corners[:,2]-corners[:,0])
    lower_normals = np.zeros_like(bottom)
    for vertices in under.T:
        np.add.at(lower_normals, vertices, area_normal)
    metal = src['tri'][src['face_region'] == METAL]
    charts = src['uv'][metal]
    chart = charts[np.argmax(abs(cross2(charts[:,1]-charts[:,0], charts[:,2]-charts[:,0])))]
    footprint = bottom[:, [0, 2]]
    relative = (footprint - footprint.min(0)) / np.ptp(footprint, axis=0)
    lower_uv = chart[0] + (.05 + .4*relative) @ (chart[1:] - chart[0])
    shell = np.column_stack([bottom, unit(lower_normals), lower_uv]).astype('f4')
    base = np.array(target['base'])
    measurement = measure_axis(points, landmark, base, roof.socket_normal(base, target['normalRadius']), target['side'])
    return join([closed, skirt, compact(shell, under, -1, METAL, index)]), measurement


def area(mesh):
    p, f = mesh['points'], mesh['tri']
    a, b, c = p[f].transpose(1, 0, 2)
    return np.linalg.norm(np.cross(b-a, c-a), axis=1).astype('f8') * .5


def chart_density(mesh, faces):
    corners = mesh['tri'][faces]
    a, b, c = mesh['points'][corners].astype('f8').transpose(1, 0, 2)
    u, v, w = mesh['uv'][corners].astype('f8').transpose(1, 0, 2)
    return np.sqrt(abs(cross2(v-u, w-u)) / np.maximum(1.e-30, np.linalg.norm(np.cross(b-a, c-a), axis=1)))


def inspect_armour(scan, body, midline):
    roof = DorsalSurface(body)
    samples = {}
    # Compare visible repaired triangles with their own original UV charts, including clipped triangles.
    for name, (lo, hi) in [('neck', (.28, .39)), ('tail', (-.433, -.32))]:
        x, z = np.meshgrid(np.linspace(lo, hi, 300), np.linspace(midline-.015, midline+.015, 120))
        origin = np.column_stack([x.ravel(), np.full(x.size, roof.high[1]), z.ravel()]).astype('f4')
        rays = np.zeros_like(origin)
        rays[:, 1] = -1
        hits = roof.scene.run(origin, rays)
        visible = hits[hits >= 0]
        donors = body['face_source'][visible]
        known = donors >= 0
        reference = chart_density(scan, donors[known])
        repaired = chart_density(body, visible[known])
        valid = reference > 1.e-8
        ratio = repaired[valid] / reference[valid]
        samples[name] = dict(rawX=[lo, hi], rawHalfWidth=.015, visibleSamples=len(visible),
                             donorChartFraction=rounded(known.mean()), medianRelativeTexelDensity=rounded(np.median(ratio)),
                             fifthPercentileRelativeTexelDensity=rounded(np.percentile(ratio, 5)))
    return samples


def exposed_area(mesh, areas):
    # An exiting first hit puts the sample inside the other closed shell.
    part = mesh['face_plate'] >= 0
    shell = []
    for select in (~part, part):
        scene = EmbreeScene()
        geometry = TriangleMesh(scene, mesh['points'], mesh['tri'][select])
        shell.append((scene, geometry))
    direction = unit(np.array([.713, .593, .374], 'f4'))
    samples = np.array([[1/3,1/3,1/3], [2/3,1/6,1/6], [1/6,2/3,1/6], [1/6,1/6,2/3]], 'f4')
    outside_area = []
    for select, (scene, _) in zip((part, ~part), shell):
        outside = 0.
        faces = np.flatnonzero(select)
        for start in range(0, len(faces), 16384):
            ids = faces[start:start+16384]
            points = samples @ mesh['points'][mesh['tri'][ids]]
            origin = np.ascontiguousarray(points.reshape(-1,3))
            rays = np.broadcast_to(direction, origin.shape).copy()
            hits = scene.run(origin, rays, output=1)
            inside = (hits['primID'] >= 0) & ((hits['Ng'] @ direction) > 0)
            outside += areas[ids] @ (~inside.reshape(-1,4)).mean(axis=1)
        outside_area.append(outside)
    plates, back = outside_area
    return dict(exposedPlateAreaM2=rounded(plates), exposedUnionAreaM2=rounded(plates+back),
                exposedPlateFraction=rounded(plates/(plates+back)), samplesPerTriangle=len(samples))


def check_shell(mesh):
    # UV islands duplicate vertices. After positional welding, each edge must have one mate.
    _, weld = np.unique(mesh['points'], axis=0, return_inverse=True)
    t = weld[mesh['tri']].astype('i8')
    a, b = t.ravel(), np.roll(t, -1, axis=1).ravel()
    edges = (np.minimum(a,b) << 32) | np.maximum(a,b)
    order = edges.argsort()
    pairs = edges[order].reshape(-1, 2)
    signs = (a < b)[order].reshape(-1, 2)
    if ((pairs[:,0] != pairs[:,1]).any() or (pairs[1:,0] == pairs[:-1,1]).any()
            or (signs[:,0] == signs[:,1]).any()):
        raise ValueError('The high surface has an open, reversed or nonmanifold edge')


def check_spikes(scan, body, axes, scale):
    # The mask covers the entire tail from behind the last plate to the tip and all four spikes.
    ids = np.flatnonzero(scan['points'][scan['tri'], 0].max(axis=1) < -.45)
    keep = np.isin(body['face_source'], ids)
    order = body['face_source'][keep]
    if not np.array_equal(np.sort(order), ids):
        raise ValueError('The tail spike triangles changed')
    before, after = scan['tri'][order], body['tri'][keep]
    for key, expected in [('points', (scan['points'] @ axes.T * scale).astype('f4')),
                          ('normals', (scan['normals'] @ axes.T).astype('f4')), ('uv', scan['uv'])]:
        if not np.array_equal(expected[before], body[key][after]):
            raise ValueError(f'The tail spike {key} changed')
    return len(ids)


def rounded(value):
    return round(float(value), 6)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scan', type=Path)
    parser.add_argument('--out', type=Path, default=Path('var/tek-stego-plates'))
    parser.add_argument('--pack', type=Path, default=HERE.parent/'stego'/'stego.snpk')
    parser.add_argument('--solve-feet', type=Path, metavar='OUTPUT_PLAN',
                        help='Recompute the concealed pads from the native clips and write the resulting plan.')
    parser.add_argument('--plan', type=Path, default=HERE/'plates.json')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    plan_bytes = args.plan.read_bytes()
    plan = json.loads(plan_bytes)
    with args.scan.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != plan['sha256']:
            raise ValueError('Unexpected scan digest')
    if args.solve_feet:
        with args.pack.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != plan['motionPackSha256']:
                raise ValueError('The native motion pack differs from the plate plan')
    scan = read_glb(args.scan)
    axes, scale = np.array(plan['axes'], 'f4'), plan['metresPerUnit']
    names = [p['bone'] for p in plan['plates']]
    sides = [p['side'] for p in plan['plates']]
    if (names != [f'plate_{i:02d}' for i in range(16)] or set(sides) != {'left', 'right'}
            or any(a == b for a,b in zip(sides,sides[1:]))):
        raise ValueError('Expected sixteen named plate joints in alternating rows')
    if not args.solve_feet:
        for target in plan['plates']:
            taper = target.get('foot', {}).get('taper', 0)
            if not plan['minimumFootTaper'] <= taper <= 1:
                raise ValueError(f"{target['bone']} needs a solved foot in the permitted size range")
    owner, cuts = isolate(scan, plan['cuts'])
    regions = plate_regions(scan, owner)
    attr, body, source, pieces, edges = split_surface(scan, cuts, owner)
    originals = [orient(compact(attr, tri, ids, regions[ids], i), axes, scale)
                 for i, (tri, ids) in enumerate(pieces)]
    undisturbed = orient(compact(attr, body, source, BODY), axes, scale)
    initial = join([undisturbed, *originals])
    repaired = repair_back(scan, attr, body, source, edges, plan)
    armour_charts = inspect_armour(scan, repaired, plan['rawSymmetryZ'])
    repaired = orient(repaired, axes, scale)
    repaired['face_plate'] = np.full(len(repaired['tri']), -1, 'i2')
    repaired['face_region'] = np.full(len(repaired['tri']), BODY, 'u1')
    roof = DorsalSurface(repaired)
    inventory = []
    rims = [(rim @ axes.T * scale).astype('f8') for rim, _ in edges]
    for i, (mesh, rim) in enumerate(zip(originals, rims)):
        *_, measures = plate_frame(mesh, rim, edges[i][1])
        counts = dict(zip(*np.unique(mesh['face_region'], return_counts=True)))
        inventory.append(dict(id=i, **measures, areaM2=rounded(area(mesh).sum()), originalTrianglesTouched=int(np.sum(owner==i)),
                              frame=int(counts.get(0,0)), pane=int(counts.get(3,0)), glow=int(counts.get(4,0))))
    additions, measurements = [], []
    with tempfile.TemporaryDirectory() as scratch:
        feet = MotionFeet(repaired, plan, args.pack, scratch) if args.solve_feet else None
        for i, target in enumerate(plan['plates']):
            src = target['source']
            base = np.array(target['base'])
            actual = float(roof.height(base[None])[0]) - plan['seatDepth']
            if abs(actual-base[1]) > .001:
                raise ValueError(f"{target['bone']} joint Y should be {actual:.6f} metres")
            plate, measurement = transplant(originals[src], rims[src], edges[src][1], target, roof, feet, i)
            additions.append(plate)
            measurements.append(dict(bone=target['bone'], **measurement))
    for shell in [repaired, *additions]:
        check_shell(shell)
    spike_faces = check_spikes(scan, repaired, axes, scale)
    if args.solve_feet:
        plan_bytes = plan_text(plan).encode('utf-8')
    result = join([repaired, *additions])
    report = dict(sourceSha256=plan['sha256'], planSha256=hashlib.sha256(plan_bytes).hexdigest(),
                  rawTriangles=len(scan['tri']),
                  correctedTriangles=len(result['tri']), addedTriangles=len(result['tri'])-len(scan['tri']),
                  unmodifiedTailTriangles=spike_faces, closedShells=1+len(additions), sources=inventory)
    for name, mesh in [('source', initial), ('corrected', result)]:
        a = area(mesh)
        is_plate = mesh['face_plate'] >= 0
        report[name] = dict(areaM2=rounded(a.sum()), plateAreaM2=rounded(a[is_plate].sum()),
                            plateAreaFraction=rounded(a[is_plate].sum()/a.sum()),
                            plateTriangles=int(is_plate.sum()),
                            donorAreaM2=rounded(a[is_plate & (mesh['face_source'] >= 0)].sum()),
                            socketAreaM2=rounded(a[is_plate & (mesh['face_source'] < 0)].sum()))
    report['motionPackSha256'] = plan['motionPackSha256']
    report['armourCharts'] = armour_charts
    report['orientation'] = measurements
    report['sections'] = roof.widths(plan)
    report['widthMeasurement'] = 'Cross-body width 35% down from the dorsal midline to the belly at the joint station.'
    report['corrected'].update(exposed_area(result, area(result)))
    with tempfile.TemporaryDirectory(dir=args.out) as folder:
        stage = Path(folder)
        np.savez(stage/'source.npz', **initial)
        np.savez(stage/'corrected.npz', **result)
        write_glb(stage/'tek_stego_plates.glb', result, scan['images'])
        (stage/'surface.json').write_text(json.dumps(report, indent=2)+'\n')
        for name in ('source.npz', 'corrected.npz', 'tek_stego_plates.glb', 'surface.json'):
            (stage/name).replace(args.out/name)
    if args.solve_feet:
        with tempfile.NamedTemporaryFile(dir=args.solve_feet.parent, delete=False) as output:
            output.write(plan_bytes)
        Path(output.name).replace(args.solve_feet)
    print(json.dumps({k:v for k,v in report.items() if k not in ('sources','sections','orientation','widthMeasurement')}, indent=2))


if __name__ == '__main__':
    main()
