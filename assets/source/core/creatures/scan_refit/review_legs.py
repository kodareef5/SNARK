"""Compare planted contact, knee flexion and stride on both Tek leg binds."""

import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from retarget import forward, read_tracks
from retarget_legs import donor_surface, heads, low_surface, sole, stance, stride_from_plants, unit


def tracks(path, name, rest, parent, loop, quarters=False):
    layered = path / (name + '.posed.f32')
    if layered.is_file():
        frames = np.fromfile(layered, '<f4').reshape(-1, len(rest), 3, 4)
        return frames if quarters else frames[::4]
    if not quarters:
        local, roots = read_tracks(path, name, len(rest))
        return forward(local, roots, rest, parent)
    q = np.fromfile(path / (name + '.rot.f32'), 'f4').reshape(-1, len(rest), 4)
    root = np.fromfile(path / (name + '.root.f32'), 'f4').reshape(-1, 3)
    # The player uses shortest-hemisphere normalized linear interpolation.
    nxt = np.roll(q, -1, axis=0).copy()
    nxt_root = np.roll(root, -1, axis=0)
    if not loop:
        nxt[-1], nxt_root[-1] = q[-1], root[-1]
    nxt *= np.where((q*nxt).sum(axis=2, keepdims=True) < 0, -1, 1)
    t = (np.arange(4) / 4)[None, :, None, None]
    quats = q[:, None] * (1-t) + nxt[:, None] * t
    local = Rotation.from_quat(quats.reshape(-1, 4)).as_matrix().reshape(-1, len(rest), 3, 3)
    t = t[..., 0]
    return forward(local, ((1-t)*root[:, None] + t*nxt_root[:, None]).reshape(-1, 3), rest, parent)


def knee_jumps(points, limbs, loop):
    rows = []
    for hip, knee, ankle, toe, pad in limbs:
        before = unit(points[:, hip] - points[:, knee])
        after = unit(points[:, ankle] - points[:, knee])
        degrees = np.degrees(np.arccos(np.clip((before * after).sum(1), -1., 1.)))
        jump = np.abs(np.roll(degrees, -1) - degrees)
        if not loop:
            jump[-1] = 0
        frame = int(jump.argmax())
        rows.append((float(jump[frame]), knee, frame))
    return max(rows)


def stance_slide(xz, active, stride):
    n = len(active)
    max_slide = 0.
    for start in np.flatnonzero(active & ~np.roll(active, 1)):
        count = next((i for i in range(1,n) if not active[(start+i)%n]), n)
        frames = np.arange(start, start + count)
        points = xz[frames % n].copy()
        points[:, 1] += frames * stride / n
        max_slide = max(max_slide, np.linalg.norm(np.ptp(points, axis=0)))
    return max_slide


def support_pitch(positions, heights, planted):
    front, hind = np.where(planted[:2])[0], np.where(planted[2:])[0] + 2
    if not len(front) or not len(hind):
        return np.nan
    dy = heights[front].mean() - heights[hind].mean()
    dz = positions[front].mean() - positions[hind].mean()
    return float(np.degrees(np.arctan2(dy, dz)))


