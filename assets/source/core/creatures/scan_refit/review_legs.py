"""Measure both leg options against native planted soles on a level floor."""

import argparse
import csv
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy.optimize import minimize_scalar

HERE = Path(__file__).resolve().parent


def read(path, kind, width):
    return np.fromfile(path, kind).reshape(-1, width)


def soles(surface, feet, frames, parent):
    points, joints, weights, dominant = surface
    result = np.empty((len(frames), len(feet), 3))
    for i, foot in enumerate(feet):
        group = np.isin(dominant, [foot, parent[foot], *np.where(parent == foot)[0]])
        p, j, w = points[group], joints[group], weights[group]
        for f, frame in enumerate(frames):
            blend = np.einsum('nk,nkij->nij', w, frame[j])
            moved = np.einsum('nij,nj->ni', blend[:, :, :3], p) + blend[:, :, 3]
            result[f, i] = moved[moved[:, 1].argmin()]
    return result


def rebind(frames, native, chosen, parents):
    # The clips keep their joint rotations and root channel. Only parent-to-child offsets change.
    rot = frames[:, :, :, :3]
    pos = np.empty(frames.shape[:3])
    pos[:, 0] = np.einsum('fij,j->fi', rot[:, 0], native[0]) + frames[:, 0, :, 3] + chosen[0] - native[0]
    for i, parent in enumerate(parents[1:], 1):
        pos[:, i] = pos[:, parent] + np.einsum('fij,j->fi', rot[:, parent], chosen[i] - chosen[parent])
    out = frames.copy()
    out[:, :, :, 3] = pos - np.einsum('fbij,bj->fbi', rot, chosen)
    return out


def planted(clip, native, feet, falls, rest_y):
    if clip not in falls:
        return native[:, :, 1] <= rest_y + .002
    result = np.zeros(native.shape[:2], dtype=bool)
    phase = np.arange(len(native)) / len(native)
    for row in falls[clip]:
        duration = (row['lift'] - row['plant']) % 1
        result[:, feet.index(row['bone'])] = (phase - row['plant']) % 1 < duration
    return result


def support_pitch(points, active, parts):
    groups = [points[active & part] for part in parts]
    if any(len(group) == 0 for group in groups):
        return None
    span = groups[0].mean(axis=0) - groups[1].mean(axis=0)
    return np.degrees(np.arctan2(span[1], span[2]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    args = parser.parse_args()
    folder = HERE.parent / args.species
    family = json.loads((folder / 'review.json').read_text())['rig']
    work = args.scratch / 'proportions'
    donor = work / 'reference' / family
    motion = work / 'review'
    subprocess.run(['bun', str(HERE / 'review.ts'), args.species, str(work), '--native-motion'], check=True)
    falls = json.loads((motion / 'footfalls.json').read_text())
    rig = json.loads((donor / 'rig.json').read_text())
    names, parent = rig['names'], np.array(rig['parent'])
    rest = np.asarray(rig['rest']).reshape(-1, 3)
    feet = [row['bone'] for row in falls['walk']]
    front = np.array([names[foot].startswith('front_') for foot in feet])
    parts = front, ~front
    rest_frame = np.tile(np.eye(4)[:3], (1, len(names), 1, 1))
    donor_surface = (read(donor / 'positions.bin', 'f4', 3), read(donor / 'joints.bin', 'u1', 4),
                     read(donor / 'weights.bin', 'f4', 4), np.fromfile(donor / 'bones.bin', 'u1'))
    rest_y = soles(donor_surface, feet, rest_frame, parent)[0, :, 1]
    options = {}
    for option in ('scan', 'native'):
        bind = np.asarray(json.loads((work / option / 'bind.json').read_text())['heads'])
        with np.load(work / option / 'low0.npz') as archive:
            p, j, w = archive['points'], archive['joints'], archive['weights']
        options[option] = (bind, (p, j, w, j[np.arange(len(p)), w.argmax(1)]))
    rows = []
    for clip in [*falls, 'idle', 'idle_graze', 'idle_look', 'attack', 'turn', 'rest']:
        frames = rest_frame if clip == 'rest' else np.fromfile(motion / (clip + '.f32'), 'f4').reshape(-1, len(names), 3, 4)
        native = soles(donor_surface, feet, frames, parent)
        active = planted(clip, native, feet, falls, rest_y)
        for option, (bind, surface) in options.items():
            tek = soles(surface, feet, rebind(frames, rest, bind, parent), parent)
            for f, selected in enumerate(active):
                tilt = support_pitch(tek[f], selected, parts)
                delta = None if tilt is None else tilt - support_pitch(native[f], selected, parts)
                for foot in np.flatnonzero(selected):
                    rows.append((option, clip, f, names[feet[foot]], native[f, foot, 1], tek[f, foot, 1],
                                 tek[f, foot, 2], delta))
    shifts = {}
    for opt in options:
        own = [r for r in rows if r[0] == opt]
        ys, zs = np.array([r[5:7] for r in own]).T
        donor_y = np.array([r[4] for r in own])
        errors = ys - donor_y
        height = -(ys.max() + ys.min()) / 2
        shifts[opt] = height
        pitch = max(abs(r[7]) for r in own if r[7] is not None)
        # This is an unrestricted mathematical fit. The runtime leaves a level floor alone.
        def span(angle):
            return np.ptp(np.cos(angle)*ys - np.sin(angle)*zs) / 2
        fit = minimize_scalar(span, method='bounded', bounds=(-np.pi/4, np.pi/4))
        print(f'{opt} legs, {len(own)} planted feet. Heights {ys.min():+.5f} to {ys.max():+.5f} m. '
              f'Root shift {height:+.5f} m leaves {np.ptp(ys)/2:.5f} m. Pitch change {pitch:.3f} deg. '
              f'Donor difference {errors.min():+.5f} to {errors.max():+.5f} m. '
              f'Free pitch {np.degrees(fit.x):+.3f} deg leaves {fit.fun:.5f} m.')
    with (folder / 'ref/review/planted-feet.csv').open('w', newline='') as stream:
        out = csv.writer(stream, lineterminator='\n')
        out.writerow(['legs', 'clip', 'frame', 'foot', 'native_sole_m', 'tek_sole_m', 'after_best_height_m',
                      'error_vs_native_m', 'support_pitch_change_deg'])
        for opt, clip, frame, foot, ref, y, _, tilt in rows:
            out.writerow([opt, clip, frame, foot, f'{ref:.5f}', f'{y:.5f}', f'{y+shifts[opt]:.5f}',
                          f'{y-ref:.5f}', '' if tilt is None else f'{tilt:.3f}'])


if __name__ == '__main__':
    main()
