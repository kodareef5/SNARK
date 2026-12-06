"""Replay packed Stego rotations on rigid high-surface plates and temporary back weights."""
import argparse
import ctypes
import hashlib
import json
import subprocess
import tempfile
from itertools import combinations
from pathlib import Path

import numpy as np
from numpy.ctypeslib import ndpointer
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
IDENTITY = np.column_stack((np.eye(3), np.zeros(3)))


def distance_library(scratch):
    module = scratch / 'distance.so'
    subprocess.run(['c++', '-std=c++17', '-O3', '-shared', '-fPIC',
                    str(HERE / 'motion_distance.cpp'), '-o', str(module)], check=True)
    lib = ctypes.CDLL(str(module))
    doubles = ndpointer(dtype='f8', flags='C_CONTIGUOUS')
    ints = ndpointer(dtype='i4', flags='C_CONTIGUOUS')
    ptr = ctypes.c_void_p
    lib.mesh_new.argtypes = [doubles, ints, ctypes.c_int]
    lib.mesh_new.restype = ptr
    lib.armour_depth.argtypes = [ptr, doubles, ctypes.c_int, doubles, ctypes.c_double, doubles]
    lib.armour_depth.restype = None
    lib.height_raster.argtypes = [ptr, ctypes.c_double, ctypes.c_double, ctypes.c_double,
                                  ctypes.c_int, ctypes.c_int, doubles]
    lib.height_raster.restype = None
    lib.armour_voxels.argtypes = [ptr, doubles, ctypes.c_double, ints, ndpointer(dtype='u1',flags='C_CONTIGUOUS')]
    lib.armour_voxels.restype = None
    lib.rest_interior.argtypes = lib.armour_voxels.argtypes
    lib.rest_interior.restype = None
    lib.inside_witness.argtypes = [ptr, doubles, doubles]
    lib.inside_witness.restype = ctypes.c_int
    lib.mesh_free.argtypes = [ptr]
    lib.mesh_free.restype = None
    lib.mesh_move.argtypes = [ptr, doubles]
    lib.mesh_move.restype = None
    lib.mesh_pose.argtypes = [ptr, doubles]
    lib.mesh_pose.restype = None
    lib.mesh_distance.argtypes = [ptr, ptr, ctypes.c_double]
    lib.mesh_distance.restype = ctypes.c_double
    return lib


class Mesh:
    def __init__(self, lib, points, faces):
        if not len(faces):
            raise ValueError('Clearance checks need a nonempty mesh')
        ids, local = np.unique(faces, return_inverse=True)
        self.points = np.ascontiguousarray(points[ids], dtype='f8')
        self.lib = lib
        self.ptr = lib.mesh_new(self.points, np.ascontiguousarray(local, dtype='i4'), len(faces))
        self.posed = None

    def __del__(self):
        if getattr(self, 'ptr', None):
            self.lib.mesh_free(self.ptr)

    def pose(self, matrix):
        self.lib.mesh_pose(self.ptr, np.ascontiguousarray(matrix, dtype='f8'))

    def deform(self, points):
        self.posed = np.ascontiguousarray(points, dtype='f8')
        self.lib.mesh_move(self.ptr, self.posed)

    def depth(self, points, up, reach=1.):
        result = np.empty(len(points))
        self.lib.armour_depth(self.ptr, np.ascontiguousarray(points), len(points), np.ascontiguousarray(up), reach, result)
        if not np.isfinite(result).all():
            raise ValueError('A rim ray missed the surrounding armour')
        return result

    def distance(self, other, limit=100.):
        return self.lib.mesh_distance(self.ptr, other.ptr, limit)


def proxy_rest(native, bases, bones, left):
    anchors = native[bones][::-1]
    targets = bases[::-1]
    z = native[:, 2]
    domain = anchors[:, 2]
    # The dorsal stations register length. Native joint depth below the local back is preserved.
    rest = native.copy()
    rest[:, 2] += np.interp(z, domain, targets[:, 2] - domain)
    rest[:, 1] += np.interp(z, domain, targets[:, 1] - anchors[:, 1])
    left = left[::-1]
    # Average the two rows to follow the scan's curved centreline.
    rest[:, 0] += sum(np.interp(z, domain[side], targets[side, 0]) for side in (left, ~left)) / 2
    rest[bones] = bases
    return rest


