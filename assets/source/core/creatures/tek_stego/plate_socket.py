"""Shape the concealed metal against the lower envelope of the animated armour."""

import json
import subprocess
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt, minimum_filter1d
from scipy.spatial import cKDTree

from plate_cuts import cap_triangles
from motion_check import Back, IDENTITY, Mesh, distance_library, intervals, proxy_rest

HERE = Path(__file__).resolve().parent


def tapered_pad(points, allowed, low, step, minimum_taper):
    xz = points[:,[0,2]].astype('f8')
    centre = (xz.min(0)+xz.max(0))*.5
    slope = np.linalg.lstsq(np.column_stack([xz,np.ones(len(xz))]),points[:,1],rcond=None)[0]
    nx,ny,nz = allowed.shape
    # All voxels crossed by the plane within one projected cell must have full clearance.
    vertical = int(np.ceil(.5*(abs(slope[0])+abs(slope[1]))))
    positive = minimum_filter1d(allowed.view('u1'),size=2*vertical+1,axis=1,mode='constant',cval=0)
    xi,zi = np.mgrid[:nx,:nz]
    xx,zz = low[0]+(xi+.5)*step,low[2]+(zi+.5)*step
    plane = xx*slope[0]+zz*slope[1]+slope[2]
    # The pad stays under the casting. Narrow roots may steer into the thicker adjoining scale.
    can = (abs(xx-centre[0])<.075) & (abs(zz-centre[1])<min(.132,np.ptp(xz[:,1])*.42))
    bias = np.hypot(xx-centre[0],zz-centre[1])
    polygons = []
    if not 0 < minimum_taper <= 1:
        raise ValueError('The foot taper must lie between zero and one')
    scales = sorted({s for s in (1.,.8,.65,.5,.4,.35,minimum_taper) if s>=minimum_taper},reverse=True)
    for scale in scales:
        rel = (xz-centre)*scale/step
        radius = np.ceil(np.max(abs(rel),axis=0)).astype(int)+2
        polygon = np.zeros(tuple(2*radius+1),'u1')
        hull = cv2.convexHull(np.rint((rel+radius)[:,::-1]*256).astype('i4'))
        cv2.fillConvexPoly(polygon,hull,1,shift=8)
        polygon = cv2.dilate(polygon,np.ones((3,3),'u1'))
        polygons.append((scale,polygon))
    best = None
    for shift in np.arange(.012,-.40,-step):
        y = np.floor((plane+shift-low[1])/step).astype(int)
        slice_ok = positive[xi,np.clip(y,0,ny-1),zi] * ((y>=0)&(y<ny))
        if not np.any(can & slice_ok.astype(bool)):
            continue
        for scale, polygon in polygons:
            # Correlation counts safe cells under the whole projected convex hull.
            total = polygon.sum()
            fits = cv2.filter2D(slice_ok.astype('f4'),-1,polygon.astype('f4'),borderType=cv2.BORDER_CONSTANT)
            choices = can & (fits>total-.25)
            if not choices.any():
                continue
            move = np.where(choices,bias,np.inf)
            j,k = np.unravel_index(move.argmin(),move.shape)
            # Prefer a short seat. A modest shift or narrowing can keep it out of a deep shingle pocket.
            cost = -shift + move[j,k]*.35 + (1-scale)*.008
            if best is None or cost<best[0]:
                best = (cost,scale,xx[j,k],zz[j,k],shift)
        if best is not None and -shift>best[0]+step:
            break
    if best is None:
        raise ValueError('The scanned armour has no solid seat with the required depth')
    _,scale,x,z,shift = best
    floor = points.copy()
    floor[:,[0,2]] = (xz-centre)*scale+[x,z]
    floor[:,1] = floor[:,[0,2]] @ slope[:2]+slope[2]+shift
    return floor,dict(taper=scale,anchorXZ=np.round([x,z],7).tolist(),verticalTravelM=round(float(-shift),7))


