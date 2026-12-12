"""Fit the complete scan and its mechanical joints in their assembled stance."""
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse.csgraph import connected_components

from casting_ends import Enclosure, Interior
from casting_clearance import refine_backing, tuck_chords
from fit import apply, fit_high, matrices, placement, unit
from frill_fit import cranial_pose, finish_frill_weights
from low import adjacency, vertex_normals
from low_atlas import snap
from reduce_surface import keep_shells
from retarget import forward, read_tracks, standing_offsets
from retarget_legs import LegSolver, donor_surface
from seat import Blanket, Tuck, penetration, rider_relief
from shells import loops, sections, swatch
from source import read_glb
from surface_charts import charts


def standing_frame(plan, rig, bind, low, reference):
    donor = reference/plan['family']
    if not (donor/'clips.json').exists():
        subprocess.run(['bun', str(Path(__file__).with_name('native.ts')),
                       plan['family'], str(donor), '--motion'], check=True)
    names = rig['names']
    parent = np.asarray(rig['parent'])
    native = np.asarray(rig['rest']).reshape(-1, 3)
    own = np.asarray(bind['heads'])
    local, root = read_tracks(donor, 'idle', len(names))
    primary = low['joints'][np.arange(len(low['points'])), low['weights'].argmax(1)]
    surface = low['points'], low['joints'], low['weights'], primary
    footfalls = json.loads((donor/'clips.json').read_text())['footfalls']
    legs = LegSolver(names, parent, native, own, donor_surface(donor), surface, footfalls, plan.get('legs'))
    lift = plan['posture']['rootLift']
    native_pose = forward(local, root, native, parent)
    scale, offset = placement(plan, rig)
    marks = {k: np.asarray(v)*scale+offset for k, v in plan['landmarks'].items()}

    def stand(height):
        offset, _ = standing_offsets(plan, rig, own, local, root, height)
        return forward(offset@local, root, own, parent)
    trial = stand(lift)
    legs.set_footprint(marks, native_pose, trial)
    legs.solve('idle', native_pose, trial, root_lift=lift)
    trial = stand(float(legs.root_shift['idle'][0]))
    legs.set_footprint(marks, native_pose, trial)
    return legs.solve('idle', native_pose, trial, root_lift=lift)[0]


def insert_surveys(plan, registered):
    f, p = registered['tri'], registered['points']
    _, pieces = connected_components(adjacency(len(p), f), directed=False)
    centres = p[f[:int(registered['exterior_count'])]].mean(1)
    for spec in plan['castings'].get('inserts', []):
        where = np.linalg.norm(centres-spec['at'], axis=1).argmin()
        yield spec, cKDTree(p[pieces == pieces[f[where, 0]]])


def fit_standing(plan, rig, bind, pose, survey, source, assembly, reference, seed):
    bones = list(survey['bones'])
    joints = survey['joints'].copy()
    weights = finish_frill_weights(rig, joints, survey['weights'])
    pose = cranial_pose(plan, rig, bind, pose)
    spec = plan['castings']['assembly']
    chest = bones.index(spec['trunk'])
    for name in spec['supports']:
        joints[joints == bones.index(name)] = chest
    chest_frame = pose[chest]@np.linalg.inv(np.vstack((assembly[chest], [0, 0, 0, 1])))
    for name in spec['links']:
        i = bones.index(name)
        pose[i] = chest_frame @ np.vstack((assembly[i], [0, 0, 0, 1]))
    scan = read_glb(source)
    axes = np.asarray(plan['axes'], 'f4')
    raw = (scan['points']@axes.T*survey['scale']+survey['offset']).astype('f4')
    normals = scan['normals']@axes.T
    p, placed, n, _, _ = fit_high(raw, normals, pose, joints, weights, {})
    high = dict(points=p, scan=placed, scan_normals=normals, normals=n, tri=scan['tri'], uv=scan['uv'],
                pose=pose, bones=survey['bones'], joints=joints, weights=weights,
                offset=survey['offset'], scale=survey['scale'], assembly_pose=assembly)
    spec = plan['blanket']
    saddle = np.fromfile(reference/plan['family']/'saddle.bin', 'f4').reshape(-1, 3)
    pad = Blanket(saddle, spec)
    if penetration(pad, p) > -spec['clearance']:
        Tuck(pad, seed, high, spec['clearance']).deform(high)
    if penetration(pad, p) >= 0:
        raise ValueError('The fitted surface crosses the blanket')
    if 'bindRiderRelief' in plan:
        rider_relief(high, plan['bindRiderRelief'], 'bind_rider_relief')
    return high


def assembled(mesh, assembly):
    p = mesh['points']
    xyz = np.empty_like(p)
    normals = np.empty_like(p)
    for start in range(0, len(p), 32768):
        sl = slice(start, start+32768)
        m = matrices(assembly, mesh['joints'][sl], mesh['weights'][sl])
        xyz[sl] = apply(m, p[sl])
        unrotated = np.linalg.solve(m[:, :, :3].transpose(0, 2, 1), mesh['normals'][sl, :, None])
        normals[sl] = unit(unrotated[:, :, 0])
    return xyz, normals


def settle_assembly(plan, rig, bind, low, assembly, reference):
    labels, _ = sections(low, plan)
    faces = low['tri']
    pairs = np.unique(np.column_stack((faces.ravel(), np.repeat(labels, 3))), axis=0)
    verts, bones = pairs.T
    joints = bones[:, None]
    support = dict(joints=joints, weights=np.ones_like(joints, dtype='f4'))
    for _ in range(6):
        standing, _ = assembled(low, assembly)
        m = assembly[bones]
        support['points'] = np.einsum('nji,nj->ni', m[:, :, :3], standing[verts]-m[:, :, 3])
        corrected = standing_frame(plan, rig, bind, support, reference)
        if np.abs(corrected-assembly).max() < .000012:
            break
        assembly = corrected
    return assembly