def intervals(clip, rest, parents, steps):
    keys = np.array(clip['rot']).reshape(clip['frames'], len(parents), 4)
    keys /= np.linalg.norm(keys, axis=2, keepdims=True)
    next_keys = np.roll(keys, -1, axis=0)
    dot = np.sum(keys * next_keys, axis=2)
    next_keys[dot < 0] *= -1
    # The maximum angular speed of normalized linear interpolation is at its midpoint.
    radians_per_interval = 4 * np.tan(.5 * np.arccos(np.clip(abs(dot), 0, 1)))
    if not clip['loop']:
        radians_per_interval[-1] = 0
    frames = np.arange((len(keys) if clip['loop'] else len(keys) - 1) * steps + int(not clip['loop'])) / steps
    whole = frames.astype(int)
    fraction = (frames - whole)[:, None, None]
    q = keys[whole] * (1 - fraction) + next_keys[whole] * fraction
    turns = Rotation.from_quat(q.reshape(-1, 4)).as_matrix().reshape(len(frames), len(parents), 3, 3)
    positions = np.broadcast_to(rest, (len(frames),) + rest.shape).copy()
    # A common rigid root rotation and translation preserve every distance.
    turns[:, 0] = np.eye(3)
    for bone, parent in enumerate(parents):
        if parent >= 0:
            positions[:, bone] = positions[:, parent] + turns[:, parent] @ (rest[bone] - rest[parent])
            turns[:, bone] = turns[:, parent] @ turns[:, bone]
    offsets = positions - np.einsum('tbij,bj->tbi', turns, rest)
    return frames, np.concatenate((turns, offsets[:, :, :, None]), axis=3), radians_per_interval


def rim_samples(points, faces, spacing=.005):
    ids, local = np.unique(points[faces].reshape(-1,3), axis=0, return_inverse=True)
    f = local.reshape(-1, 3)
    all_edges = np.sort(np.stack((f, np.roll(f,-1,axis=1)), axis=2).reshape(-1,2), axis=1)
    edges, count = np.unique(all_edges, axis=0, return_counts=True)
    boundary = edges[count==1]
    if not len(boundary):
        raise ValueError('A plate underside needs an exposed boundary')
    starts, ends = ids[boundary[:,0]], ids[boundary[:,1]]
    steps = np.maximum(1, np.ceil(np.linalg.norm(ends-starts, axis=1)/spacing).astype(int))
    samples = [ids[np.unique(boundary)]]
    for a,b,n in zip(starts, ends, steps):
        if n>1:
            samples.append(a + np.arange(1,n)[:,None] / n * (b-a))
    return np.vstack(samples).astype('f8')


def cap_samples(points, faces, spacing=.01):
    samples = [np.unique(points[faces].reshape(-1,3), axis=0)]
    for triangle in points[faces].astype('f8'):
        xz = triangle[:, [0,2]]
        a,b = xz[1:] - xz[0]
        det = a[0]*b[1] - a[1]*b[0]
        if abs(det) < 1e-14:
            continue
        low = np.ceil(xz.min(axis=0)/spacing).astype(int)
        high = np.floor(xz.max(axis=0)/spacing).astype(int)
        x,z = np.meshgrid(np.arange(low[0],high[0]+1), np.arange(low[1],high[1]+1))
        x,z = x.ravel()*spacing-xz[0,0], z.ravel()*spacing-xz[0,1]
        u,v = (x*b[1]-z*b[0])/det, (a[0]*z-a[1]*x)/det
        keep = (u>0) & (v>0) & (u+v<1)
        if keep.any():
            samples.append(triangle[0] + u[keep,None]*(triangle[1]-triangle[0])
                           + v[keep,None]*(triangle[2]-triangle[0]))
    return np.vstack(samples).astype('f8')


def interior_witness(points, faces):
    _, flat = np.unique(points[faces].reshape(-1,3),axis=0,return_inverse=True)
    corners = flat.reshape(-1,3)
    graph = coo_matrix((np.ones(len(flat),'u1'),(flat,np.roll(corners,-1,axis=1).ravel())))
    if connected_components(graph,directed=False,return_labels=False)!=1:
        raise ValueError('Each terminal foot must have one connected underside')
    tri = points[faces].astype('f8')
    largest = np.linalg.norm(np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]),axis=1).argmax()
    return np.array([.217,.389,.394]) @ tri[largest]


