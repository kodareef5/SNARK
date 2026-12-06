"""Check the actual survivor and equipment against the animated pack."""
import json

from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
import numpy as np


def edge_indices(faces):
    pairs = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    return np.unique(np.sort(pairs, axis=1), axis=0)


def crossings(edges, points, target, low, high):
    start, stop = points[edges[:, 0]], points[edges[:, 1]]
    near = (np.maximum(start, stop) >= low).all(1) & (np.minimum(start, stop) <= high).all(1)
    start, delta = start[near], stop[near] - start[near]
    distance = np.linalg.norm(delta, axis=1)
    keep = distance > 1e-6
    if not keep.any():
        return 0
    distance = distance[keep]
    direction = delta[keep] / distance[:, None]
    hit = target.run(start[keep].astype('f4'), direction.astype('f4'), output=1)
    return int(((hit['primID'] >= 0) & (hit['tfar'] > 1e-6) & (hit['tfar'] < distance - 1e-6)).sum())


def check_rider(path, species):
    seat = json.loads((path / 'seat.json').read_text())
    if not seat['fixed']:
        raise ValueError('Moving saddle controls need a new rider fit on each frame')
    shots = json.loads((path / 'shots.json').read_text())['shots']
    ridden = next(shot for shot in shots if shot['name'] == 'ridden')
    bone = seat['bone']
    initial = np.asarray(ridden['matrices']).reshape(-1, 3, 4)[bone]
    survivor = np.fromfile(path / 'rider.f32', 'f4').reshape(-1, 3)
    survivor = ((survivor - initial[:, 3]) @ np.linalg.inv(initial[:, :3]).T).astype('f4')
    survivor_tri = np.fromfile(path / 'rider.u32', 'u4').reshape(-1, 3).astype('i4')
    rider_rays = EmbreeScene()
    rider_geometry = TriangleMesh(rider_rays, survivor, survivor_tri)
    low, high = survivor.min(0), survivor.max(0)
    rest = np.fromfile(path / 'rest.f32', 'f4').reshape(-1, 3)
    tri = np.fromfile(path / 'tri.u32', 'u4').reshape(-1, 3).astype('i4')
    joints = np.fromfile(path / 'joints.u8', 'u1').reshape(-1, 4)
    weights = np.fromfile(path / 'weights.f32', 'f4').reshape(-1, 4)
    animal_edges, rider_edges = edge_indices(tri), edge_indices(survivor_tri)
    clips = json.loads((species / 'review.json').read_text())['riddenClips']
    bones = len(json.loads((path / 'pack.json').read_text())['names'])
    result = {}
    for name in clips:
        matrices = np.fromfile(path / (name + '.f32'), 'f4').reshape(-1, bones, 3, 4)
        hits = {}
        for frame, m in enumerate(matrices):
            blend = np.einsum('nk,nkij->nij', weights, m[joints])
            p = np.einsum('nij,nj->ni', blend[:, :, :3], rest) + blend[:, :, 3]
            p = ((p - m[bone, :, 3]) @ np.linalg.inv(m[bone, :, :3]).T).astype('f4')
            count = crossings(animal_edges, p, rider_rays, low, high)
            corners = p[tri]
            nearby = (corners.max(1) >= low).all(1) & (corners.min(1) <= high).all(1)
            if nearby.any():
                rays = EmbreeScene()
                geometry = TriangleMesh(rays, p, tri[nearby])
                points = corners[nearby].reshape(-1, 3)
                count += crossings(rider_edges, survivor, rays, points.min(0), points.max(0))
            if count:
                hits[frame] = count
        result[name] = dict(frames=len(matrices), crossings=hits)
    (path / 'rider.json').write_text(json.dumps(result, indent=2))
    print('Rider contacts:', json.dumps(result), flush=True)