def close_castings(high, low, registered, survey, plan, assembly):
    points, normals = assembled(low, assembly)
    sculpt, _ = assembled(high, assembly)
    interior = Interior(sculpt, high['tri'])
    enclosure = Enclosure(sculpt, high['tri'])
    scan_faces = high['tri'][low['source_tri']]
    guide = np.einsum('ni,nij->nj', low['source_bary'], survey['points'][scan_faces])
    faces = low['tri']
    uv, flank = charts(low['points'], faces, guide, registered, plan['castings']['detail'].get('uniqueHead'))
    swatch_bounds = swatch(uv)
    labels, carrier = sections(low, plan)
    if 'dorsal' in high:
        dorsal = np.einsum('ni,ni->n', low['source_bary'], high['dorsal'][scan_faces])
        labels[dorsal[faces].mean(1) > .3] = list(low['bones']).index(plan['castings']['dorsal']['bone'])
    for spec, insert in insert_surveys(plan, registered):
        distance = insert.query(guide[faces].mean(1))[0]
        nearest = distance.argmin()
        labels[distance <= max(.055, distance[nearest]+.025)] = list(low['bones']).index(spec['on'])
    keep = keep_shells(points, faces)
    faces, labels, uv, flank = faces[keep], labels[keep], uv[keep], flank[keep]
    shared = [(list(low['bones']).index(name), carrier[list(low['bones']).index(name)])
              for name in plan['castings']['keepOnShared']]
    return close_sections(points, normals, faces, labels, uv, flank, guide, low['bones'], assembly,
                          interior, enclosure, shared, low['joints'][:, 0], swatch_bounds)


def close_sections(points, normals, faces, labels, uv, flank, guide, bones, assembly, interior,
                   enclosure, shared=(), primary=None, swatch_bounds=None, oriented_rims=False):
    centre, radius = swatch_bounds or swatch(uv)
    all_points, all_normals, owners, source = [], [], [], []
    outside = np.empty_like(faces)
    caps, cap_uv = [], []
    for bone in np.unique(labels):
        ids = np.flatnonzero(labels == bone)
        verts, inv = np.unique(faces[ids], return_inverse=True)
        local = inv.reshape(-1, 3)
        first = len(all_points)
        outside[ids] = first+local
        all_points.extend(points[verts])
        all_normals.extend(normals[verts])
        source.extend(verts)
        group = np.full(len(verts), bone)
        for k, carrier in shared:
            group[(carrier == bone) & (primary[verts] == k)] = k
        owners.extend(group)
        directed = np.concatenate([local[:, [i, (i+1) % 3]] for i in range(3)])
        _, index, counts = np.unique(np.sort(directed, axis=1), axis=0, return_index=True, return_counts=True)
        boundary = directed[index[counts == 1]]
        if oriented_rims and np.any(counts > 2):
            edges, inverse = np.unique(np.sort(directed,axis=1),axis=0,return_inverse=True)
            winding = np.bincount(inverse,weights=np.where(directed[:,0]<directed[:,1],1,-1))
            boundary = np.vstack([np.repeat(edges[winding>0],winding[winding>0].astype(int),axis=0),
                                  np.repeat(edges[winding<0, ::-1], -winding[winding<0].astype(int),axis=0)])
        for ring in loops(boundary):
            rim = points[verts[ring]]
            covered = set()
            if len(ring) < 9:
                covered_faces = local[np.isin(local, ring).all(1)]
                index_in_ring = {v: i for i, v in enumerate(ring)}
                covered = {tuple(sorted(index_in_ring[v] for v in face)) for face in covered_faces}
            new, f, cap_coords = interior.collar(rim, enclosure, covered)

            start = len(all_points)
            remap = np.r_[first+ring, np.arange(start, start+len(new))]
            ends = np.vstack([rim, new])
            ns = vertex_normals(ends, f)
            all_points.extend(new)
            all_normals.extend(ns[len(rim):])
            source.extend([verts[ring[0]]]*len(new))
            owners.extend([bone]*len(new))
            caps.extend(remap[f])
            coordinates = centre+radius*cap_coords
            mapped = snap(coordinates[f])
            if mapped is None:
                raise ValueError('A recessed cap collapsed on the packed UV grid')
            cap_uv.extend(mapped)
    positions = tuck_chords(np.asarray(all_points), caps, outside, np.asarray(source), interior, enclosure)
    positions, caps, cap_uv = refine_backing(positions, all_normals, owners,
                                             source, caps, cap_uv, outside, interior, enclosure)
    joints = np.zeros((len(owners), 4), 'u1')
    joints[:, 0] = owners
    w = np.zeros(joints.shape, 'f4')
    w[:, 0] = 1
    m = assembly[np.asarray(owners)]
    p = np.einsum('nji,nj->ni', m[:, :, :3], positions-m[:, :, 3])
    n = unit(np.einsum('nji,nj->ni', m[:, :, :3], np.asarray(all_normals)))
    return dict(points=p.astype('f4'), normals=n.astype('f4'), tri=np.vstack([outside, caps]).astype('i4'),
                uv=np.concatenate([uv, cap_uv]).astype('f4'), bones=bones, joints=joints, weights=w,
                survey_points=guide[np.asarray(source)], flank=flank, exterior_count=len(faces))
