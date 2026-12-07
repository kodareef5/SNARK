"""Build a landmark-length bind and move the registered scan into it."""

import argparse
import csv
import json
from pathlib import Path
import shutil
import sys

import numpy as np
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fit import bone_map, fit_high, matrices, placement, unit
from seat import Blanket, Tuck, penetration, rider_relief, round_trip, surface_samples


def leg(name):
    return name.startswith(('front_', 'back_')) and 'support' not in name


def skeleton(plan, rig, legs):
    names, parents = rig['names'], rig['parent']
    old = np.asarray(rig['rest']).reshape(-1, 3)
    scale, offset = placement(plan, rig)
    marks = {name: scale * np.asarray(xyz) + offset for name, xyz in plan['landmarks'].items()}
    segments = dict(plan['segments'])
    for name, (a, b, native_end) in plan['witnesses'].items():
        marks[name] = scale * np.asarray(a) + offset
        marks[name + '_end'] = scale * np.asarray(b) + offset
        segments[name] = [name, name + '_end', native_end]
    head = dict(marks)
    head.update(pelvis=head['body'], chest=head['body'])
    for side in ('l', 'r'):
        head['lid_' + side] = head['eye_' + side]
        for end in ('front', 'back'):
            head[f'{end}_pad_{side}'] = head[f'{end}_toes_{side}']

    pts = old.copy()
    ratios = np.ones(len(old))
    pose = np.empty((len(names), 4, 4))
    rows = []
    for i, name in enumerate(names):
        parent = parents[i]
        if parent >= 0:
            other = names[parent]
            vector = old[i] - old[parent]
            length = np.linalg.norm(vector)
            ratio = np.linalg.norm(head[name] - head[other]) / length if length > 1.e-7 else 1.
            if legs == 'native' and leg(name) and leg(other):
                ratio = 1.
            pts[i] = pts[parent] + ratio * vector
        h, t, end = segments[name]
        native_end = old[names.index(end)] if isinstance(end, str) else np.asarray(end)
        vector = native_end - old[i]
        native = np.linalg.norm(vector)
        scan = np.linalg.norm(marks[t] - marks[h])
        chosen = native if leg(name) and legs == 'native' else scan
        ratios[i] = chosen / native
        pose[i] = bone_map(pts[i], pts[i] + unit(vector) * chosen, marks[h], marks[t],
                           stretch=leg(name) and legs == 'native')
        rows.append(dict(bone=name, native=native, scan=scan, bind=chosen, ratio=chosen/scan))
    lengths = [r for r in rows if leg(r['bone']) and '_toes_' not in r['bone'] and '_pad_' not in r['bone']]
    leg_scale = sum(r['bind'] for r in lengths) / sum(r['native'] for r in lengths)
    bind = dict(names=names, heads=pts.round(8).tolist(), ratios=ratios.round(8).tolist(),
                lengths=[None if legs == 'native' and leg(r['bone']) else round(r['bind'], 8) for r in rows],
                legScale=leg_scale)
    return bind, rows, pose


def move_low(low, high, new_points, new_pose):
    points = low['points'].copy()
    normals = low['normals'].copy()
    tree = cKDTree(high['points'])
    known = high['points']
    for start in range(0, len(points), 1024):
        sl = slice(start, start + 1024)
        q, n = low['points'][sl], low['normals'][sl]
        dist, ids = tree.query(q, k=24)
        facing = np.einsum('ijk,ik->ij', high['normals'][ids], n)
        score = np.maximum(.015, facing) ** 2 / np.maximum(dist, .0015) ** 2
        share = score / score.sum(1, keepdims=True)
        keys = ids.ravel()
        joints, weights = high['joints'][keys], high['weights'][keys]
        old = matrices(high['pose'], joints, weights)[:, :, :3]
        new = matrices(new_pose, joints, weights)[:, :, :3]
        jac = np.linalg.solve(new, old).reshape(*ids.shape, 3, 3)
        # Transport the offset from the sculpt so bevels and recessed ends keep their depth.
        residual = np.einsum('nkij,nkj->nki', jac, q[:, None] - known[ids])
        points[sl] = np.einsum('nk,nki->ni', share, new_points[ids] + residual)
        jac = np.einsum('nk,nkij->nij', share, jac)
        normals[sl] = unit(np.linalg.solve(jac.transpose(0, 2, 1), n[:, :, None])[:, :, 0])
    return {**low, 'points': points, 'normals': normals, 'survey_points': low['points']}


