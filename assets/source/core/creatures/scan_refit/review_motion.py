"""Measure edge strain and winding on every authored frame of the packed body."""
import json

import numpy as np
from PIL import Image


def lengths(v):
    return np.sqrt(np.einsum('ij,ij->i', v, v))


def armour_edges(tri, uv, masks, regions):
    edges = np.unique(np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), axis=1), axis=0)
    endpoints = uv[edges]
    keep = np.ones(len(edges), dtype=bool)
    for t in (0, .25, .5, .75, 1):
        xy = np.clip(endpoints[:, 0] * (1 - t) + endpoints[:, 1] * t, 0, 1)
        samples = []
        for m in masks:
            indices = np.minimum((xy * m.shape[0]).astype(int), m.shape[0] - 1)
            samples.append(m[indices[:, 1], indices[:, 0]])
        pigments = np.column_stack(samples)
        keep &= (pigments.max(axis=1) > 0) & np.isin(pigments.argmax(axis=1), regions)
    return edges[keep]


def measure(path, species, pack, frames_path, textured):
    plan = json.loads((species / 'review.json').read_text())
    masks = [np.asarray(Image.open(species / 'tex' / ('body_' + role + '.png')).convert('RGB')) for role in ('mask', 'mask2')]
    points = np.fromfile(path / 'rest.f32', 'f4').reshape(-1, 3).astype('f8')
    tri = np.fromfile(path / 'tri.u32', 'u4').reshape(-1, 3)
    joints = np.fromfile(path / 'joints.u8', 'u1').reshape(-1, 4)
    weights = np.fromfile(path / 'weights.f32', 'f4').reshape(-1, 4).astype('f8')
    primary = joints[np.arange(len(points)), weights.argmax(1)]
    rigid = np.max(weights, axis=1) == 1
    if textured:
        uv = np.fromfile(path / 'uv.f32', 'f4').reshape(-1, 2)
        edges = armour_edges(tri, uv, masks, plan['armourRegions'])
    else:
        edges = np.unique(np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), axis=1), axis=0)
    count = len(edges)
    vec = points[edges[:, 0]] - points[edges[:, 1]]
    rest_lengths = lengths(vec)
    keep = rest_lengths > 0
    edges, vec, rest_lengths = edges[keep], vec[keep], rest_lengths[keep]
    solid = rigid[edges].all(1) & (primary[edges[:, 0]] == primary[edges[:, 1]])
    rigid_edges = edges[solid]
    direction = vec[solid] / rest_lengths[solid, None]
    rigid_bones = primary[rigid_edges[:, 0]]
    edges, rest_lengths = edges[~solid], rest_lengths[~solid]
    face_edges = points[tri[:, 1:]] - points[tri[:, :1]]
    outward = np.cross(face_edges[:, 0], face_edges[:, 1])
    area = lengths(outward)
    degenerate = area == 0
    moving = ~(rigid[tri].all(1) & (np.ptp(primary[tri], axis=1) == 0)) & ~degenerate
    face_ids = np.flatnonzero(moving)
    faces, outward = tri[moving], outward[moving] / area[moving, None]
    changed = np.unique(np.concatenate((faces.ravel(), edges.ravel())))
    local = np.zeros(len(points), int)
    local[changed] = np.arange(len(changed))
    ab, face_vertices = local[edges], local[faces]
    pos, j, w = points[changed], joints[changed], weights[changed]
    worst_strain = dict(share=0., clip=None, frame=None, edge=None)
    flipped = np.zeros(len(faces), dtype=bool)
    clips = {}
    for name in pack['clips']:
        matrices = np.fromfile(frames_path / (name + '.f32'), 'f4').reshape(-1, len(pack['names']), 3, 4)
        max_strain = 0.
        max_flips = 0
        for frame, m in enumerate(matrices):
            blend = np.einsum('nk,nkij->nij', w, m[j])
            xyz = np.einsum('nij,nj->ni', blend[:, :, :3], pos) + blend[:, :, 3]
            if np.any(np.linalg.det(m[:, :, :3]) <= 0):
                raise ValueError(f'{name} frame {frame} reverses a joint frame')
            rigid_strain = np.abs(lengths(np.einsum('nij,nj->ni', m[rigid_bones, :, :3], direction)) - 1)
            soft_strain = np.abs(lengths(xyz[ab[:, 0]] - xyz[ab[:, 1]]) / rest_lengths - 1)
            for group, strain in ((rigid_edges, rigid_strain), (edges, soft_strain)):
                if len(strain):
                    k = np.argmax(strain)
                    max_strain = max(max_strain, strain[k])
                    if strain[k] > worst_strain['share']:
                        worst_strain = dict(share=float(strain[k]), clip=name, frame=frame, edge=group[k].tolist(),
                                            rest=points[group[k]].tolist())
            if len(faces):
                transformed = xyz[face_vertices]
                cross = np.cross(transformed[:, 1] - transformed[:, 0], transformed[:, 2] - transformed[:, 0])
                linear = blend[face_vertices, :, :3].mean(axis=1)
                # A face's transported outward direction removes rotation with the skeleton.
                normal = np.einsum('nij,nj->ni', linear, outward)
                inside_out = np.einsum('ij,ij->i', cross, normal) <= 0
                max_flips = max(max_flips, int(inside_out.sum()))
                flipped |= inside_out
        clips[name] = {'frames': len(matrices), 'maxArmourStrain': float(max_strain), 'maxFlippedInFrame': max_flips}
    report = dict(positions=len(np.unique(points, axis=0)), vertices=len(points), triangles=len(tri),
                  degenerateAtRest=int(degenerate.sum()), distinctFlippedFaces=int(flipped.sum()), checkedEdges=count, edgeSelection="armour pigments" if textured else "whole flat level",
                  worstArmourEdge=worst_strain, clips=clips)
    (path / 'motion.json').write_text(json.dumps(report, indent=2))
    (path / 'flipped.u32').write_bytes(face_ids[flipped].astype('u4').tobytes())
    print(json.dumps({k: v for k, v in report.items() if k != 'clips'}), flush=True)
    return report


def audit(path, species):
    pack = json.loads((path / 'pack.json').read_text())
    failed = []
    for level, row in enumerate(pack['levels']):
        folder = path if level == 0 else path / f'level-{level}'
        result = measure(folder, species, pack, path, row['textured'])
        if result['distinctFlippedFaces'] or result['degenerateAtRest']:
            failed.append(f'Level {level} has reversed or collapsed faces')
        if row['textured'] and result['worstArmourEdge']['share'] >= .02:
            failed.append(f'Level {level} armour strain reaches 2%')
    return failed
