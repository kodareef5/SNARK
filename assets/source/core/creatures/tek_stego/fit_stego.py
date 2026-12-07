"""Fit the accepted, metre-scale surface to the playable Stego's bone hierarchy."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import numpy as np
from scipy.optimize import brentq
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
SHARED = HERE.parent / 'scan_refit'
sys.path.insert(0, str(SHARED))
from fit import fit_high, unit
from retarget import forward, pitch, difference, read_tracks
from retarget_legs import heads


def survey(plan, plates, surface):
    mid = plan['midlineX']
    points = {name: np.array([mid, *yz]) for name, yz in plan['axial'].items()}
    spans = {}
    for chain in (['pelvis', 'spine', 'chest', 'neck_1', 'neck_2', 'neck_3', 'skull', 'snout'],
                  [*(f'tail_{i}' for i in range(1, 8)), 'tail_tip']):
        for a, b in zip(chain, chain[1:]):
            spans[a] = (points[a], points[b])
    for side, sign in [('l', 1), ('r', -1)]:
        def point(row):
            return np.array([mid + sign * row[0], *row[1:]])
        for end in ['fore', 'hind']:
            chain = list(map(point, plan[end]))
            for i, part in enumerate(['upper', 'lower', 'foot']):
                spans[f'{end}_{part}_{side}'] = (chain[i], chain[i+1])
        for bone in ['spike_front', 'spike_rear', 'lid']:
            spans[bone + '_' + side] = tuple(map(point, plan[bone]))
    spans['jaw'] = tuple(np.array([mid, *p[1:]]) for p in plan['jaw'])
    for plate, orientation in zip(plates['plates'], surface['orientation'], strict=True):
        assert plate['bone'] == orientation['bone']
        spans[plate['bone']] = np.array(plate['base']), np.array(orientation['crownM'])
    for name, tip in plan['spikeTips'].items():
        spans[name] = (spans[name][0], np.asarray(tip))
    for number in (7, 10):
        name = f'plate_{number:02d}'
        spans['edge_' + name] = spans[name]
    return spans


def write_json(path, value):
    path.write_text(json.dumps(value, separators=(',', ':'), allow_nan=False) + '\n')


def skeleton(rig, tips, spans, idle):
    names, parents = rig['names'], rig['parent']
    base = np.array(rig['rest']).reshape(-1, 3)
    axes = np.array([tips[n] for n in names]) - base
    lengths = np.array([np.linalg.norm(spans[n][1] - spans[n][0]) for n in names])
    offsets = np.tile(np.eye(3), (len(names), 1, 1))
    world = offsets.copy()
    rest = np.empty_like(base)
    assembled = np.empty_like(base)
    scan = np.array([spans[n][0] for n in names])
    angles = []
    local, roots = idle[0][0], idle[1][0]
    before = forward(idle[0][:1], idle[1][:1], base, parents)[0, :, :, :3]
    for j, (name, parent) in enumerate(zip(names, parents)):
        carrier = np.eye(3) if parent < 0 else world[parent]
        if name in ['pelvis', 'spine', 'chest', 'skull'] or name.startswith(('neck_', 'tail_')):
            desired = pitch(spans[name][1] - spans[name][0])
            def error(angle):
                rotation = Rotation.from_rotvec([angle, 0, 0]).as_matrix()
                return difference(pitch(carrier @ rotation @ local[j] @ axes[j]), desired)
            correction = brentq(error, -.95, .95)
            offsets[j] = Rotation.from_rotvec([correction, 0, 0]).as_matrix()
            angles.append([name, *np.degrees([pitch(before[j] @ axes[j]), desired, correction])])
        world[j] = carrier @ offsets[j] @ local[j]
        if parent < 0:
            rest[j] = scan[j] - roots
        elif '_lower_' in name or '_foot_' in name or (name.startswith('tail_') and name != 'tail_1'):
            rest[j] = rest[parent] + unit(axes[parent]) * lengths[parent]
        else:
            rest[j] = rest[parent] + carrier.T @ (scan[j] - assembled[parent])
        assembled[j] = rest[j] + roots if parent < 0 else assembled[parent] + carrier @ (rest[j]-rest[parent])
    ratios = lengths / np.linalg.norm(axes, axis=1)
    leg = [names.index(f'{group}_{part}_l') for group in ('fore', 'hind') for part in ('upper', 'lower')]
    return dict(names=names, heads=rest.tolist(), lengths=lengths.tolist(), ratios=ratios.tolist(),
                parent=parents, legScale=float(lengths[leg].sum() / np.linalg.norm(axes[leg], axis=1).sum()),
                standingHeads=scan.tolist(), pitch=angles, scale=1.0), offsets


def skin(scan, triangles, plate_ids, plates, names, spans, mid):
    # The dorsal strip follows the same supporting castings that carry the staggered sockets.
    count = len(scan)
    joints = np.zeros((count, 4), dtype='u1')
    weights = np.zeros((count, 4), dtype='f4')
    stations = np.array([p['base'][2] for p in plates])[::-1]
    parents = np.array([names.index(p['parent']) for p in plates])[::-1]
    axial = ['tail_7','tail_6','tail_5','tail_4','tail_3','tail_2','tail_1','pelvis','spine',
             'chest','neck_1','neck_2','neck_3','skull']
    centres = np.array([(spans[n][0] + spans[n][1]) / 2 for n in axial])
    def between(z, pos):
        left = np.clip(np.searchsorted(pos, z)-1, 0, len(pos)-2)
        return left, np.clip((z-pos[left]) / (pos[left+1]-pos[left]), 0, 1)
    def fade(x):
        t = np.clip(x, 0, 1)
        return t*t*(3-2*t)
    for start in range(0, count, 16384):
        sl = slice(start, start + 16384)
        p = scan[sl]
        x, y, z = p.T
        row = np.arange(len(p))
        field = np.zeros((len(p),len(names)), 'f4')
        left,t = between(z,centres[:,2])
        indices = np.array(list(map(names.index, axial)))
        field[row,indices[left]] += 1-t
        field[row,indices[left+1]] += t
        left,t = between(z,stations)
        top = np.interp(z,stations,[a['base'][1] for a in plates[::-1]])
        dorsal = fade((y-top+.57)/.31) * fade((z-stations[0]+.40)/.35) * fade((stations[-1]+.16-z)/.12)
        field *= 1-dorsal[:,None]
        np.add.at(field,(row,parents[left]),dorsal*(1-t))
        np.add.at(field,(row,parents[left+1]),dorsal*t)
        for end in ['fore','hind']:
            for side, sign in [('l',1),('r',-1)]:
                limb = [f'{end}_{part}_{side}' for part in ('upper','lower','foot')]
                hip,knee,ankle = [spans[n][0] for n in limb]
                centre = np.interp(y,[ankle[1],knee[1],hip[1]],[ankle[2],knee[2],hip[2]])
                footprint = (abs(z-centre)<.58) & ((x-mid)*sign>.14)
                rim = fade(((x-mid)*sign-.26)/.31)
                leg = footprint * fade((hip[1]+.40-y)/.48) * rim
                k = fade((knee[1]+.13-y)/.26)
                foot = fade((ankle[1]+.13-y)/.26)
                field *= 1-leg[:,None]
                for n,w in zip(limb,(1-k,k-foot,foot)):
                    field[:,names.index(n)] += leg*w
        skull = z>=2.885
        field[skull] = 0
        field[skull,names.index('skull')] = 1
        # Each exposed blade and the collar of its socket belong to one spike.
        spikes = (z< -4.105) & (y>1.535) & (z> -4.95) & (abs(x-mid)>.035)
        for end in ('front','rear'):
            front = z > -4.35 - .205*(y-1.535)
            for side,sign in [('l',1),('r',-1)]:
                mask = spikes & (front==(end=='front')) & ((x-mid)*sign>0)
                field[mask] = 0
                field[mask,names.index('spike_'+end+'_'+side)] = 1
        ids = np.argsort(-field,axis=1,kind='stable')[:,:4]
        w = np.take_along_axis(field,ids,axis=1)
        joints[sl],weights[sl] = ids,w/w.sum(1,keepdims=True)
    for i,plate in enumerate(plates):
        members = np.unique(triangles[plate_ids==i])
        joints[members] = names.index(plate['bone'])
        weights[members] = [1,0,0,0]
    owners = np.empty(len(triangles), 'u1')
    for start in range(0,len(owners),32768):
        sl = slice(start,start+32768)
        tri = triangles[sl]
        votes = np.zeros((len(tri),len(names)), 'f4')
        np.add.at(votes,(np.arange(len(tri))[:,None,None],joints[tri]),weights[tri])
        owners[sl] = votes.argmax(1)
    return joints,weights,owners


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--corrected', type=Path, default=Path('var/tek-stego-plates'))
    parser.add_argument('--out', type=Path, default=Path('var/tek-stego-fit'))
    args = parser.parse_args()
    out = args.out.resolve()
    donor = out/'stego'
    donor.mkdir(parents=True,exist_ok=True)
    subprocess.run(['bun',str(SHARED/'native.ts'),'stego',str(donor),'--motion'],check=True)
    # Only the trusted family authoring script knows the tips of terminal bones.
    expr = "import runpy,json,sys;from pathlib import Path;r=runpy.run_path(sys.argv[-2]);Path(sys.argv[-1]).write_text(json.dumps({n:b for n,p,a,b in r['BONES']}))"
    subprocess.run([os.environ.get('BLENDER','/Applications/Blender.app/Contents/MacOS/Blender'),
                    '-b','--factory-startup','--python-exit-code','1','--python-expr',expr,'--',
                    str(HERE.parent/'stego/rig.py'), str(out/'native-tips.json')],check=True)
    rig = json.loads((donor/'rig.json').read_text())
    plan = json.loads((HERE/'landmarks.json').read_text())
    plates = json.loads((HERE/'plates.json').read_text())
    surface = json.loads((args.corrected/'surface.json').read_text())
    if surface['planSha256'] != hashlib.sha256((HERE/'plates.json').read_bytes()).hexdigest() or surface['sourceSha256'] != plates['sha256']:
        raise ValueError('Rebuild the corrected surface from the accepted plate plan before fitting')
    spans = survey(plan,plates,surface)
    tips = json.loads((out/'native-tips.json').read_text())
    idle = read_tracks(donor,'idle',len(rig['names']))
    bind,offsets = skeleton(rig,tips,spans,idle)
    corrected = np.load(args.corrected/'corrected.npz')
    scan,tri = corrected['points'],corrected['tri']
    names = bind['names']
    j,w,owner = skin(scan,tri,corrected['face_plate'],plates['plates'],names,spans,plan['midlineX'])
    # Sole support is a convex-hull query on each rigid shoe. Save its exact extremes for future cooks.
    bind['soles'] = {}
    for i,n in enumerate(names):
        if '_foot_' in n:
            points = np.unique(scan[(j[:,0]==i) & (w[:,0]>.9999)]-spans[n][0],axis=0)
            bind['soles'][n] = points[ConvexHull(points).vertices].round(7).tolist()
    bind['footSockets'] = {}
    native_idle = forward(idle[0][:1],idle[1][:1],np.asarray(rig['rest']).reshape(-1,3),rig['parent'])
    for name, hull in bind['soles'].items():
        sole = np.asarray(hull)
        contact = sole[sole[:,1] < sole[:,1].min() + .015].mean(0)
        foot = names.index(name)
        bind['footSockets'][name] = (native_idle[0,foot,:,:3].T @ contact).round(8).tolist()
    write_json(out/'bind.json',bind)
    write_json(HERE/'bind.json',bind)
    from fitted_motion import build_motion
    motion = out/'motion'
    motion.mkdir(exist_ok=True)
    pose = build_motion(bind,rig,donor,motion)
    full = np.tile(np.eye(4),(len(names),1,1))
    full[:,:3] = pose
    points,_,normals,error,_ = fit_high(scan,corrected['normals'],full,j,w,{})
    if error > .0001:
        raise ValueError(f'Inverse skin error {error} m')
    np.savez(out/'high.partial.npz', **{k:corrected[k] for k in corrected.files if k not in ('points','normals')},
             points=points, normals=normals, scan=scan, scan_normals=corrected['normals'], face_owner=owner,
             joints=j,weights=w,bones=names,scale=1.,offset=np.zeros(3),pose=full,assembly_pose=pose)
    (out/'high.partial.npz').replace(out/'high.npz')
    with (out/'bone-lengths.csv').open('w', newline='') as stream:
        rows = csv.writer(stream)
        rows.writerow(['bone','parent','native_m','corrected_scan_m','fitted_m','ratio'])
        for i,n in enumerate(names):
            length = bind['lengths'][i]
            parent = rig['parent'][i]
            rows.writerow([n,names[parent] if parent>=0 else '',f'{length/bind["ratios"][i]:.6f}',
                           f'{np.linalg.norm(spans[n][1]-spans[n][0]):.6f}',f'{length:.6f}',f'{bind["ratios"][i]:.6f}'])
    print(f'Fitted {len(scan)} points. Maximum round trip {error*1000:.6f} mm.',flush=True)


if __name__ == '__main__':
    sys.path.insert(0,str(HERE))
    main()