def separate_packed_edges(low):
    p, faces = low['points'], low['tri']
    step = np.ptp(p, axis=0).astype(float) / 65534
    centre = (p.min(0).astype(float) + p.max(0)) * .5
    def quant(x):
        return np.floor((x - centre) / step + .5) * step
    def cross(x):
        return np.cross(x[:, 1] - x[:, 0], x[:, 2] - x[:, 0])
    edges = np.unique(np.sort(faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1), axis=0)
    grid = quant(p)
    collapsed = (grid[edges[:, 0]] == grid[edges[:, 1]]).all(axis=1)
    for a, b in edges[collapsed]:
        before = p[[a, b]].copy()
        patch = faces[np.isin(faces, [a, b]).any(axis=1)]
        outward = cross(p[patch])
        # Move the ends in their existing order by at most one quantization step.
        candidates = sorted(((amount * step[ax], ax) for ax in range(3) if abs(before[0, ax] - before[1, ax]) > 1.e-8
                             for amount in (.125, .25, .375, .5, .75, 1.)))
        for delta, ax in candidates:
            p[[a, b]] = before
            p[[a, b], ax] += np.sign(before[0, ax] - before[1, ax]) * delta * np.array([1, -1])
            if all((cross(x) * outward).sum(1).min() > 0 for x in (p[patch], quant(p[patch]))):
                break
        else:
            raise ValueError('A casting edge needs more room on the packed position grid')


def separate_components(low):
    from scipy.sparse.csgraph import connected_components
    from low import adjacency
    p = low['points']
    _, group = connected_components(adjacency(len(p), low['tri']), directed=False)
    for _ in range(3):
        step = np.ptp(p, axis=0).astype(float)/65534
        centre = (p.max(0).astype(float)+p.min(0))*.5

        def cells(x):
            return np.floor((x-centre)/step+.5).astype('i4')
        _, keys, count = np.unique(cells(p), axis=0, return_inverse=True, return_counts=True)
        pairs = np.flatnonzero(count > 1)
        changed = False
        for key in pairs:
            ids = np.flatnonzero(keys == key)
            groups = np.unique(group[ids])
            if len(groups) < 2 or not (cells(p[ids]) == cells(p[ids[0]])).all():
                continue
            # Identical bind locations on a hinge must decode to separate points for its two closed castings.
            selected = groups[np.argmin(np.bincount(group)[groups])]
            p[group == selected, 0] += 2.25*step[0]
            changed = True
        if not changed:
            break


def trial_surface(plan, pose, scratch, out):
    reference = scratch / 'proportions' / 'reference'
    with np.load(reference / 'high.npz') as file:
        old = dict(file)
    with np.load(reference / 'low0.npz') as file:
        template = dict(file)
    p, placed, n, _, _ = fit_high(old['scan'], old['scan_normals'], pose, old['joints'], old['weights'], {})
    low = move_low(template, old, p, pose)
    high = {**old, 'points': p, 'scan': placed, 'normals': n, 'pose': pose}
    spec = plan['blanket']
    saddle = np.fromfile(reference / plan['family'] / 'saddle.bin', 'f4').reshape(-1, 3)
    pad = Blanket(saddle, spec)
    def depth():
        return max(penetration(pad, high['points']), max(penetration(pad, q) for q in surface_samples(low)))
    before = depth()
    if before > -spec['clearance']:
        tuck = Tuck(pad, low, high, spec['clearance'])
        tuck.deform(high)
        tuck.deform(low)
    after = depth()
    if after > 0:
        raise ValueError(f'The blanket penetrates by {after:.4f} m')
    if 'bindRiderRelief' in plan:
        for mesh in (low, high):
            rider_relief(mesh, plan['bindRiderRelief'], 'bind_rider_relief')
    separate_packed_edges(low)
    error = round_trip(high)
    np.savez(out / 'high.npz', **high)
    np.savez_compressed(out / 'low0.npz', **low)
    print(f'Blanket depth {before:.4f} to {after:.4f} m. Round trip {error * 1000:.6f} mm.')


