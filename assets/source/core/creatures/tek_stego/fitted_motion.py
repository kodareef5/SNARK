"""Retarget a native three-joint foot onto the surveyed Stego's two leg links."""
import csv
import json
from pathlib import Path
import sys

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
from retarget import read_tracks, write_tracks, forward
from retarget_legs import apply, donor_surface, heads, planted_travel, sole, stance, turn, unit


class Feet:
    def __init__(self, bind, rig, folder, donor_idle):
        self.names = bind['names']
        self.rest = np.asarray(bind['heads'])
        self.scan = np.asarray(bind['standingHeads'])
        self.base = np.asarray(rig['rest']).reshape(-1, 3)
        self.base_idle = heads(donor_idle, self.base)[0]
        self.parents = rig['parent']
        self.donor = donor_surface(folder)
        points, joints, weights, dominant = self.donor
        self.feet = {}
        self.donor_idle = donor_idle[0]
        for end in ('hind', 'fore'):
            for side in ('l', 'r'):
                hip, knee, foot = [self.names.index(f'{end}_{part}_{side}') for part in ('upper','lower','foot')]
                pad = np.array(bind['soles'][self.names[foot]])
                # The centre of the bottom band witnesses how far the physical sole travels while planted.
                tip = pad[pad[:,1] < pad[:,1].min() + .015].mean(0)
                floor = sole(self.donor,[foot],donor_idle)[0]
                native_pad = points[(dominant==foot) & (weights[np.arange(len(weights)),(joints==foot).argmax(1)]>.995)]
                native_tip = native_pad[native_pad[:,1] < native_pad[:,1].min()+.015].mean(0) - self.base[foot]
                lengths = np.linalg.norm(np.diff(self.rest[[hip,knee,foot]],axis=0),axis=1)
                self.feet[foot] = hip,knee,pad,tip,native_tip,floor,lengths

    def use_shoes(self, low, bind_heads):
        with np.load(low,allow_pickle=False) as archive:
            p,j,w = (archive[k] for k in ('points','joints','weights'))
            # The low may list added joints; count each vertex's joints by name in the family order.
            if 'bones' in archive.files:
                lookup = np.array([self.names.index(n) if n in self.names else -1 for n in archive['bones'].tolist()])
                j = lookup[j]
        for foot,values in self.feet.items():
            hip,knee,_,tip,native_tip,floor0,lengths = values
            shape = np.unique(p[(j[:,0]==foot)&(w[:,0]>.9999)]-bind_heads[foot],axis=0)
            hull = shape[ConvexHull(shape).vertices] @ self.donor_idle[foot,:,:3].T
            self.feet[foot] = hip,knee,hull,tip,native_tip,floor0,lengths

    def solve(self, name, native, frames, footfalls, survey=False):
        donor = heads(native,self.base)
        at = heads(frames,self.rest)
        targets, scan_contacts, native_contacts = {}, {}, {}
        max_root = np.zeros(len(frames))
        for foot,(hip,knee,pad,tip,native_tip,floor0,lengths) in self.feet.items():
            world = native[:,foot,:,:3]
            delta = world @ self.donor_idle[foot,:,:3].T
            contact = donor[:,foot] + apply(world,native_tip)
            contact0 = self.base_idle[foot] + self.donor_idle[foot,:,:3] @ native_tip
            spin = native[:,0,:,:3] @ self.donor_idle[0,:,:3].T
            if name in footfalls:
                target = self.scan[foot] + tip + contact-contact0 - apply(delta,tip)
            else:
                native_line = contact - donor[:,hip]
                reference = self.scan[foot] + tip-self.scan[hip] - (contact0-self.base_idle[hip])
                target = at[:,hip] + native_line + apply(spin,reference) - apply(delta,tip)
            # The scanned ankle carries a differently shaped foot even when the contact point agrees.
            if 'swim' not in name:
                floor = sole(self.donor,[foot],native)
                if survey:
                    floor = floor - floor0 + self.scan[foot,1] + pad[:,1].min()
                else:
                    floor = np.maximum(.004,floor)
                target[:,1] = floor - (delta[:,1] @ pad.T).min(1)
            span = target - at[:,hip]
            reach = np.sqrt(lengths @ lengths + 2*np.prod(lengths)*np.cos(np.radians(15)))
            horizontal = np.sum(span[:,[0,2]]**2,axis=1)
            if (horizontal >= reach**2).any():
                if name in footfalls:
                    raise ValueError(f'{name}: foot trajectory exceeds horizontal leg reach')
                scale = np.minimum(1,reach*.985 / np.sqrt(np.maximum(horizontal,1.e-12)))
                span[:,[0,2]] *= scale[:,None]
                target[:,[0,2]] = at[:,hip][:,[0,2]] + span[:,[0,2]]
                horizontal = np.sum(span[:,[0,2]]**2,axis=1)
            bound = span[:,1] + np.sqrt(np.maximum(0,reach**2-horizontal))
            max_root = np.minimum(max_root,bound)
            targets[foot] = target
            frames[:,foot,:,:3] = world
            scan_contacts[foot] = target + apply(delta,tip)
            native_contacts[foot] = contact
        # Ease the body onto a reach limit before the limiting keyframe, then lift it away.
        dist = np.abs(np.arange(len(max_root))[:,None] - np.arange(len(max_root)))
        if name in footfalls:
            dist = np.minimum(dist,len(max_root)-dist)
        envelope = (max_root+.006*dist**2).min(1)
        smooth = gaussian_filter1d(envelope,1.1,mode='wrap' if name in footfalls else 'nearest')
        shift = smooth - max(0,np.max(smooth-max_root))
        at[:,:,1] += shift[:,None]
        rows = []
        for foot,(hip,knee,pad,tip,native_tip,floor0,lengths) in self.feet.items():
            origin,target = at[:,hip],targets[foot]
            direction = unit(target-origin)
            distance = np.linalg.norm(target-origin,axis=1)
            if name in footfalls and (distance > lengths.sum()+1.e-6).any():
                raise ValueError(f'{name}: planted foot cannot reach its target')
            distance = np.clip(distance,abs(lengths[0]-lengths[1])+1.e-5,lengths.sum()-1.e-5)
            target = origin + distance[:,None]*direction
            a,b = lengths
            along = (a*a-b*b+distance*distance)/(2*distance)
            across = np.sqrt(np.maximum(0,a*a-along*along))
            axis = unit(donor[:,foot]-donor[:,hip])
            limb = donor[:,knee]-donor[:,hip]
            native_pole = unit(limb - (limb*axis).sum(1)[:,None]*axis)
            pole = apply(turn(axis,direction),native_pole)
            bend = origin + along[:,None]*direction + across[:,None]*pole
            for bone,child,segment in ((hip,knee,bend-origin),(knee,foot,target-bend)):
                initial = apply(native[:,bone,:,:3],self.rest[child]-self.rest[bone])
                frames[:,bone,:,:3] = turn(initial,segment) @ native[:,bone,:,:3]
            at[:,knee],at[:,foot] = bend,target
            if name in footfalls:
                planted = stance(footfalls[name],len(frames),foot)
                residual = scan_contacts[foot]-native_contacts[foot]
                residual -= residual[planted].mean(axis=0)
                bent = np.degrees(np.arccos(np.clip(((bend-origin)*(target-bend)).sum(1)/(a*b),-1,1)))
                retained = np.sum(unit(bend-origin-along[:,None]*direction)*pole,axis=1)
                rows.append([name,self.names[foot],int(planted.sum()),np.max(np.linalg.norm(residual[planted][:,[0,2]],axis=1)),
                             float(bent.min()),float(retained.min()),float(np.max(np.abs(shift)))])
        frames[...,3] = at-np.einsum('fbij,bj->fbi',frames[...,:3],self.rest)
        stride = planted_travel({i:scan_contacts[i][:,2] for i in self.feet},footfalls[name]) if name in footfalls else None
        return frames,rows,stride,shift


