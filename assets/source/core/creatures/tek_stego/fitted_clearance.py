"""Measure the decoded rigid plate castings and their concealed pads on the packed motion."""
import argparse
import json
from pathlib import Path
import sys
import subprocess
import tempfile

import numpy as np
from scipy.spatial import cKDTree
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from motion_check import interior_witness, motion_levers
from motion_mesh import Mesh, MotionQueries

# Repeated carrier/mode matrices agree to micrometres after taking out the common parent.
MATRIX_DIGITS = 6
ROUNDING_METRES = .00002


class Casting:
    def __init__(self, worker, bone, points, faces, ray_scene=False):
        self.bone = bone
        self.mesh = Mesh(worker, points, faces)
        self.face_count = len(faces)
        self.lo, self.hi = self.mesh.points.min(0), self.mesh.points.max(0)
        self.centre = (self.lo+self.hi)/2
        self.radius = (self.hi-self.lo)/2
        if ray_scene:
            self.scene = EmbreeScene()
            ids, local = np.unique(faces, return_inverse=True)
            self.embree = TriangleMesh(self.scene, points[ids].astype('f4'), local.reshape(-1,3).astype('i4'))

    def bounds(self, affine):
        xyz = affine[:, :, :3] @ self.centre + affine[:, :, 3]
        span = abs(affine[:, :, :3]) @ self.radius
        return xyz - span, xyz + span


def relative(poses, source, target):
    a, b = poses[:,source], poses[:,target]
    inverse = b[:,:,:3].transpose(0,2,1)
    return np.concatenate([inverse @ a[:,:,:3], inverse @ (a[:,:,3:] - b[:,:,3:])], axis=2)


def gaps(poses, moving, fixed, limit):
    transforms = relative(poses, moving.bone, fixed.bone)
    low, high = moving.bounds(transforms)
    lower = np.linalg.norm(np.maximum(np.maximum(low-fixed.hi,fixed.lo-high),0.), axis=1)
    result = np.broadcast_to(limit, lower.shape).copy()
    choice = np.flatnonzero((result>0) & (lower < result+ROUNDING_METRES))
    if len(choice):
        matrices, inverse = np.unique(transforms[choice].reshape(-1,12).round(MATRIX_DIGITS),axis=0,return_inverse=True)
        limits = np.zeros(len(matrices))
        np.maximum.at(limits, inverse, result[choice])
        d = moving.mesh.series(fixed.mesh, matrices.reshape(-1,3,4), limits)
        result[choice] = np.minimum(result[choice],d[inverse])
    return result


def earliest_exit(poses, plate, witness, armour, axis):
    nearest = np.full(len(poses), np.inf)
    inside = np.zeros(len(poses), bool)
    for item in armour:
        matrix = relative(poses,plate.bone,item.bone)
        origin = matrix[:,:,:3] @ witness + matrix[:,:,3]
        direction = matrix[:,:,:3] @ axis
        hit = item.scene.run(np.ascontiguousarray(origin,dtype='f4'), np.ascontiguousarray(direction,dtype='f4'), output=1)
        choose = (hit['primID'] >= 0) & (hit['tfar'] < nearest)
        nearest[choose] = hit['tfar'][choose]
        inside[choose] = np.sum(hit['Ng'][choose]*direction[choose],axis=1)>0
    return inside


def matched_sources(points, faces, owners, low):
    original = low['points'][low['tri']].astype('f8')
    source_bones = low['joints'][low['tri'][:,0],0]
    tree = cKDTree(original.mean(1))
    source = np.empty(len(faces),int)
    worst = 0.
    # Matching geometry first also handles liners whose strongest weight changes after packing.
    for at in range(0,len(faces),512):
        sl = slice(at,at+512)
        packed = points[faces[sl]]
        candidates = tree.query(packed.mean(1),k=min(24,len(original)))[1]
        corners = original[candidates]
        errors = [np.linalg.norm(np.roll(corners,i,axis=2)-packed[:,None],axis=3).max(2) for i in range(3)]
        errors = np.min(errors,axis=0)
        rows = np.arange(len(packed))
        tie = 1.e-10 * (source_bones[candidates] != owners[sl,None])
        best = (errors+tie).argmin(1)
        worst = max(worst,errors[rows,best].max())
        source[sl] = candidates[rows,best]
    if worst > .002:
        raise ValueError(f'Packed triangles differ from the source by {worst:.5f} m')
    return source, float(worst)


