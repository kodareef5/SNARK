"""Bake the measured standing posture and leg trajectories into a creature's own clip tracks."""

import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from scipy.optimize import brentq
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fit import placement
from retarget_legs import LegSolver, donor_surface, heads, low_surface


def forward(local, roots, rest, parents):
    frames = np.empty((*local.shape[:2], 3, 4))
    world = frames[..., :3]
    joints = np.empty((*local.shape[:2], 3))
    for j, parent in enumerate(parents):
        if parent < 0:
            world[:, j] = local[:, j]
            joints[:, j] = roots + rest[j]
        else:
            world[:, j] = world[:, parent] @ local[:, j]
            joints[:, j] = joints[:, parent] + world[:, parent] @ (rest[j] - rest[parent])
    frames[..., 3] = joints - np.einsum('fbij,bj->fbi', world, rest)
    return frames


def read_tracks(path, name, bones):
    quat = np.fromfile(path / (name + '.rot.f32'), '<f4').reshape(-1, 4)
    local = Rotation.from_quat(quat).as_matrix().reshape(-1, bones, 3, 3)
    return local, np.fromfile(path / (name + '.root.f32'), '<f4').reshape(-1, 3)


def write_tracks(path, name, frames, rest, parents):
    world = frames[..., :3]
    local = world.copy()
    local[:, 1:] = world[:, parents[1:]].swapaxes(-2, -1) @ world[:, 1:]
    quats = Rotation.from_matrix(local.reshape(-1, 3, 3)).as_quat().reshape(*local.shape[:2], 4)
    # Keep adjacent keys in the same hemisphere for the packer's component coding.
    sign = np.where(np.sum(quats[1:] * quats[:-1], axis=-1) < 0, -1., 1.)
    quats[1:] *= np.cumprod(sign, axis=0)[..., None]
    quats.astype('<f4').tofile(path / (name + '.rot.f32'))
    (heads(frames[:, :1], rest[:1])[:, 0] - rest[0]).astype('<f4').tofile(path / (name + '.root.f32'))


def native_view(bind, names):
    """The family's joints alone, in the family's order, for a bind that adds joints of its own."""
    at = [bind['names'].index(n) for n in names]
    view = dict(bind, names=list(names))
    for key in ('heads', 'lengths', 'ratios', 'standingHeads'):
        if key in bind:
            view[key] = [bind[key][k] for k in at]
    view['parent'] = [names.index(bind['names'][bind['parent'][k]]) if bind['parent'][k] >= 0 else -1 for k in at]
    view.pop('templates')
    return view


def widen(out, names, bind):
    """Rewrite every track in the species' own joint order. A plate takes its template's turns on its own parent; any
    other joint the family lacks holds its rest on its parent."""
    source = [names.index(bind['templates'].get(n, n)) for n in bind['names']]
    rigid = [n.startswith(('plate_', 'edge_plate_')) for n in bind['names']]
    still = [n not in names and not r for n, r in zip(bind['names'], rigid)]
    count = len(names)
    paths = sorted(out.rglob('*.rot.f32'))
    read = {path: np.fromfile(path, '<f4').reshape(-1, count, 4) for path in paths}
    for path, tracks in read.items():
        turns = read.get(out / 'donor' / path.name, tracks)
        rest = np.tile(np.array([0, 0, 0, 1], '<f4'), (len(tracks), 1))
        wide = np.stack([rest if h else turns[:, s] if r else tracks[:, s] for s, r, h in zip(source, rigid, still)], axis=1)
        wide.astype('<f4').tofile(path)


def pitch(vector):
    # Remove heading about Y before measuring the sagittal angle, including rearward bones.
    return np.arctan2(vector[1], np.copysign(np.hypot(vector[0], vector[2]), vector[2]))


def difference(a, b):
    return np.arctan2(np.sin(a-b), np.cos(a-b))


