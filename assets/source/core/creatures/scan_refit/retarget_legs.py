"""Fit the native foot paths to two rigid links and the Tek's own soles."""

from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation


def donor_surface(folder):
    def read(name, dtype, width):
        return np.fromfile(Path(folder) / (name + '.bin'), dtype).reshape(-1, width)
    points, bones = read('positions', 'f4', 3), read('bones', 'u1', 1)
    if (Path(folder) / 'weights.bin').exists():
        return points, read('joints', 'u1', 4), read('weights', 'f4', 4), bones[:, 0]
    return points, bones, np.ones(bones.shape, dtype='f4'), bones[:, 0]


def low_surface(path):
    with np.load(path) as archive:
        points, joints, weights = (archive[key] for key in ('points', 'joints', 'weights'))
    return points, joints, weights, joints[np.arange(len(joints)), weights.argmax(1)]


def heads(frames, rest):
    return np.einsum('fbij,bj->fbi', frames[..., :3], rest) + frames[..., 3]


def unit(v):
    return v / np.maximum(1.e-12, np.linalg.norm(v, axis=-1, keepdims=True))


def turn(a, b):
    a, b = unit(a), unit(b)
    cross = np.cross(a, b)
    angle = np.arctan2(np.linalg.norm(cross, axis=1), np.sum(a * b, axis=1))
    return Rotation.from_rotvec(unit(cross) * angle[:, None]).as_matrix()


def apply(rotation, vector):
    return np.einsum('...ij,...j->...i', rotation, vector)


def sole(surface, group, frames):
    points, joints, weights, dominant = surface
    select = np.isin(dominant, group)
    p, j, w = points[select], joints[select], weights[select]
    height = np.empty(len(frames))
    for i, frame in enumerate(frames):
        row = np.einsum('nk,nkj->nj', w, frame[j, 1])
        height[i] = (np.sum(row[:, :3] * p, axis=1) + row[:, 3]).min()
    return height


def stance(rows, frame_count, toe):
    row = next(entry for entry in rows if entry['bone'] == toe)
    phase = np.arange(frame_count) / frame_count
    return (phase - row['plant']) % 1 < (row['lift'] - row['plant']) % 1


def planted_travel(paths, footfalls):
    speeds = []
    for toe, z in paths.items():
        planted = stance(footfalls, len(z), toe)
        steps = planted & np.roll(planted, -1)
        speeds.extend((z - np.roll(z, -1))[steps] * len(z))
    return float(np.mean(speeds))


def stride_from_plants(frames, rest, rows):
    at = heads(frames, rest)
    return planted_travel({row['bone']: at[:, row['bone'], 2] for row in rows}, rows)


def travel_fraction(start, delta, reach, root_floor):
    # The furthest point on this line still inside the two-link reach sphere.
    start = start.copy()
    start[:, 1] -= root_floor
    a = np.sum(delta**2, axis=1)
    b = np.sum(start * delta, axis=1)
    c = np.sum(start**2, axis=1) - reach**2
    moving = a > 1.e-12
    if not moving.any():
        return 1.
    roots = (-b[moving] + np.sqrt(np.maximum(0, (b*b-a*c)[moving]))) / a[moving]
    return float(np.clip(roots.min(), 0, 1))