def surfaces(scratch, review, pack, before_pack=False):
    worker = MotionQueries()
    names = pack['names']
    low = dict(np.load(scratch/'low0.npz',allow_pickle=False))
    if before_pack:
        points, tri = low['points'], low['tri']
        joints, weights = low['joints'], low['weights']
        owner = joints[tri[:,0],0]
        source, mismatch = np.arange(len(tri)), 0.
    else:
        points = np.fromfile(review/'rest.f32','<f4').reshape(-1,3)
        tri = np.fromfile(review/'tri.u32','<u4').reshape(-1,3)
        joints = np.fromfile(review/'joints.u8','u1').reshape(-1,4)
        weights = np.fromfile(review/'weights.f32','<f4').reshape(-1,4)
        owner = joints[tri[:,0],0]
        source, mismatch = matched_sources(points,tri,owner,low)
    limit = int(low.get('joint_skin_start',len(low['tri'])))
    rigid = source < limit
    if not np.all(weights[tri[rigid],0]==1) or not np.all(joints[tri[rigid],0]==owner[rigid,None]):
        raise ValueError('An outer armour casting has flexible vertices')
    tri, owner, source = tri[rigid], owner[rigid], source[rigid]
    outer = source < int(low['exterior_count'])
    low_source = low['face_source'][source]
    high = np.load(scratch/'high.npz',allow_pickle=False)
    high_plate, src = high['face_plate'], high['face_source']
    hi_tri, hi_points = high['tri'], high['points']
    assembly = high['assembly_pose']
    ids = [names.index(f'plate_{i:02d}') for i in range(16)]
    plates, feet, axes, witnesses, packed_caps = [], [], [], [], []
    for i,bone in enumerate(ids):
        plates.append(Casting(worker,bone,points,tri[owner==bone]))
        pad = hi_tri[(high_plate==i) & (src==-1)]
        cap = Casting(worker,bone,hi_points,pad)
        feet.append(cap)
        witnesses.append(interior_witness(hi_points,pad))
        # The correction was made in the standing frame. Map upwards into bind space.
        axes.append(assembly[bone,:,:3].T @ [0.,1.,0.])
        if 'face_pad' in low:
            matches = (owner==bone) & low['face_pad'][source].astype(bool)
        else:
            matches = (owner==bone) & outer & (low_source>=0) & (src[low_source]==-1)
        packed_cap = Casting(worker,bone,points,tri[matches]) if matches.any() else None
        if packed_cap:
            # A packed cap may be a triangle fan with corners duplicated at its texture seams.
            xyz = points[tri[matches]].astype('f8')
            index = np.linalg.norm(np.cross(xyz[:,1]-xyz[:,0],xyz[:,2]-xyz[:,0]),axis=1).argmax()
            packed_cap.witness = np.array([.217,.389,.394]) @ xyz[index]
        packed_caps.append(packed_cap)
    armour = [Casting(worker,bone,points,tri[(owner==bone) & outer],True)
              for bone in np.unique(owner[outer]) if bone not in ids]
    return plates, feet, armour, axes, witnesses, packed_caps, mismatch


def worst(values):
    flat = np.unravel_index(np.argmin(values),values.shape)
    return dict(metres=round(float(values[flat]),7), frame=float(flat[0])/2, plate=int(flat[1]))


def evaluate(poses, plates, feet, armour, axes, witnesses, packed_caps):
    n = len(poses)
    pair_limit = .23
    pairs = [(i,j) for i in range(16) for j in range(i+1,16)]
    pair = np.full((n,len(pairs)), pair_limit)
    for k,(i,j) in enumerate(pairs):
        pair[:,k] = gaps(poses,plates[i],plates[j],pair_limit)
    floor = np.full((n,16),.18)
    decimated = floor.copy()
    contact = np.full((n,16),.06)
    inside = np.zeros((n,16),bool)
    packed_inside = np.zeros((n,16),bool)
    for i,(plate,cap) in enumerate(zip(plates,feet)):
        # Start at the joint nearest the base. A confirmed intersection costs no further narrow-phase work.
        order = sorted(armour,key=lambda item:np.linalg.norm(np.maximum(np.maximum(cap.lo-item.hi,item.lo-cap.hi),0.)))
        for item in order:
            floor[:,i] = gaps(poses,cap,item,floor[:,i])
            if packed_caps[i] is not None:
                decimated[:,i] = gaps(poses,packed_caps[i],item,decimated[:,i])
            if np.any(contact[:,i]>0):
                contact[:,i] = gaps(poses,plate,item,contact[:,i])
        # Three directions vote on a connected underside; voids between loose scales may face either way.
        votes = np.zeros(n,int)
        packed_votes = np.zeros(n,int)
        for skew in ([0,0,0],[.17,0,.09],[-.12,0,-.21]):
            up = np.asarray(axes[i]) + skew
            axis = up/np.linalg.norm(up)
            votes += earliest_exit(poses,plate,witnesses[i],armour,axis)
            if packed_caps[i]:
                packed_votes += earliest_exit(poses,plate,packed_caps[i].witness,armour,axis)
        inside[:,i] = votes >= 2
        packed_inside[:,i] = packed_votes >= 2
    return pairs, pair, floor, decimated, contact, inside, packed_inside