def finish_lift(bottom, faces, skin, movers, relative, which, posed, required):
    # The moving underside is planar. Retriangulate its actual perimeter to query the same polygon cheaply.
    edges = np.sort(np.column_stack([faces.ravel(), np.roll(faces,-1,axis=1).ravel()]),axis=1)
    edges, count = np.unique(edges,axis=0,return_counts=True)
    coarse = cap_triangles(bottom[:,[0,2]].astype('f8'),edges[count==1])
    pad = Mesh(skin.mesh.lib,bottom,coarse)
    tri = bottom[coarse].astype('f8')
    area = np.linalg.norm(np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]),axis=1)
    witness = np.array([.217,.389,.394]) @ tri[area.argmax()]
    vertical = np.array([0.,1.,0.])
    move = IDENTITY.copy()
    threshold = required+.00015
    lift = .32
    # Each pose can only reduce the upper bound. Repeat the pass after changing the height.
    for sweep in range(5):
        before = lift
        least = np.inf
        for k in which:
            posed[movers] = relative[k]
            skin.pose(posed)
            def check(h, limit):
                move[1,3] = h
                pad.pose(move)
                if not pad.lib.inside_witness(skin.mesh.ptr,witness+h*vertical,vertical):
                    return 0.
                return pad.distance(skin.mesh,limit)
            clearance = check(lift,least)
            if clearance < threshold:
                lo, hi = 0.,lift
                while hi-lo>.00012:
                    mid = (lo+hi)*.5
                    if check(mid,threshold)>=threshold:
                        lo = mid
                    else:
                        hi = mid
                lift = lo
                least = min(least,check(lift,least))
            else:
                least = min(least,clearance)
        if lift==before:
            if least < required:
                raise ValueError('The terminal foot does not lie within solid armour')
            result = bottom.copy()
            result[:,1] += lift
            return result,dict(finalLiftM=round(float(lift),7),minimumCapClearanceM=round(float(least),7))
    raise ValueError('The upper bound for the foot did not converge')


class MotionFeet:
    def __init__(self, body, plan, pack, scratch):
        scratch = Path(scratch)
        subprocess.run(['bun', str(HERE/'motion_clips.ts'), str(pack), str(scratch/'clips.json')], check=True)
        native = json.loads((scratch/'clips.json').read_text())
        self.lib = distance_library(scratch)
        self.points = body['points']
        self.faces = body['tri']
        self.low = self.points[self.faces].min(axis=1)
        self.high = self.points[self.faces].max(axis=1)
        self.bases = np.array([p['base'] for p in plan['plates']])
        left = np.array([p['side']=='left' for p in plan['plates']])
        self.bones = np.array([native['names'].index(p['bone']) for p in plan['plates']])
        parent = np.array(native['parent'])
        self.parents = parent[self.bones]
        rest = proxy_rest(np.array(native['rest']).reshape(-1,3), self.bases, self.bones, left)
        self.samples = np.concatenate([np.tile(IDENTITY, (1,len(parent),1,1))] +
                                      [intervals(c, rest, parent, 2)[1] for c in native['clips']])
        self.depth = plan['footDepth']
        self.minimum_taper = plan['minimumFootTaper']
        self.records = []

    def floor(self, index, points, faces):
        margin = np.array([.22, np.inf, .22])
        near = ((self.high >= points.min(0)-margin) & (self.low <= points.max(0)+margin)).all(axis=1)
        skin = Back(Mesh(self.lib, self.points, self.faces[near]), self.bases, self.parents)
        movers = [p[0] for p in skin.parts]
        # Relative coordinates cancel the long common pelvis and tail chains before casting rays.
        plate = self.samples[:,self.bones[index]]
        inverse = plate[:,:,:3].transpose(0,2,1)[:,None]
        other = self.samples[:,movers].copy()
        other[:,:,:,3] -= plate[:,None,:,3]
        relative = inverse @ other
        _, which = np.unique(relative.round(11).reshape(len(plate),-1), axis=0, return_index=True)
        posed = np.tile(IDENTITY, (self.samples.shape[1],1,1))
        step = .003
        radius = self.depth
        low = points.min(0).astype('f8') - [.11,.46,.15]
        high = points.max(0).astype('f8') + [.11,.15,.15]
        dims = np.ceil((high-low)/step).astype('i4')
        occupied = np.zeros(dims, dtype='u1')
        nx,ny,nz = dims
        roof = np.full((nz,nx), np.inf)
        interior = np.zeros(dims,'u1')
        self.lib.rest_interior(skin.mesh.ptr,low,step,dims,interior)
        for k in np.sort(which):
            posed[movers] = relative[k]
            skin.pose(posed)
            self.lib.height_raster(skin.mesh.ptr,low[0]+step/2,low[2]+step/2,step,nx,nz,roof)
            self.lib.armour_voxels(skin.mesh.ptr,low,step,dims,occupied)
        # Every touched voxel contains the whole triangle portion that contributed to it.
        clearance = distance_transform_edt(occupied == 0)
        levels = low[1]+(np.arange(ny)+.5)*step
        admissible = (clearance >= radius/step+np.sqrt(3)) & interior.astype(bool)
        admissible &= levels[None,:,None]<roof.T[:,None,:]-radius
        bottom, witness = tapered_pad(points,admissible,low,step,self.minimum_taper)
        bottom, exact = finish_lift(bottom,faces,skin,movers,relative,np.sort(which),posed,radius)
        self.records.append(dict(bone=f'plate_{index:02d}', uniqueRelativePoses=len(which),
                                 voxelSizeM=step, **witness, **exact))
        return bottom