def measure_pack(folder, out, donor, plan, rig, rest):
    target = out / 'packed'
    target.mkdir(exist_ok=True)
    subprocess.run(['bun', str(HERE / 'native.ts'), folder.name, str(target), '--motion'], check=True)
    packed = json.loads((target / 'rig.json').read_text())
    names, parents = rig['names'], np.array(rig['parent'])
    packed_rest = np.asarray(packed['rest']).reshape(-1, 3)
    before = read_tracks(donor, 'idle', len(names))
    after = read_tracks(target, 'idle', len(names))
    def frame(tracks):
        return forward(tracks[0][:1], tracks[1][:1], packed_rest, parents)[0]
    old, new = frame(before), frame(after)
    marks = {k: np.asarray(v) for k, v in plan['landmarks'].items()}
    rear, front = plan['posture']['back']
    a, b = names.index(rear), names.index(front)
    old_heads, new_heads = [heads(f[None], packed_rest)[0] for f in (old, new)]
    samples = [('back', marks[front]-marks[rear], old_heads[b]-old_heads[a], new_heads[b]-new_heads[a])]
    for bone in [*necks(plan['posture']), plan['posture']['skull'], *plan['posture']['tail']]:
        i = names.index(bone)
        h, t, end = plan['segments'][bone]
        end = rest[names.index(end)] if isinstance(end, str) else np.asarray(end)
        axis = end-rest[i]
        samples.append((bone, marks[t]-marks[h], old[i, :, :3] @ axis, new[i, :, :3] @ axis))
    with (folder / 'ref/review/posture.csv').open('w', newline='') as stream:
        rows = csv.writer(stream, lineterminator='\n')
        rows.writerow(['segment', 'scan_pitch_deg', 'native_idle_pitch_deg', 'tek_idle_pitch_deg',
                       'scan_yaw_deg', 'native_idle_yaw_deg', 'tek_idle_yaw_deg'])
        for name, *vectors in samples:
            angles = [np.arctan2(v[1], np.hypot(v[0], v[2])) for v in vectors]
            angles += [np.arctan2(v[0], abs(v[2])) for v in vectors]
            rows.writerow([name, *[f'{np.degrees(angle):.3f}' for angle in angles]])


def necks(posture):
    return posture['neck'] if isinstance(posture['neck'], list) else [posture['neck']]