def angular_rates(track, times):
    keys = np.array(track['rot']).reshape(track['frames'],-1,4)
    keys /= np.linalg.norm(keys,axis=2,keepdims=True)
    if track['loop']:
        at = times % len(keys)
        after = (times+1) % len(keys)
    else:
        at = np.minimum(times,len(keys)-1)
        after = np.minimum(times+1,len(keys)-1)
    cosine = np.abs(np.sum(keys[at]*keys[after],axis=2)).clip(0,1)
    # The midpoint of nlerp gives the maximum angular speed over its entire key interval.
    return 4*np.tan(np.arccos(cosine)/2)


def between_keys(name, distances, channels, levers):
    tracks = channels['byName']
    track = tracks[name]
    time = np.arange(len(distances)-(0 if track['loop'] else 1))
    if not len(time):
        return max(0.,float(distances.min())-2*ROUNDING_METRES)
    keys = time//2
    rates = angular_rates(track,keys)
    # Products of local rotations add angular speed bounds, even when two turns cancel.
    if name in channels['modes'] or name.startswith(('attack','impale')) or name in ('torpor_eat','flinch'):
        base = 'torpor_idle' if name=='torpor_eat' else 'idle'
        rates += angular_rates(tracks[base],keys)
    if name=='plate_switch':
        turns = []
        for mode in channels['modes']:
            quat = np.array(tracks[mode]['rot']).reshape(-1,4)
            w = np.abs(quat[:,3]/np.linalg.norm(quat,axis=1)).clip(0,1)
            turns.append(4*np.tan(np.arccos(w)/2))
        # Both mode weights follow a smoothstep with maximum slope 1.5 / duration.
        rates += np.sort(turns,axis=0)[-2:].sum(0)*1.5/channels['switchTicks']
    velocity = rates @ levers.T
    lower = (distances[time]+distances[(time+1)%len(distances)])/2 - .25*velocity
    if track['loop'] or name in ('torpor_eat','flinch'):
        # At a carrier wrap or layer removal only the preceding sample bounds its one-sided limit.
        lower[-1] = distances[time[-1]] - .5*velocity[-1]
    return max(0.,float(lower.min())-2*ROUNDING_METRES)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scratch',type=Path)
    parser.add_argument('--only',help='Measure a single clip')
    parser.add_argument('--pack',type=Path,default=HERE/'tek_stego.snpk')
    args = parser.parse_args()
    review = args.scratch/'review'
    pack = json.loads((review/'pack.json').read_text())
    with tempfile.TemporaryDirectory() as temp:
        source = Path(temp)/'channels.json'
        subprocess.run(['bun',str(HERE/'motion_clips.ts'),str(args.pack),str(source),'--all'],check=True)
        channels = json.loads(source.read_text())
    if channels['pack'] != pack['sha256']:
        raise ValueError('The reference pack changed after the review poses were exported')
    channels['byName'] = {row['name']:row for row in channels['clips']}
    components = surfaces(args.scratch,review,pack)
    *geometry, mismatch = components
    paths = sorted(review.glob('subframes*'))
    if not paths or not (review/'subframes').is_dir():
        raise ValueError('The half-frame review matrices are missing')
    result = dict(packSha256=pack['sha256'], maximumTriangleMatchErrorM=mismatch,
                  measurement='Decoded L0 triangles at every packed key and half key. All 120 plate pairs are checked. Pair distances are capped at 0.23 m and foot distances at 0.18 m. The outer armour excludes recessed casting closures and the joint liner.',
                  containment='Three upward nearest-hit rays vote on a witness on each terminal pad. A positive exit witness plus a strictly positive distance from the entire connected cap to the outer armour places the floor inside.',
                  highReference='HighCap measures the original corrected-scan floor against the moving L0 armour. PackedCap measures the reconstructed metal foot that actually draws.',
                  betweenFrames='Subtract half-interval travel of each point below the joints’ common ancestor. Rates bound packed nlerp, moving carriers and both smoothstep mode weights. A one-sided limit covers carrier wraps and layer removal. Relative-matrix reuse tolerance is 0.02 mm.',
                  packedTerminalCapFaces=[c.face_count if c else 0 for c in geometry[-1]],
                  clips={})
    names = pack['names']
    all_clips = list(pack['clips'])
    clip_paths = [(p,name,p/(name+'.f32')) for p in paths for name in all_clips if not args.only or name==args.only]
    lengths, poses = [], []
    for folder,name,path in clip_paths:
        track = np.fromfile(path,'<f4').reshape(-1,len(names),3,4)
        lengths.append(len(track))
        poses.append(track)
    # Shared modes and constant carriers are queried once across the entire audit.
    poses = np.concatenate(poses).astype('f8')
    print(f'Measuring {len(poses)} half-frame poses over {len(clip_paths)} tracks',flush=True)
    pairs, pair, floor, packed, contact, inside, packed_inside = evaluate(poses,*geometry)
    heads = np.array(channels['rest']).reshape(-1,3)
    bones = [p.bone for p in geometry[0]]
    radii = [np.linalg.norm(p.mesh.points-heads[p.bone],axis=1).max() for p in geometry[0]]
    levers = motion_levers(bones,channels['parent'],heads,radii,pairs)
    start = 0
    for (folder,name,_), n in zip(clip_paths,lengths):
        sl = slice(start,start+n)
        start += n
        mode = folder.name.removeprefix('subframes').lstrip('-') or 'default'
        key = name if mode=='default' else mode+'/'+name
        def closest_pair(indices):
            row = worst(pair[sl][:,indices])
            row['plates'] = list(pairs[indices[row.pop('plate')]])
            return row
        closest = closest_pair(range(len(pairs)))
        adjacent = closest_pair([i for i,(a,b) in enumerate(pairs) if b-a==1])
        same_row = closest_pair([i for i,(a,b) in enumerate(pairs) if b-a==2])
        feet = worst(floor[sl])
        cap = worst(packed[sl])
        opening = worst(-contact[sl])
        opening['metres'] = -opening['metres']
        rows = []
        for i in range(16):
            witness = np.flatnonzero(~inside[sl,i])
            packed_witness = np.flatnonzero(~packed_inside[sl,i])
            rows.append(dict(plate=i, highCapToArmourM=round(float(floor[sl,i].min()),7),
                             highCapFrame=float(floor[sl,i].argmin())/2,
                             packedCapToArmourM=round(float(packed[sl,i].min()),7) if geometry[-1][i] else None,
                             packedCapFrame=float(packed[sl,i].argmin())/2 if geometry[-1][i] else None,
                             packedExteriorWitnesses=len(packed_witness) if geometry[-1][i] else None,
                             firstPackedExteriorFrame=float(packed_witness[0])/2 if geometry[-1][i] and len(packed_witness) else None,
                             maxPlateToBackGapM=round(float(contact[sl,i].max()),7), exteriorWitnesses=len(witness),
                             firstExteriorFrame=float(witness[0])/2 if len(witness) else None))
        crossings = np.argwhere(pair[sl] < ROUNDING_METRES)
        result['clips'][key] = dict(samples=n, closestPair=closest, nextStation=adjacent, nextInRow=same_row,
            crossingSamples=len(crossings), continuousPairLowerBoundM=round(between_keys(name,pair[sl],channels,levers),7),
            firstCrossing=dict(plates=list(pairs[crossings[0,1]]),frame=float(crossings[0,0])/2) if len(crossings) else None,
            minimumHighCapCover=feet, minimumPackedCapCover=cap, largestPlateGap=opening, feet=rows)
    clips = result['clips']
    result['summary'] = dict(tracks=len(clips),poses=sum(c['samples'] for c in clips.values()),
                             crossingSamplePairs=sum(c['crossingSamples'] for c in clips.values()),
                             uncoveredSamples=sum(f['packedExteriorWitnesses'] or 0 for c in clips.values() for f in c['feet']))
    result['summary']['continuousPairLowerBoundM'] = min(c['continuousPairLowerBoundM'] for c in clips.values())
    for metric in ('closestPair','nextStation','nextInRow','minimumHighCapCover','minimumPackedCapCover','largestPlateGap'):
        pick = max if metric=='largestPlateGap' else min
        key = pick(clips, key=lambda name:clips[name][metric]['metres'])
        result['summary'][metric] = dict(clip=key, **clips[key][metric])
    output = review/('plates-'+args.only+'.json' if args.only else 'plates.json')
    output.write_text(json.dumps(result,indent=2)+'\n')
    print(output,flush=True)


if __name__=='__main__':
    main()
