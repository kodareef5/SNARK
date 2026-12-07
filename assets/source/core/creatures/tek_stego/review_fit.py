"""Measure the surveyed bind and compare it with a native-length leg trial."""
import argparse
import csv
import json
from pathlib import Path
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
sys.path.insert(0,str(HERE.parent/'scan_refit'))
from fitted_motion import build_motion, Feet
from retarget_legs import apply, heads, sole, stance, turn, unit
from review_legs import tracks, stance_slide


def native_trial(bind, rig):
    rest = np.array(bind['heads'])
    native = np.array(rig['rest']).reshape(-1,3)
    for i,name in enumerate(bind['names']):
        if '_lower_' in name or '_foot_' in name:
            parent = rig['parent'][i]
            rest[i] = rest[parent] + native[i] - native[parent]
    return {**bind,'heads':rest.tolist()}


def posture(rig, bind, donor, motion, folder, surface):
    from fit_stego import survey
    plan = json.loads((HERE/'landmarks.json').read_text())
    plates = json.loads((HERE/'plates.json').read_text())
    spans = survey(plan,plates,json.loads(surface.read_text()))
    names,parents = rig['names'],np.array(rig['parent'])
    rest = np.array(bind['heads'])
    base = np.array(rig['rest']).reshape(-1,3)
    tips = json.loads((donor.parent/'native-tips.json').read_text())
    src = tracks(donor,'idle',base,parents,True)[0]
    dst = tracks(motion,'idle',rest,parents,True)[0]
    with (folder/'posture.csv').open('w',newline='') as f:
        rows = csv.writer(f)
        rows.writerow(['bone','scan_pitch_deg','donor_idle_pitch_deg','fitted_idle_pitch_deg','local_x_offset_deg',
                       'scan_yaw_deg','donor_idle_yaw_deg','fitted_idle_yaw_deg'])
        for name,_,_,angle in bind['pitch']:
            i = names.index(name)
            axis = np.asarray(tips[name])-base[i]
            vectors = [spans[name][1]-spans[name][0],src[i,:,:3]@axis,dst[i,:,:3]@axis]
            # Elevation stays signed above/below horizontal for both forward and rearward segments.
            angles = [np.degrees(np.arctan2(v[1],np.hypot(v[0],v[2]))) for v in vectors]
            yaw = [np.degrees(np.arctan2(v[0],abs(v[2]))) for v in vectors]
            rows.writerow([name,*[round(x,5) for x in [*angles,angle,*yaw]]])