def summary(option, motion, rest, surface, donor, rig):
    manifest = json.loads((donor / 'clips.json').read_text())
    dest = json.loads((motion / 'clips.json').read_text())
    names, parent = rig['names'], np.array(rig['parent'])
    donor_rest = np.asarray(rig['rest']).reshape(-1, 3)
    donor_body = donor_surface(donor)
    limbs = [[names.index(f'{end}_{part}_{side}') for part in ('upper', 'lower', 'foot', 'toes', 'pad')]
             for end in ('front', 'back') for side in ('l', 'r')]
    toes = [c[3] for c in limbs]
    contacts, results = [], []
    for desc in manifest['clips']:
        name, loop = desc['name'], desc['loop']
        src = tracks(donor, name, donor_rest, parent, loop)
        dense = tracks(motion, name, rest, parent, loop, quarters=True)
        dst = dense[::4]
        at, base = heads(dst, rest), heads(src, donor_rest)
        base_y = np.column_stack([sole(donor_body, c[2:], src) for c in limbs])
        dense_y = np.column_stack([sole(surface, c[2:], dense) for c in limbs])
        y = dense_y[::4]
        falls = manifest['footfalls'].get(name)
        if falls:
            planted = np.column_stack([stance(falls, len(y), toe) for toe in toes])
        else:
            planted = (base_y <= .010) & (not name.startswith('swim') and name != 'fall')
        pitch = []
        for f, active in enumerate(planted):
            a = support_pitch(at[f, toes, 2], y[f], active)
            b = support_pitch(base[f, toes, 2], base_y[f], active)
            pitch.append(a-b)
            for i in np.flatnonzero(active):
                contacts.append((option,name,f,names[toes[i]], base_y[f,i],y[f,i],y[f,i]-base_y[f,i],a-b))
        knee, j, frame = knee_jumps(at, limbs, loop)
        native_knee = knee_jumps(base, limbs, loop)[0]
        slide, measured = np.nan, np.nan
        if falls:
            stride = dest['strides'][name]
            measured = stride_from_plants(dst, rest, falls)
            dense_at = heads(dense, rest)
            slide = max(stance_slide(dense_at[:, toe][:,[0,2]], stance(falls, len(dense), toe), stride)
                        for toe in toes)
        lift = at[:,0,1] - base[:,0,1] - (rest[0,1]-donor_rest[0,1])
        planted_y = y[planted]
        results.append((option,name,len(y),len(planted_y),dense_y.min(),planted_y.min() if len(planted_y) else np.nan,
                        planted_y.max() if len(planted_y) else np.nan, np.nanmax(np.abs(pitch)) if np.isfinite(pitch).any() else np.nan,
                        knee, names[j],frame,native_knee,measured,slide,lift.min(),lift.max()))
    used = [r for r in results if r[3]]
    worst = max(results, key=lambda r:r[8])
    print(f'{option}: {sum(r[2] for r in results)} frames, {sum(r[3] for r in results)} planted foot samples. '
          f'Planted soles {min(r[5] for r in used):.5f} to {max(r[6] for r in used):.5f} m; '
          f'lowest quarter-frame on land {min(r[4] for r in results if not r[1].startswith("swim")):.5f} m. '
          f'Largest knee jump {worst[8]:.3f} degrees on {worst[9]}, {worst[1]} {worst[10]}→{worst[10]+1}.')
    return contacts, results


def write_table(path, header, rows):
    with path.open('w',newline='') as stream:
        table = csv.writer(stream,lineterminator='\n')
        table.writerow(header.split(','))
        for row in rows:
            table.writerow([('' if not np.isfinite(v) else f'{v:.6f}') if isinstance(v,float) else v for v in row])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--trials-only', action='store_true', help='compare the two build candidates before the pack exists')
    args = parser.parse_args()
    folder = HERE.parent / args.species
    plan = json.loads((folder / 'landmarks.json').read_text())
    work = args.scratch / 'stance' / 'leg-audit'
    donor = work / 'donor'
    donor.mkdir(exist_ok=True, parents=True)
    subprocess.run(['bun', str(HERE / 'native.ts'), plan['family'], str(donor), '--motion'],check=True)
    subprocess.run(['bun', str(HERE / 'review_layers.ts'), plan['family'], str(donor)], check=True)
    rig = json.loads((donor / 'rig.json').read_text())
    rows, facts = [], []
    for option in ('scan', 'native'):
        surface = args.scratch / 'proportions' / option
        if option == plan['legLengths'] and not args.trials_only:
            path = work / 'pack'
            path.mkdir(exist_ok=True)
            subprocess.run(['bun', str(HERE / 'native.ts'), args.species, str(path), '--motion'],check=True)
            subprocess.run(['bun', str(HERE / 'review_layers.ts'), args.species, str(path)], check=True)
            rest = np.array(json.loads((path / 'rig.json').read_text())['rest']).reshape(-1,3)
            mesh = donor_surface(path)
        else:
            path = work / option
            subprocess.run([sys.executable, '-I','-B', str(HERE / 'retarget.py'), args.species,
                            '--surface', str(surface), '--output', str(path)],check=True)
            subprocess.run(['bun', str(HERE / 'review_layers.ts'), plan['family'], str(path), str(surface / 'bind.json')], check=True)
            rest = np.array(json.loads((surface / 'bind.json').read_text())['heads'])
            mesh = low_surface(surface / 'low0.npz')
        contacts, result = summary(option,path,rest,mesh,donor,rig)
        rows.extend(contacts)
        facts.extend(result)
    out = work if args.trials_only else folder / 'ref' / 'review'
    write_table(out / 'planted-feet.csv',
                'legs,clip,frame,foot,native_sole_m,tek_sole_m,error_vs_native_m,support_pitch_change_deg', rows)
    write_table(out / 'leg-trial.csv',
                'legs,clip,frames,planted_samples,quarter_frame_min_sole_m,plant_min_m,plant_max_m,'
                'max_support_pitch_change_deg,max_knee_jump_deg,knee,from_frame,native_max_knee_jump_deg,'
                'measured_stride_m,max_planted_slide_m,min_root_lift_m,max_root_lift_m', facts)


if __name__ == '__main__':
    main()