def neck_reflex(local, names, source, out, clip):
    # The two forward plate sockets limit the sweep; the free distal neck carries the remaining head turn.
    first, second, end = [names.index(f'neck_{i}') for i in (1, 2, 3)]
    combined = local[:,first] @ local[:,second] @ local[:,end]
    for bone in (first,second):
        turn = Rotation.from_matrix(local[:,bone]).as_rotvec()
        turn[:,1] *= .15
        local[:,bone] = Rotation.from_rotvec(turn).as_matrix()
    local[:,end] = (local[:,first] @ local[:,second]).transpose(0,2,1) @ combined
    # Keep the exact decoded donor values outside this measured correction.
    path = out/'layers'
    path.mkdir(exist_ok=True)
    raw = np.fromfile(source/(clip+'.rot.f32'),'<f4').reshape(-1,len(names),4)
    for bone in (first,second,end):
        q = Rotation.from_matrix(local[:,bone]).as_quat()
        raw[:,bone] = q*np.where((q*raw[:,bone]).sum(axis=1,keepdims=True)<0,-1.,1.)
    raw.tofile(path/(clip+'.rot.f32'))


def build_motion(bind,rig,donor,out,low=None,shoe_heads=None):
    names,parents = rig['names'],np.asarray(rig['parent'])
    base = np.asarray(rig['rest']).reshape(-1,3)
    rest = np.asarray(bind['heads'])
    spec = json.loads((donor/'clips.json').read_text())
    idle,roots = read_tracks(donor,'idle',len(names))
    offsets = np.tile(np.eye(3),(len(names),1,1))
    for bone,_,_,deg in bind['pitch']:
        offsets[names.index(bone)] = Rotation.from_rotvec([np.radians(deg),0,0]).as_matrix()
    feet = Feet(bind,rig,donor,forward(idle[:1],roots[:1],base,parents))
    standing = feet.solve('idle',forward(idle[:1],roots[:1],base,parents),
                          forward(offsets@idle[:1],roots[:1],rest,parents),{},survey=True)[0][0]
    if low is not None:
        feet.use_shoes(low,rest if shoe_heads is None else shoe_heads)
    trials,root_offsets,strides = [],{},spec['strides'].copy()
    for clip in spec['clips']:
        name = clip['name']
        local,roots = read_tracks(donor,name,len(names))
        if name in ('attack','attack_right','impale_in','impale_hold','impale_out'):
            neck_reflex(local,names,donor,out,name)
        native = forward(local,roots,base,parents)
        frames,rows,stride,shift = feet.solve(name,native,forward(offsets@local,roots,rest,parents),spec['footfalls'])
        trials.extend(rows)
        root_offsets[name] = [float(shift.min()),float(shift.max())]
        if stride is not None:
            strides[name] = round(stride,6)
        write_tracks(out,name,frames,rest,parents)
    (out/'clips.json').write_text(json.dumps(dict(clips=spec['clips'],footfalls=spec['footfalls'],strides=strides)))
    (out/'posture.json').write_text(json.dumps(dict(angles=bind['pitch'],rootOffsets=root_offsets),indent=2)+'\n')
    with (out/'leg-trial.csv').open('w',newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['clip','foot','planted_frames','max_horizontal_path_error_m','min_knee_flex_deg',
                         'min_native_bend_dot','max_body_crouch_m','stride_from_plants_m'])
        for row in trials:
            writer.writerow([*row,strides[row[0]]])
    return standing