def trim_casting(points, refined, faces, bottom):
    # A tapered foot may end above its old donor cut. Compress only that submerged collar.
    xz = refined[:,[0,2]].astype('f8')
    plane = np.linalg.lstsq(np.column_stack([xz,np.ones(len(xz))]),refined[:,1],rcond=None)[0]
    height = bottom[:,1]-(bottom[:,[0,2]].astype('f8') @ plane[:2]+plane[2])
    lift = max(0.,float(np.median(height))+.0008)
    if lift==0.:
        return points
    cut = points[:,[0,2]].astype('f8') @ plane[:2]+plane[2]
    fraction = np.clip((points[:,1]-cut)/(lift+.012),0,1)
    raised = points.copy()
    raised[:,1] += lift*(1-fraction)
    return raised


def make_skirt(mesh, source_points, source_rim, ring, bottom, cap, index):
    rim = cKDTree(source_rim).query(source_points, distance_upper_bound=1.e-7)[1]
    edges = np.sort(np.stack([cap, np.roll(cap,-1,axis=1)],axis=2).reshape(-1,2), axis=1)
    edges, count = np.unique(edges, axis=0, return_counts=True)
    border = {tuple(pair) for pair in edges[count == 1]}
    triangles = mesh['tri']
    strips = []
    for i in range(3):
        ids = triangles[:, [i, (i+1)%3, (i+2)%3]]
        r = rim[ids[:, :2]]
        on = (r < len(ring)).all(1)
        for vertices, (u,v) in zip(ids[on], r[on]):
            if tuple(sorted((u,v))) in border:
                strips.append((*vertices, u, v))
    if len(strips) != len(border):
        raise ValueError('The collar no longer matches its casting')
    a, b, c, u, v = np.array(strips).T
    positions = np.stack([ring[v], ring[u], bottom[u], bottom[v]], axis=1)
    # The hidden edge samples inward on the same metal triangle, including at a UV seam.
    uv = mesh['uv']
    coords = np.stack([uv[b], uv[a], .85*uv[a]+.15*uv[c], .85*uv[b]+.15*uv[c]], axis=1)
    n = np.cross(positions[:,1]-positions[:,0], positions[:,2]-positions[:,0])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1.e-20)
    tri = (np.arange(len(strips))[:,None,None]*4 + np.array([[0,1,2],[0,2,3]])).reshape(-1,3)
    return dict(points=positions.reshape(-1,3).astype('f4'), uv=coords.reshape(-1,2).astype('f4'),
                normals=np.repeat(n,4,axis=0).astype('f4'), tri=tri.astype('i4'),
                face_source=np.full(len(tri), -2, 'i4'), face_region=np.zeros(len(tri), 'u1'),
                face_plate=np.full(len(tri), index, 'i2'), face_crest=np.zeros(len(tri), bool))