def measure(label, motion, bind, rig, folder, rows, low, shoe_heads, replay=None):
    spec = json.loads((folder/'clips.json').read_text())
    strides = json.loads((motion/'clips.json').read_text())['strides']
    if replay:
        strides = json.loads((replay/'leg-pack.json').read_text())['strides']
    base = np.asarray(rig['rest']).reshape(-1,3)
    rest = np.asarray(bind['heads'])
    parents = np.asarray(rig['parent'])
    ref = tracks(folder,'idle',base,parents,True)[:1]
    feet = Feet(bind,rig,folder,ref)
    if low is not None:
        feet.use_shoes(low,shoe_heads)
    for clip in spec['clips']:
        name,loop = clip['name'],clip['loop']
        if label == 'native' and name not in spec['footfalls']:
            continue
        if replay:
            def samples(branch):
                return np.fromfile(replay/branch/(name+'.f32'),'<f4').reshape(-1,len(rest),3,4)
            native,solved = samples('leg-donor'),samples('leg-fitted')
        else:
            native = tracks(folder,name,base,parents,loop,quarters=True)
            solved = tracks(motion,name,rest,parents,loop,quarters=True)
        at,original = heads(solved,rest),heads(native,base)
        gait = spec['footfalls'].get(name)
        for foot,(hip,knee,pad,tip,native_tip,_,_) in feet.feet.items():
            rotations = solved[:,foot,:,:3] @ ref[0,foot,:,:3].T
            floor = at[:,foot,1] + (rotations[:,1]@pad.T).min(1)
            donor_floor = sole(feet.donor,[foot],native)
            planted = stance(gait,len(at),foot) if gait else (donor_floor<.011)&('swim' not in name)&(name!='fall')
            stride = strides[name] if gait else np.nan
            actual = at[:,foot] + apply(rotations,tip)
            donor_tip = original[:,foot] + apply(native[:,foot,:,:3],native_tip)
            error = actual[:,[0,2]]-donor_tip[:,[0,2]]
            reference = feet.scan[foot]+tip-(feet.base_idle[foot]+ref[0,foot,:,:3]@native_tip)
            error -= reference[[0,2]]
            delta = np.linalg.norm(error[planted],axis=1)
            upper,lower = unit(at[:,knee]-at[:,hip]),unit(at[:,foot]-at[:,knee])
            flex = np.degrees(np.arccos(np.clip((upper*lower).sum(1),-1,1)))
            def bend(points):
                axis = unit(points[:,foot]-points[:,hip])
                knee_vector = points[:,knee]-points[:,hip]
                return axis,unit(knee_vector-(knee_vector*axis).sum(1)[:,None]*axis)
            native_axis,native_bend = bend(original)
            tek_axis,tek_bend = bend(at)
            matching = (tek_bend*apply(turn(native_axis,tek_axis),native_bend)).sum(1)
            steps = np.abs(np.diff(flex[::4],append=flex[0] if loop else flex[-1]))
            root = (at[:,0,1]-rest[0,1])-(original[:,0,1]-base[0,1])
            slide = stance_slide(actual[:,[0,2]],planted,stride) if gait else np.nan
            values = [floor.min(),floor[planted].min() if planted.any() else np.nan,
                      floor[planted].max() if planted.any() else np.nan,
                      delta.max() if gait else np.nan,slide,flex.min(),steps.max(),matching.min(),-root.min(),stride]
            rows.append([label,name,rig['names'][foot],clip['frames'],int(planted.sum()),
                         *[f'{x:.6f}' if np.isfinite(x) else '' for x in values]])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fit',type=Path,default=Path('var/tek-stego-fit'))
    parser.add_argument('--surface',type=Path,default=Path('var/tek-stego-plates/surface.json'))
    parser.add_argument('--review',type=Path,default=HERE/'ref/review')
    parser.add_argument('--packed-motion',type=Path,help='prepared build sampled with native.ts')
    parser.add_argument('--game-review',type=Path,help='composed quarter-frame tracks from review.ts --leg-trial')
    args = parser.parse_args()
    out,folder = args.fit,args.fit/'stego'
    rig = json.loads((folder/'rig.json').read_text())
    bind = json.loads((out/'bind.json').read_text())
    args.review.mkdir(parents=True,exist_ok=True)
    scan_motion = args.packed_motion or out/'motion'
    posture(rig,bind,folder,scan_motion,args.review,args.surface)
    (args.review/'bone-lengths.csv').write_bytes((out/'bone-lengths.csv').read_bytes())
    alternative = native_trial(bind,rig)
    trial = out/'native-leg-trial'
    trial.mkdir(exist_ok=True)
    low = HERE/'low0.npz' if args.packed_motion else None
    shoe_heads = np.asarray(bind['heads'])
    build_motion(alternative,rig,folder,trial,low=low,shoe_heads=shoe_heads)
    rows = []
    measure('scan',scan_motion,bind,rig,folder,rows,low,shoe_heads,args.game_review)
    measure('native',trial,alternative,rig,folder,rows,low,shoe_heads)
    with (args.review/'leg-trial.csv').open('w',newline='') as f:
        writer = csv.writer(f)
        writer.writerow(['legs','clip','foot','frames','planted_quarter_frames','min_sole_m','planted_min_sole_m',
                         'planted_max_sole_m','max_planted_path_error_xz_m','max_slide_m','min_knee_flex_deg',
                         'max_key_knee_jump_deg','min_native_bend_dot','max_crouch_m','measured_stride_m'])
        writer.writerows(rows)


if __name__=='__main__':
    main()