def surfaces(folder, plan, rig, bind, pose, scratch, source, out):
    from frill_fit import hold_outline
    from joint_skin import append_joint_skin
    from panel_chart import planar_panel
    from plate_ownership import finish_dorsal
    from reduce_surface import reduce_surface
    from standing_surface import close_castings, fit_standing, settle_assembly, standing_frame
    reference = scratch/'proportions'/'reference'
    with np.load(reference/'high.npz') as data:
        survey = dict(data)
    with np.load(reference/'low0.npz') as data:
        registered = dict(data)
    old_points, *_ = fit_high(survey['scan'], survey['scan_normals'], pose, survey['joints'], survey['weights'], {})
    seed = move_low(registered, survey, old_points, pose)
    assembly = standing_frame(plan, rig, bind, seed, reference)
    high = fit_standing(plan, rig, bind, pose, survey, source, assembly, reference, seed)
    config = json.loads((folder/'review.json').read_text())
    views = dict(config, width=880, height=580, fovY=.56)
    target = plan['castings']['assembly']['exteriorBudget']
    low = reduce_surface(high, target, assembly, views)
    previous = assembly
    assembly = settle_assembly(plan, rig, bind, low, assembly, reference)
    if np.abs(assembly-previous).max() > .0001:
        low = reduce_surface(high, target, assembly, views)
        assembly = settle_assembly(plan, rig, bind, low, assembly, reference)
    if 'dorsal' in plan['castings']:
        finish_dorsal(high, assembly, plan, source)
    high['assembly_pose'] = assembly
    low = close_castings(high, low, registered, survey, plan, assembly)
    hold_outline(high, low, plan.get('outlineWitnesses', []))
    low = append_joint_skin(low, high, assembly, plan, bind)
    separate_components(low)
    separate_packed_edges(low)
    for panel in plan.get('panelCharts', []):
        planar_panel(low, panel)
    if len(low['tri']) > plan['castings']['assembly']['closeBudget']:
        raise ValueError('The assembled castings exceed the close triangle budget')
    error = round_trip(high)
    np.savez(out/'high.npz', **high)
    np.savez_compressed(out/'low0.npz', **low)
    print(f"{len(low['tri'])} triangles. Round trip {1000*error:.6f} mm.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    parser.add_argument('--legs', choices=['scan', 'native'], help='build a trial in scratch')
    parser.add_argument('--bind-only', action='store_true')
    args = parser.parse_args()
    folder = HERE.parent / args.species
    plan = json.loads((folder / 'landmarks.json').read_text())
    rig = json.loads((args.scratch / 'proportions' / 'reference' / plan['family'] / 'rig.json').read_text())
    legs = args.legs or plan['legLengths']
    out = args.scratch / 'proportions' / legs
    out.mkdir(exist_ok=True, parents=True)
    bind, rows, pose = skeleton(plan, rig, legs)
    heads = ',\n    '.join(json.dumps(row) for row in bind['heads'])
    (out / 'bind.json').write_text(
        '{\n  "names": ' + json.dumps(bind['names']) + ',\n  "heads": [\n    ' + heads +
        '\n  ],\n  "ratios": ' + json.dumps(bind['ratios']) + ',\n  "lengths": ' + json.dumps(bind['lengths']) +
        ',\n  "legScale": ' + str(bind['legScale']) + '\n}\n')
    (out / 'lengths.json').write_text(json.dumps(rows, indent=2) + '\n')
    if not args.bind_only:
        if legs == 'native':
            trial_surface(plan, pose, args.scratch, out)
        else:
            surfaces(folder, plan, rig, bind, pose, args.scratch, args.scan_dir/plan['source'], out)
        if not args.legs:
            for name in ('bind.json', 'low0.npz'):
                shutil.copyfile(out / name, folder / name)
            shutil.copyfile(out / 'high.npz', args.scratch / 'high.npz')
            write_lengths(folder / 'ref' / 'review' / 'bone-lengths.csv', rows)


def write_lengths(path, rows):
    with path.open('w', newline='') as file:
        table = csv.writer(file, lineterminator='\n')
        table.writerow(['bone', 'native_segment_m', 'scan_segment_m', 'tek_segment_m',
                        'tek_over_scan', 'tek_over_native'])
        for r in rows:
            values = (r['native'], r['scan'], r['bind'], r['ratio'], r['bind'] / r['native'])
            table.writerow([r['bone'], *[f'{v:.6f}' for v in values]])


if __name__ == '__main__':
    main()