def standing_offsets(plan, native, rest, local, roots, lift):
    names, parents = native['names'], np.array(native['parent'])
    idx = names.index
    native_rest = np.asarray(native['rest']).reshape(-1, 3)
    scale, origin = placement(plan, native)
    marks = {name: np.asarray(point) * scale + origin for name, point in plan['landmarks'].items()}
    spec = plan['posture']
    offsets = np.tile(np.eye(3), (len(names), 1, 1))
    roots = roots[:1] + [0, lift, 0]

    def posed():
        frame = forward(offsets @ local[:1], roots, rest, parents)
        return heads(frame, rest)[0], frame[0, :, :, :3]

    def direction(bone, frame):
        a, b, endpoint = plan['segments'][bone]
        end = native_rest[idx(endpoint)] if isinstance(endpoint, str) else np.asarray(endpoint)
        return frame[1][idx(bone)] @ (end - native_rest[idx(bone)]), marks[b] - marks[a]

    start = posed()
    rows = []

    def adjust(bone, aim, measure):
        j = idx(bone)
        before = measure(start)
        def error(angle):
            offsets[j] = Rotation.from_rotvec([angle, 0., 0.]).as_matrix()
            return difference(measure(posed()), aim)
        error(0.)
        angle = brentq(error, -np.pi/3, np.pi/3)
        error(angle)
        rows.append((bone, np.degrees(before), np.degrees(aim), np.degrees(angle)))

    rear, front = spec['back']
    def back(frame):
        return pitch(frame[0][idx(front)] - frame[0][idx(rear)])
    target_back = pitch(marks[front] - marks[rear])
    if abs(difference(back(start), target_back)) > np.radians(3):
        adjust(spec['rear'], target_back, back)

    for bone in [*necks(spec), spec['skull'], *spec['tail']]:
        _, scan = direction(bone, start)
        if bone in necks(spec):
            # The front hinge stays on the unaltered chest. Aim its end at the measured joint height.
            target = pitch(marks[plan['segments'][bone][1]] - posed()[0][idx(bone)])
        else:
            target = pitch(scan)
        adjust(bone, target, lambda frame: pitch(direction(bone, frame)[0]))
    return offsets, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--surface', type=Path, help='trial bind.json and low0.npz directory')
    parser.add_argument('--measure-pack', action='store_true', help='write the packed idle and scan pitch table')
    args = parser.parse_args()
    folder = HERE.parent / args.species
    surface = args.surface or folder
    plan = json.loads((folder / 'landmarks.json').read_text())
    out = args.output.resolve()
    donor = out / 'donor'
    donor.mkdir(exist_ok=True, parents=True)
    subprocess.run(['bun', str(HERE / 'native.ts'), plan['family'], str(donor), '--motion'], check=True)
    rig = json.loads((donor / 'rig.json').read_text())
    source = json.loads((donor / 'clips.json').read_text())
    bind = json.loads((surface / 'bind.json').read_text())
    names, parents = rig['names'], np.array(rig['parent'])
    own = bind if 'templates' in bind else None
    if own:
        bind = native_view(own, names)
    if bind['names'] != names:
        raise ValueError('The two rigs need the same bone order')
    base = np.asarray(rig['rest']).reshape(-1, 3)
    if args.measure_pack:
        measure_pack(folder, out, donor, plan, rig, base)
        return
    if plan.get('motionAdapter') == 'threeJointFeet':
        sys.path.insert(0, str(folder))
        from fitted_motion import build_motion
        build_motion(bind, rig, donor, out, low=surface/'low0.npz')
        if own:
            widen(out, names, own)
        return
    rest = np.asarray(bind['heads'])
    legs = LegSolver(names, parents, base, rest, donor_surface(donor), low_surface(surface / 'low0.npz'), source['footfalls'],
                     plan.get('legs'))
    requested = plan['posture']['rootLift']
    idle, roots = read_tracks(donor, 'idle', len(names))
    original = forward(idle, roots, base, parents)
    scale, origin = placement(plan, rig)
    marks = {name: np.array(v) * scale + origin for name, v in plan['landmarks'].items()}
    offsets, _ = standing_offsets(plan, rig, rest, idle, roots, requested)
    posed_idle = forward(offsets @ idle, roots, rest, parents)
    legs.set_footprint(marks, original, posed_idle)
    legs.solve('idle', original, posed_idle, root_lift=requested)
    offsets, angles = standing_offsets(plan, rig, rest, idle, roots, float(legs.root_shift['idle'][0]))
    legs.set_footprint(marks, original, forward(offsets @ idle, roots, rest, parents))
    strides = plan['posture'].get('strides', {})
    if args.surface and (own or bind)['heads'] != json.loads((folder / 'bind.json').read_text())['heads']:
        strides = {}
    for spec in source['clips']:
        name = spec['name']
        local, roots = read_tracks(donor, name, len(names))
        solved = legs.solve(name, forward(local, roots, base, parents),
                            forward(offsets @ local, roots, rest, parents), root_lift=requested,
                            stride=strides.get(name))
        write_tracks(out, name, solved, rest, parents)
    if own:
        widen(out, names, own)
    (out / 'clips.json').write_text(json.dumps(dict(clips=source['clips'], strides={**source['strides'], **legs.strides})))
    heights = {name: [float(v.min()), float(v.max())] for name, v in legs.root_shift.items()}
    (out / 'posture.json').write_text(json.dumps(dict(angles=angles, rootOffsets=heights), indent=2) + '\n')
    print('Standing angles in degrees (from +Z towards +Y). Local corrections turn around +X.')
    for bone, before, after, offset in angles:
        print(f'{bone:12s} {before:7.2f} to {after:7.2f}; local X {offset:+7.2f}')
    print('Strides', legs.strides, 'Root heights', heights)


if __name__ == '__main__':
    main()