class LegSolver:
    def __init__(self, names, parent, native_rest, tek_rest, donor_surface, tek_surface, footfalls, legs=None):
        self.native, self.tek = np.asarray(native_rest).reshape(-1, 3), np.asarray(tek_rest).reshape(-1, 3)
        self.names, self.parent = names, np.asarray(parent)
        self.donor, self.surface, self.footfalls = donor_surface, tek_surface, footfalls
        if legs is None:
            legs = [[f'{end}_{part}_{side}' for part in ('upper', 'lower', 'foot', 'toes', 'pad')]
                    for end in ('front', 'back') for side in ('l', 'r')]
        # A chain is hip, knee, ankle, toe and pad, listed left then right. A shorter limb repeats its last joint.
        self.chains = [[names.index(n) for n in leg] + [names.index(leg[-1])] * (5 - len(leg)) for leg in legs]
        side_lengths = []
        for pair in (self.chains[k:k + 2] for k in range(0, len(self.chains), 2)):
            b = sum(np.linalg.norm(np.diff(self.native[chain[:4]], axis=0), axis=1).sum() for chain in pair)
            a = sum(np.linalg.norm(np.diff(self.tek[chain[:4]], axis=0), axis=1).sum() for chain in pair)
            side_lengths.append(a / b)
        # All planted feet travel at one speed. The shorter pair of legs sets their common sweep.
        self.sweep = min(side_lengths)
        self.strides = {}
        self.root_shift = {}
        self.footprint_share = {}
        self.footprint = {chain[3]: np.zeros(3) for chain in self.chains}

    def set_footprint(self, marks, native_idle, tek_idle):
        native = heads(native_idle[:1], self.native)[0]
        tek = heads(tek_idle[:1], self.tek)[0]
        for upper, _, _, toe, _ in self.chains:
            shifted = native[toe] + tek[upper] - native[upper]
            offset = marks[self.names[toe]] - shifted
            offset[1] = 0
            self.footprint[toe] = offset

    def solve(self, clip, native_frames, tek_frames, root_lift=.10, stride=None):
        donor = np.asarray(native_frames, dtype='f8')
        frames = np.array(tek_frames, dtype='f8', copy=True)
        native, at = heads(donor, self.native), heads(frames, self.tek)
        targets, spans, sweeps, offsets = [], [], [], []
        # The raised standing height fades as the torso rolls onto its side.
        upright = np.clip(donor[:, 0, 1, 1], 0, 1)
        underwater = clip.startswith('swim')
        requested = np.zeros(len(frames)) if underwater else root_lift * upright
        limit = requested.copy()
        for upper, knee, ankle, toe, pad in self.chains:
            for bone in (upper, knee, ankle, toe, pad):
                frames[:, bone, :, :3] = donor[:, bone, :, :3]
                if bone != upper:
                    parent = self.parent[bone]
                    at[:, bone] = at[:, parent] + apply(frames[:, parent, :, :3], self.tek[bone] - self.tek[parent])
                frames[:, bone, :, 3] = at[:, bone] - apply(frames[:, bone, :, :3], self.tek[bone])
            group = [ankle, toe, pad]
            foot_y = sole(self.donor, group, donor)
            tek_y = sole(self.surface, group, frames)
            target = native[:, toe] + (at[:, upper] - native[:, upper])
            travel = np.zeros_like(target)
            offset = apply(donor[:, 0, :, :3], self.footprint[toe]) * upright[:, None]
            if clip in self.footfalls:
                excursion = native[:, toe, 2] - self.native[toe, 2]
                target[:, 2] -= excursion
                travel[:, 2] = self.sweep * excursion
                offset[:] = self.footprint[toe]
            if underwater:
                offset[:] = 0
            offset[:, 1] = 0
            # Preserve the absolute sole height under ankle roll, including the folded death pose.
            if underwater:
                # A paddle strokes about its displaced shoulder. It has no fixed ground plane.
                scale = np.linalg.norm(np.diff(self.tek[[upper, knee, ankle, toe]], axis=0), axis=1).sum()
                scale /= np.linalg.norm(np.diff(self.native[[upper, knee, ankle, toe]], axis=0), axis=1).sum()
                floor = tek_y + at[:, upper, 1] - at[:, toe, 1] + scale * (native[:, toe, 1] - native[:, upper, 1])
            else:
                floor = np.maximum(.009, foot_y)
            target[:, 1] = at[:, toe, 1] + floor - tek_y
            target -= at[:, toe] - at[:, ankle]
            targets.append(target)
            l1, l2 = np.linalg.norm(np.diff(self.tek[[upper, knee, ankle]], axis=0), axis=1)
            # A few degrees of knee flexion remain at full reach so adjacent keys never cross straight.
            max_reach = np.sqrt(l1*l1 + l2*l2 + 2*l1*l2*np.cos(np.radians(15)))
            spans.append(max_reach)
            offsets.append(offset)
            sweeps.append(travel)

        share = 1.
        if clip in self.footfalls:
            # Preserve the donor's crouch at full reach while changing the stance footprint.
            root_floor = 0.
            for chain, target, reach, travel in zip(self.chains, targets, spans, sweeps):
                d = target + travel - at[:, chain[0]]
                bound = d[:, 1] + np.sqrt(np.maximum(0, reach**2 - d[:, 0]**2 - d[:, 2]**2))
                root_floor = min(root_floor, float(bound.min()))
            share = min(travel_fraction(target-at[:,chain[0]], offset+travel, reach, root_floor)
                        for chain,target,offset,travel,reach in zip(self.chains, targets, offsets, sweeps, spans))
            if stride is not None:
                # A new sole bevel can change vertical reach. Preserve the measured ground travel in Z.
                base_paths, sweep_paths = {}, {}
                rows = self.footfalls[clip]
                for chain, target, travel in zip(self.chains, targets, sweeps):
                    _, _, ankle, toe, _ = chain
                    if any(row['bone'] == toe for row in rows):
                        base_paths[toe] = target[:, 2] + at[:, toe, 2] - at[:, ankle, 2]
                        sweep_paths[toe] = travel[:, 2]
                share = (stride - planted_travel(base_paths, rows)) / planted_travel(sweep_paths, rows)
        retained = []
        for chain, target, reach, travel, offset in zip(self.chains, targets, spans, sweeps, offsets):
            upper = chain[0]
            target += share * travel
            use = travel_fraction(target-at[:,upper], offset, reach, root_floor) if clip in self.footfalls else 1.
            retained.append(use)
            target += use * offset
            d = target - at[:, upper]
            span = reach**2 - d[:, 0]**2 - d[:, 2]**2
            if np.any(span < 0):
                raise ValueError(f'{clip} exceeds the horizontal reach of {upper}')
            below = d[:, 1] < 0
            limit[below] = np.minimum(limit[below], (d[:, 1] + np.sqrt(span))[below])
        self.footprint_share[clip] = retained

        # The neighbouring frames ease into and out of each reach limit at 30 Hz.
        root_shift = limit.copy()
        if (limit < requested - .0001).any():
            t = np.arange(len(frames))
            delta = np.abs(t[:, None] - t)
            loop = clip in self.footfalls or underwater
            if loop:
                delta = np.minimum(delta, len(frames) - delta)
            envelope = np.minimum(requested, (limit + .005 * delta**2).min(axis=1))
            smooth = gaussian_filter1d(envelope, 1.35, mode='wrap' if loop else 'nearest')
            root_shift = smooth - max(0, np.max(smooth - limit))
        self.root_shift[clip] = root_shift
        at[:, :, 1] += root_shift[:, None]
        for (upper, knee, ankle, toe, pad), target in zip(self.chains, targets):
            origin = at[:, upper]
            direction = unit(target - origin)
            length = np.linalg.norm(target - origin, axis=1)
            l1, l2 = np.linalg.norm(np.diff(self.tek[[upper, knee, ankle]], axis=0), axis=1)
            if np.any(length > l1 + l2 + .0001) or np.any(length < abs(l1 - l2)):
                raise ValueError(f'{clip} has an unreachable ankle on {upper}')
            along = (l1*l1 - l2*l2 + length*length) / (2*length)
            across = np.sqrt(np.maximum(0, l1*l1 - along*along))
            axis = unit(native[:, ankle] - native[:, upper])
            limb = native[:, knee] - native[:, upper]
            pole = unit(limb - np.sum(limb * axis, axis=1)[:, None] * axis)
            pole = apply(turn(axis, direction), pole)
            bend = origin + direction * along[:, None] + pole * across[:, None]
            for joint, child, segment in ((upper, knee, bend-origin), (knee, ankle, target-bend)):
                start = apply(donor[:, joint, :, :3], self.tek[child] - self.tek[joint])
                frames[:, joint, :, :3] = turn(start, segment) @ donor[:, joint, :, :3]
            at[:, knee] = bend
            at[:, ankle] = target
            for child in (toe, pad):
                parent = self.parent[child]
                at[:, child] = at[:, parent] + apply(frames[:, parent, :, :3], self.tek[child] - self.tek[parent])

        frames[..., 3] = at - np.einsum('fbij,bj->fbi', frames[..., :3], self.tek)
        if clip in self.footfalls:
            self.strides[clip] = round(stride_from_plants(frames, self.tek, self.footfalls[clip]), 5)
        return frames