def motion_levers(bones, parents, rest, radii, pairs):
    paths = []
    for bone, radius in zip(bones, radii):
        lever = {}
        while bone >= 0:
            lever[bone] = radius
            parent = parents[bone]
            if parent >= 0:
                radius += np.linalg.norm(rest[bone] - rest[parent])
            bone = parent
        paths.append(lever)
    result = np.zeros((len(pairs), len(parents)))
    for row, (a, b) in enumerate(pairs):
        # A common ancestor drops out in its moving coordinate frame.
        for bone in paths[a].keys() ^ paths[b].keys():
            result[row, bone] = paths[a].get(bone, paths[b].get(bone))
    return result


class Back:
    """Carry real back triangles by the two plate parents bracketing their z."""
    def __init__(self, mesh, bases, bones):
        self.mesh = mesh
        stations = bases[::-1, 2]
        z = mesh.points[:, 2]
        left = np.clip(np.searchsorted(stations, z) - 1, 0, len(stations) - 2)
        alpha = np.clip((z - stations[left]) / (stations[left+1] - stations[left]), 0, 1)
        self.parts = []
        for bone in set(bones):
            weight = (bones[::-1][left] == bone) * (1-alpha) + (bones[::-1][left+1] == bone) * alpha
            ids = np.flatnonzero(weight > 0)
            if len(ids):
                self.parts.append((bone, ids, weight[ids, None], mesh.points[ids]))
        self.rigid = self.parts[0][0] if len(self.parts) == 1 else None

    def pose(self, matrices):
        if self.rigid is not None:
            self.mesh.pose(matrices[self.rigid])
        else:
            p = np.zeros_like(self.mesh.points)
            for bone, ids, weight, points in self.parts:
                m = matrices[bone]
                p[ids] += weight * (points @ m[:, :3].T + m[:, 3])
            self.mesh.deform(p)


def root_levers(bone, points, parents, rest):
    result = np.zeros(len(parents))
    radius = np.max(np.linalg.norm(points-rest[bone], axis=1))
    while parents[bone] >= 0:
        result[bone] = radius
        parent = parents[bone]
        radius += np.linalg.norm(rest[bone]-rest[parent])
        bone = parent
    return result


