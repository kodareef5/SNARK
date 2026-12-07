"""Find short terminal-pad offsets in the volume swept by the articulated outer armour."""
import argparse
import json
from pathlib import Path
import sys

import numpy as np
from scipy.ndimage import distance_transform_edt
from scipy.signal import fftconvolve

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from fitted_clearance import earliest_exit, gaps, relative, surfaces
from motion_mesh import Mesh

STEP = .003
GRID_CLEARANCE = .035
FOOT_CLEARANCE = .0308
MINIMUM_CLEARANCE = .0304


def swept_faces(poses, pad, armour, lower, upper):
    faces = []
    centre = (lower+upper)/2
    radius = (upper-lower)/2
    for item in armour:
        inv = relative(poses,pad.bone,item.bone)
        pos = inv[:,:,:3] @ centre + inv[:,:,3]
        extent = abs(inv[:,:,:3]) @ radius
        reachable = ((pos + extent >= item.lo) & (pos - extent <= item.hi)).all(1)
        if not reachable.any():
            continue
        # Matrices in one cell move any nearby shingle by less than two grid cells.
        key = np.column_stack((pos[reachable]/.002, inv[reachable,:,:3].reshape(-1,9)/.008)).round().astype('i4')
        _, pick = np.unique(key,axis=0,return_index=True)
        pick = np.flatnonzero(reachable)[pick]
        low, high = (pos[pick]-extent[pick]).min(0), (pos[pick]+extent[pick]).max(0)
        xyz = item.mesh.points[item.mesh.faces]
        keep = ((xyz.min(1)<=high) & (xyz.max(1)>=low)).all(1)
        piece = xyz[keep]
        m = relative(poses[pick],item.bone,pad.bone)
        for t in m:
            moved = piece @ t[:,:3].T + t[:,3]
            hit = ((moved.min(1)<=upper) & (moved.max(1)>=lower)).all(1)
            if hit.any():
                faces.append(moved[hit])
    return np.vstack(faces)


def voxel_surface(mesh, low, size):
    mesh.start_grid(low,STEP,size)
    mesh.include_pose()
    _,occupied,_ = mesh.finish_grid(size)
    return occupied


def solve(poses,pad,armour,witness,axis):
    margin = .115
    low = pad.lo-margin
    size = np.ceil((pad.hi+margin-low)/STEP).astype('i4')+1
    facets = swept_faces(poses,pad,armour,low,low+size*STEP)
    # The welded swept surface is only used to mark cells. It need not form a closed solid.
    points, indices = np.unique(facets.reshape(-1,3).round(7),axis=0,return_inverse=True)
    shell = Mesh(pad.mesh.queries,points,indices.reshape(-1,3))
    blocked = voxel_surface(shell,low,size)
    metres = distance_transform_edt(~blocked.astype(bool))*STEP
    seed = voxel_surface(pad.mesh,low,size)
    cells = np.stack(np.where(seed),axis=1)
    lo, hi = cells.min(0),cells.max(0)
    footprint = seed[tuple(slice(a,b+1) for a,b in zip(lo,hi))]
    # FFT correlation tests every translation of the entire rasterised pad, including its boundary.
    overlap = fftconvolve((metres < GRID_CLEARANCE).astype('f4'),footprint[::-1,::-1,::-1].astype('f4'),mode='valid')
    options = np.column_stack(np.where(overlap<.25))
    shifts = (options-lo)*STEP
    norm = np.linalg.norm(shifts,axis=1)
    within = (norm<.085) & (shifts@axis < .012)
    choices = np.flatnonzero(within)
    choices = choices[np.argsort(norm[choices],kind='stable')]
    start = pad.mesh.points.copy()
    prior = None
    for k in choices:
        shift = shifts[k]
        if prior is not None and np.linalg.norm(shift-prior)<.004:
            continue
        if not earliest_exit(poses[:1],pad,witness+shift,armour,axis)[0]:
            prior = shift
            continue
        # The raster gives an interior seed. Lift it back along this line to the metric limit.
        original = pad.mesh
        left, right = 0., 1.
        identity = np.column_stack([np.eye(3),np.zeros(3)])
        for _ in range(12):
            mid = (left+right)/2
            identity[:,3] = mid*shift
            original.pose(identity)
            if original.distance(shell,.05)>=FOOT_CLEARANCE:
                right=mid
            else:
                left=mid
        original.pose(np.column_stack([np.eye(3),np.zeros(3)]))
        shift = shift*right
        moved = Mesh(original.queries,start+shift,original.faces)
        pad.mesh = moved
        pad.lo += shift
        pad.hi += shift
        pad.centre += shift
        clearance = np.full(len(poses),.08)
        for item in armour:
            clearance = gaps(poses,pad,item,clearance)
        pad.mesh = original
        pad.lo -= shift
        pad.hi -= shift
        pad.centre -= shift
        if clearance.min() >= MINIMUM_CLEARANCE:
            votes = np.zeros(len(poses),int)
            for skew in ([0,0,0],[.17,0,.09],[-.12,0,-.21]):
                ray = axis+skew
                votes += earliest_exit(poses,pad,witness+shift,armour,ray/np.linalg.norm(ray))
            if votes.min()>=2:
                return shift,float(clearance.min()),len(facets)
        prior=shift
    raise ValueError(f'No seated pad among {len(choices)} candidates')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scratch',type=Path)
    parser.add_argument('--only',type=int)
    parser.add_argument('--applied',type=Path,help='Previously applied standing offsets, to recover the surveyed seed')
    parser.add_argument('--motion',type=Path,help='Directory containing packed review matrices')
    args=parser.parse_args()
    folder = args.scratch
    review = args.motion or folder/'review'
    pack = json.loads((review/'pack.json').read_text())
    _,pads,armour,axes,witnesses,packed,_ = surfaces(folder,review,pack,before_pack=True)
    if 'face_pad' in np.load(folder/'low0.npz'):
        if any(p is None for p in packed):
            raise ValueError('A reconstructed L0 terminal pad is missing')
        pads, witnesses = packed, [pad.witness for pad in packed]
    paths = [p/(name+'.f32') for p in sorted(review.glob('subframes*')) for name in pack['clips']]
    poses=np.concatenate([np.fromfile(p,'<f4').reshape(-1,len(pack['names']),3,4) for p in paths]).astype('f8')
    assembly=np.load(folder/'high.npz')['assembly_pose']
    applied = json.loads(args.applied.read_text()) if args.applied else {}
    output = folder/(f'foot-offset-{args.only:02d}.json' if args.only is not None else 'feet-offsets.json')
    report = {}
    for i,pad in enumerate(pads):
        if args.only is not None and i!=args.only:
            continue
        name = f'plate_{i:02d}'
        if name in applied:
            old = assembly[pad.bone,:,:3].T @ applied[name]
            pad.mesh = Mesh(pad.mesh.queries,pad.mesh.points-old,pad.mesh.faces)
            pad.lo -= old
            pad.hi -= old
            pad.centre -= old
            witnesses[i] = witnesses[i]-old
        shift,depth,count = solve(poses,pad,armour,witnesses[i],axes[i])
        report[f'plate_{i:02d}'] = dict(bindM=shift.tolist(),standingM=(assembly[pad.bone,:,:3]@shift).tolist(),
                                        clearanceM=depth)
        print(i, shift, depth, 'swept faces',count,flush=True)
        output.write_text(json.dumps(report,indent=2)+'\n')


if __name__=='__main__':
    main()
