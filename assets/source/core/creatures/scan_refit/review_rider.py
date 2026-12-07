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


class FixedSurface:
    def __init__(self, points, triangles):
        self.points = points
        self.edges = edge_indices(triangles)
        used = points[np.unique(triangles)]
        self.low, self.high = used.min(0), used.max(0)
        self.rays = EmbreeScene()
        self.geometry = TriangleMesh(self.rays, points, triangles)

    def contacts(self, edges, triangles, points, low, high):
        count = crossings(edges, points, self.rays, self.low, self.high)
        nearby = (high >= self.low).all(1) & (low <= self.high).all(1)
        if nearby.any():
            rays = EmbreeScene()
            geometry = TriangleMesh(rays, points, triangles[nearby])
            count += crossings(self.edges, self.points, rays, low[nearby].min(0), high[nearby].max(0))
        return count


def blanket_surface(path, spec):
    points = np.fromfile(path / 'saddle.f32', 'f4').reshape(-1, 3)
    triangles = np.fromfile(path / 'saddle.u32', 'u4').reshape(-1, 3).astype('i4')
    on_grid = np.ones(len(points), bool)
    for axis, key in ((0, 'x'), (2, 'z')):
        samples = np.linspace(*spec[key])
        on_grid &= np.abs(points[:, axis, None] - samples).min(1) < .0005
    return FixedSurface(points, triangles[on_grid[triangles].all(1)])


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
    surfaces = {'rider': FixedSurface(survivor, survivor_tri)}
    blanket = json.loads((species / 'landmarks.json').read_text()).get('blanket')
    if blanket and seat.get('fixedSaddle'):
        surfaces['blanket'] = blanket_surface(path, blanket)
    rest = np.fromfile(path / 'rest.f32', 'f4').reshape(-1, 3)
    tri = np.fromfile(path / 'tri.u32', 'u4').reshape(-1, 3).astype('i4')
    joints = np.fromfile(path / 'joints.u8', 'u1').reshape(-1, 4)
    weights = np.fromfile(path / 'weights.f32', 'f4').reshape(-1, 4)
    animal_edges = edge_indices(tri)
    clips = json.loads((species / 'review.json').read_text())['riddenClips']
    pack = json.loads((path / 'pack.json').read_text())
    bones, hides = len(pack['names']), pack.get('saddleHides', [])
    joints_at = np.asarray(pack.get('rest', []), 'f4').reshape(-1, 3)[hides]
    result = {part: {} for part in surfaces}
    for name in clips:
        matrices = np.fromfile(path / (name + '.f32'), 'f4').reshape(-1, bones, 3, 4)
        # The saddle hides these bones: each shrinks to its posed joint.
        hidden = matrices[:, hides]
        hidden[..., 3] += np.einsum('fbij,bj->fbi', hidden[..., :3], joints_at)
        hidden[..., :3] = 0
        matrices[:, hides] = hidden
        hits = {part: {} for part in surfaces}
        for frame, m in enumerate(matrices):
            blend = np.einsum('nk,nkij->nij', weights, m[joints])
            p = np.einsum('nij,nj->ni', blend[:, :, :3], rest) + blend[:, :, 3]
            p = ((p - m[bone, :, 3]) @ np.linalg.inv(m[bone, :, :3]).T).astype('f4')
            corners = p[tri]
            low, high = corners.min(1), corners.max(1)
            for part, surface in surfaces.items():
                count = surface.contacts(animal_edges, tri, p, low, high)
                if count:
                    hits[part][frame] = count
        for part, found in hits.items():
            result[part][name] = dict(frames=len(matrices), crossings=found)
    for part, clips in result.items():
        (path / (part + '.json')).write_text(json.dumps(clips, indent=2))
        print(part.capitalize(), 'contacts', json.dumps(clips), flush=True)
    return [f'The body crosses the {part} during {name}' for part, clips in result.items()
            for name, entry in clips.items() if entry['crossings']]