def certify_crest(clip, meshes, bones, crest, parents, rest, report):
    if crest is None:
        return
    _, _, rates = intervals(clip, rest, parents, 1)
    plate_arms = np.array([root_levers(b,m.points,parents,rest) for b,m in zip(bones,meshes)])
    crest_arms = np.array([root_levers(b,points,parents,rest) for b, _, _, points in crest.parts])
    # Each deformed vertex is a convex combination of its parents' transported points.
    speeds = (rates @ plate_arms.T).max(axis=1) + (rates @ crest_arms.T).max(axis=1)
    steps = report['stepsPerFrame']
    nearest = report['closestCrest']
    best = nearest['metres']
    keys = np.array(clip['rot']).reshape(clip['frames'], len(parents), 4)
    extra = 0
    allowance = 0.
    for k in range(len(keys) if clip['loop'] else len(keys)-1):
        if best <= 0:
            break
        # Keep the main samples and bisect fast intervals until the travel fits inside the gap.
        n = steps * int(np.clip(np.ceil(speeds[k] / (best * steps)), 1, 256))
        allowance = max(allowance, speeds[k] / (2*n))
        if n == steps:
            continue
        segment = dict(frames=2, loop=False, rot=keys[[k,(k+1)%len(keys)]])
        _, matrices, _ = intervals(segment, rest, parents, n)
        for j in range(1,n):
            if j % (n//steps) == 0:
                continue
            m = matrices[j]
            crest.pose(m)
            extra += 1
            for i, plate in enumerate(meshes):
                plate.pose(m[bones[i]])
                d = plate.distance(crest.mesh, best)
                if d < best-1e-11:
                    best = d
                    if round(d,7) < nearest['metres']:
                        nearest.update(objects=[f'plate_{i:02d}','crest'], metres=round(d,7), frame=k+j/n)
    report['extraCrestPoses'] = extra
    report['crestIntervalLowerBoundM'] = round(max(0.,best-allowance-1e-5),7)


def axes(native, joints, parent, bone_ids):
    used = set()
    for bone in bone_ids:
        while bone >= 0:
            used.add(bone)
            bone = parent[bone]
    return {native['names'][b]: np.round(joints[b], 7).tolist() for b in sorted(used)}


def closest(rows, distances, frames):
    who = int(np.argmin(distances))
    return dict(objects=rows[who], metres=round(float(distances[who]), 7), frame=float(frames[who]))


def inspect_clip(clip, meshes, crest, sockets, rims, cap_points, cap_meshes, bones, parents, rest, pairs, neighbours, levers, steps):
    frames, matrices, speed = intervals(clip, rest, parents, steps)
    pairs_min = np.full(len(pairs), 100.)
    limits = np.full(len(pairs), np.inf)
    pair_frames = np.zeros(len(pairs))
    crest_min, crest_frames = np.full(len(meshes), 100.), np.zeros(len(meshes))
    gap_max, gap_frames = np.zeros(len(meshes)), np.zeros(len(meshes))
    shallow = np.full(len(meshes), np.inf)
    deep = np.full(len(meshes), -np.inf)
    rim_frames = np.zeros(len(meshes))
    rim_index = np.zeros(len(meshes), dtype=int)
    shallow_cap = np.full(len(meshes), np.inf)
    deep_cap = np.full(len(meshes), -np.inf)
    actual_depth = np.full(len(meshes), 100.)
    actual_frames = np.zeros(len(meshes))
    inside = np.ones(len(meshes), dtype=bool)
    cap_frames = np.zeros(len(meshes))
    cap_index = np.zeros(len(meshes), dtype=int)
    belly = np.full(len(meshes), np.inf)
    belly_frame = np.zeros(len(meshes))
    belly_index = np.zeros(len(meshes), dtype=int)
    contact_min = np.full(len(meshes), 100.)
    pair_speeds = np.max(speed @ levers.T, axis=0)
    fixed_pairs = pair_speeds == 0
    fixed_sockets = []
    for socket, bone in zip(sockets, bones):
        transforms = matrices[:,bone]
        inverse = transforms[:,:,:3].transpose(0,2,1)
        constant = True
        for other, *_ in socket.parts:
            adjacent = matrices[:,other].copy()
            adjacent[:,:,3] -= transforms[:,:,3]
            relative = inverse @ adjacent
            constant &= np.max(abs(relative-relative[0])) < 1e-12
        fixed_sockets.append(constant)
    for frame, posed in zip(frames, matrices):
        for mesh, bone in zip(meshes, bones):
            mesh.pose(posed[bone])
        if frame == 0:
            for i in np.flatnonzero(neighbours):
                a,b = pairs[i]
                pairs_min[i] = meshes[a].distance(meshes[b])
            # An observed neighbour supplies an upper bound on the global minimum.
            far = ~neighbours
            limits[far] = pairs_min[neighbours].min() + pair_speeds[far]/(2*steps) + 1e-6
            pairs_min[far] = limits[far]
        for i, (a,b) in enumerate(pairs):
            if (frame == 0 and neighbours[i]) or (frame and fixed_pairs[i]):
                continue
            d = meshes[a].distance(meshes[b], pairs_min[i])
            if d < pairs_min[i] - 1e-12:
                pairs_min[i], pair_frames[i] = d, frame
        if crest is not None:
            crest.pose(posed)
        for i, (plate, socket) in enumerate(zip(meshes, sockets)):
            if crest is not None:
                d = plate.distance(crest.mesh, crest_min[i])
                if d < crest_min[i] - 1e-12:
                    crest_min[i], crest_frames[i] = d, frame
            if frame and fixed_sockets[i]:
                continue
            socket.pose(posed)
            matrix = posed[bones[i]]
            floors = cap_points[i] @ matrix[:,:3].T + matrix[:,3]
            covered = socket.mesh.depth(floors, matrix[:,1])
            deep_cap[i] = max(deep_cap[i], covered.max())
            cap_meshes[i].pose(matrix)
            distance = cap_meshes[i].distance(socket.mesh, actual_depth[i])
            if distance < actual_depth[i]:
                actual_depth[i], actual_frames[i] = distance, frame
            witness = np.ascontiguousarray(floors[-1], dtype='f8')
            up = np.ascontiguousarray(matrix[:,1])
            inside[i] &= bool(socket.mesh.lib.inside_witness(socket.mesh.ptr, witness, up))
            shallowest = covered.argmin()
            if covered[shallowest] < shallow_cap[i]:
                shallow_cap[i], cap_frames[i], cap_index[i] = covered[shallowest], frame, shallowest
            depths = covered[:len(rims[i])]
            j = depths.argmin()
            if depths[j] < shallow[i]:
                shallow[i], rim_frames[i], rim_index[i] = depths[j], frame, j
            deep[i] = max(deep[i], depths.max())
            lower = socket.mesh.depth(floors, -matrix[:,1], reach=8.)
            k = lower.argmin()
            if lower[k] < belly[i]:
                belly[i], belly_frame[i], belly_index[i] = lower[k], frame, k
            d = plate.distance(socket.mesh)
            contact_min[i] = min(d, contact_min[i])
            if d > gap_max[i]:
                gap_max[i], gap_frames[i] = d, frame
    bound = pairs_min - pair_speeds / (2*steps) - 1e-5
    names = [[f'plate_{a:02d}', f'plate_{b:02d}'] for a,b in pairs]
    report = dict(poses=len(frames), frames=clip['frames'], stepsPerFrame=steps,
                  closestPair=closest(names, pairs_min, pair_frames),
                  pairIntervalLowerBoundM=round(float(bound.min()), 7),
                  pairs=[dict(bones=row, intervalLowerBoundM=round(float(lb), 7),
                              **(dict(minimumM=round(float(d),7), frame=float(t)) if d < limit
                                 else dict(atLeastM=round(float(limit),7))))
                         for row,d,t,lb,limit in zip(names,pairs_min,pair_frames,bound,limits)],
                  back=[dict(bone=f'plate_{i:02d}', minimumM=round(float(contact_min[i]),7),
                             maximumGapM=round(float(d),7), maximumGapFrame=float(t),
                             rimSamples=len(rims[i]), shallowestRimM=round(float(shallow[i]),7),
                             shallowestRimFrame=float(rim_frames[i]),
                             shallowestRestPointM=np.round(rims[i][rim_index[i]],7).tolist(),
                             deepestRimM=round(float(deep[i]),7), capSamples=len(cap_points[i]),
                             shallowestCapM=round(float(shallow_cap[i]),7), capFrame=float(cap_frames[i]),
                             deepestCapM=round(float(deep_cap[i]),7),
                             capToArmourM=round(float(actual_depth[i]),7), capToArmourFrame=float(actual_frames[i]),
                             insideAtEveryPose=bool(inside[i]),
                             shallowestCapRestPointM=np.round(cap_points[i][cap_index[i]],7).tolist(),
                             ventralClearanceM=round(float(belly[i]),7), ventralFrame=float(belly_frame[i]),
                             ventralRestPointM=np.round(cap_points[i][belly_index[i]],7).tolist())
                        for i,(d,t) in enumerate(zip(gap_max,gap_frames))])
    if crest is not None:
        report['closestCrest'] = closest([[f'plate_{i:02d}', 'crest'] for i in range(len(meshes))],
                                         crest_min, crest_frames)
    return report


def swept_body_faces(low, high, bases, parent_bones, plate_bones, matrices, pads, reach):
    # Each face's full rest extent travels inside the union of its skinning parents' boxes.
    cells = np.floor((low+high)*5).astype('i4')
    cells -= cells.min(0)
    keys = np.ravel_multi_index(cells.T,cells.max(0)+1)
    _,tile = np.unique(keys,return_inverse=True)
    lo = np.full((tile.max()+1,3),np.inf)
    hi = -lo.copy()
    np.minimum.at(lo,tile,low)
    np.maximum.at(hi,tile,high)
    centres, extent = (lo+hi)*.5,(hi-lo)*.5
    stations = bases[::-1,2]
    left, right = np.r_[-np.inf,stations[:-1]],np.r_[stations[1:],np.inf]
    supports = {}
    for bone in np.unique(parent_bones):
        spans = np.flatnonzero(parent_bones[::-1]==bone)
        keep = np.zeros(len(lo),bool)
        for j in spans:
            keep |= (hi[:,2]>=left[j]) & (lo[:,2]<=right[j])
        supports[bone] = np.flatnonzero(keep)
    selected = []
    for bone, pad in zip(plate_bones,pads):
        plate = matrices[:,bone]
        inverse = plate[:,:,:3].transpose(0,2,1)
        lower = np.full_like(lo,np.inf)
        upper = -lower.copy()
        for parent, ids in supports.items():
            other = matrices[:,parent].copy()
            other[:,:,3] -= plate[:,:,3]
            relative = inverse @ other
            _, unique = np.unique(relative.round(12).reshape(len(plate),-1),axis=0,return_index=True)
            relative = relative[unique]
            for start in range(0,len(relative),16):
                pose = relative[start:start+16]
                rotation = pose[:,:,:3]
                position = (rotation @ centres[ids].T).transpose(0,2,1) + pose[:,:,3][:,None,:]
                radius = (abs(rotation) @ extent[ids].T).transpose(0,2,1)
                lower[ids] = np.minimum(lower[ids],(position-radius).min(0))
                upper[ids] = np.maximum(upper[ids],(position+radius).max(0))
        gap = np.maximum(np.maximum(lower-pad.max(0),pad.min(0)-upper),0)
        # The weighted vertex and every point in its triangle are convex combinations.
        selected.append((np.linalg.norm(gap,axis=1)<=reach+1e-6)[tile])
    return selected


def measure(surface, plan, native, scratch, output, steps, provenance):
    plates = plan['plates']
    bases = np.array([p['base'] for p in plates])
    if not np.all(np.diff(bases[:, 2]) < 0):
        raise ValueError('Expected plate stations in neck-to-tail order')
    parents = np.array(native['parent'])
    bones = np.array([native['names'].index(p['bone']) for p in plates])
    left = np.array([p['side'] == plates[0]['side'] for p in plates])
    rest = proxy_rest(np.array(native['rest']).reshape(-1,3), bases, bones, left)
    lib = distance_library(scratch)
    points, faces = surface['points'], surface['tri']
    mask = surface['face_plate']
    meshes = [Mesh(lib, points, faces[mask == i]) for i in range(len(plates))]
    radii = [np.max(np.linalg.norm(mesh.points - base, axis=1)) for mesh,base in zip(meshes,bases)]
    pairs = list(combinations(range(len(plates)), 2))
    sides = [p['side'] for p in plates]
    adjacent = list(zip(range(len(plates)-1), range(1,len(plates))))
    in_row = []
    for side in sorted(set(sides)):
        row = [i for i,s in enumerate(sides) if s==side]
        in_row.extend(zip(row, row[1:]))
    groups = {'nextStation': adjacent, 'nextInRow': in_row}
    neighbours = np.array([pair in (adjacent+in_row) for pair in pairs])
    levers = motion_levers(bones, parents, rest, radii, pairs)
    crest_faces = faces[surface['face_crest'].astype(bool) & (mask < 0)]
    crest = Back(Mesh(lib, points, crest_faces), bases, parents[bones]) if len(crest_faces) else None
    body = faces[mask < 0]
    low, high = points[body].min(axis=1), points[body].max(axis=1)
    underside = surface['face_underside'] if 'face_underside' in surface else surface['face_source'] == -1
    caps = [faces[(mask==i) & underside] for i in range(len(plates))]
    rims = [rim_samples(points, cap) for cap in caps]
    cap_points = [np.vstack([r, cap_samples(points, cap),interior_witness(points,cap)]) for r,cap in zip(rims,caps)]
    cap_meshes = [Mesh(lib, points, cap) for cap in caps]
    all_poses = np.concatenate([np.tile(IDENTITY,(1,len(parents),1,1))] +
                               [intervals(c,rest,parents,steps)[1] for c in native['clips']])
    reach = .20
    candidates = swept_body_faces(low,high,bases,parents[bones],bones,all_poses,rims,reach)
    sockets = []
    for rim, swept in zip(rims,candidates):
        # The surrounding armour extends beyond every rim edge as it bends.
        margin = np.array([.22,np.inf,.22])
        close = ((high >= rim.min(axis=0)-margin) & (low <= rim.max(axis=0)+margin)).all(axis=1)
        sockets.append(Back(Mesh(lib, points, body[close | swept]), bases, parents[bones]))
    report = dict(**provenance, requiredFootDepthM=plan['footDepth'], packSha256=native['pack'], proxyPivotsM=axes(native, rest, parents, bones),
                  distance='Triangle surfaces, including roots. Exact minima for longitudinal and same-row neighbours. Each other pair records its exact minimum when near, or a proven lower bound.',
                  betweenFrames='Sample minimum minus half a sample interval times the maximum sum of joint angular speeds times lever arms below the common ancestor, less 10 micrometres for roundoff. Includes looping wrap.',
                  back='Actual body triangles around each socket (whole vertical column, rim x/z bounding box expanded by 22 cm). Linear weights between flanking plate parents along rest z. Zero distance witnesses contact. Rim depth is signed distance along posed plate up to the first armour hit from 1 m above. Positive is embedded; rim vertices and edge interiors sampled at most 5 mm apart at each listed pose. Ventral clearance is the distance above the lowest local body surface along the same line, casting from 8 m below. Checks rim samples, all cap vertices and cap interiors on a 1 cm rest x/z grid.',
                  foot='capToArmourM is the Euclidean triangle distance from the entire connected underside to the posed body. The socket includes all rest tiles whose swept skinning-parent bounds can approach the underside within 20 cm at any sampled pose. The first upward ray from the last floor sample must exit through an outward face at every pose. Positive clearance then puts the entire connected floor inside.',
                  crestVerification='Extra samples on fast intervals bound relative travel of a point on any plate and a weighted crest vertex in the root frame.',
                  crestFaces=len(crest_faces), clipNames=[c['name'] for c in native['clips']], clips={})
    at_rest = dict(name='rest', frames=1, loop=True, rot=np.tile([0.,0.,0.,1.], len(parents)))
    for clip in [at_rest, *native['clips']]:
        result = inspect_clip(clip, meshes, crest, sockets, rims, cap_points, cap_meshes, bones, parents, rest, pairs, neighbours, levers, steps)
        if any(r['capToArmourM']>=reach for r in result['back']):
            raise ValueError('The nearest foot-to-armour pair exceeds the swept query bounds')
        certify_crest(clip, meshes, bones, crest, parents, rest, result)
        for key, choices in groups.items():
            indices = [pairs.index(pair) for pair in choices]
            result[key] = min((result['pairs'][i] for i in indices), key=lambda row: row['minimumM'])
        if clip is at_rest:
            report['rest'] = result
        else:
            report['clips'][clip['name']] = result
        report['complete'] = len(report['clips']) == len(native['clips'])
        with tempfile.NamedTemporaryFile('w', dir=output.parent, delete=False) as staged:
            json.dump(report, staged, indent=2)
            staged.write('\n')
        Path(staged.name).replace(output)
        print(clip['name'], result['closestPair'], 'continuous bound', result['pairIntervalLowerBoundM'],
              '3D cap clearance', min(b['capToArmourM'] for b in result['back']),
              'ventral clearance', min(b['ventralClearanceM'] for b in result['back']), flush=True)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('surface', type=Path)
    parser.add_argument('pack', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--plan', type=Path, default=HERE/'plates.json')
    parser.add_argument('--steps', type=int, default=2)
    args = parser.parse_args()
    if args.steps < 1:
        parser.error('steps must be positive')
    with tempfile.TemporaryDirectory() as folder, np.load(args.surface, allow_pickle=False) as surface:
        scratch = Path(folder)
        subprocess.run(['bun', str(HERE/'motion_clips.ts'), str(args.pack), str(scratch/'clips.json')], check=True)
        native = json.loads((scratch/'clips.json').read_text())
        with args.surface.open('rb') as stream:
            surface_hash = hashlib.file_digest(stream, 'sha256').hexdigest()
        plan_bytes = args.plan.read_bytes()
        hashes = dict(surfaceSha256=surface_hash, planSha256=hashlib.sha256(plan_bytes).hexdigest())
        report = measure(surface, json.loads(plan_bytes), native, scratch, args.output, args.steps, hashes)
    if any(c['pairIntervalLowerBoundM'] <= 0 or max(row['maximumGapM'] for row in c['back']) > .0001
           or min(min(row['shallowestCapM'],row['ventralClearanceM']) for row in c['back']) < 0
           or any(not row['insideAtEveryPose'] or row['capToArmourM'] < report['requiredFootDepthM'] for row in c['back'])
           or c.get('crestIntervalLowerBoundM', 1.) <= 0 for c in [report['rest'], *report['clips'].values()]):
        raise SystemExit('A pair needs more clearance or sampling, a plate meets the crest, or a socket lifted')


if __name__ == '__main__':
    main()
