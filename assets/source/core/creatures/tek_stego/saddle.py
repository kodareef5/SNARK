"""Fit the native saddle tree and leather to the Tek armour in chest bind space."""
import json
from pathlib import Path
import sys

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

HERE = Path(__file__).resolve().parent


def components(points, tri):
    unique, inverse = np.unique(points.round(4), axis=0, return_inverse=True)
    t = inverse[tri]
    edges = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    graph = coo_matrix((np.ones(len(edges)), edges.T), shape=(len(unique), len(unique)))
    count, labels = connected_components(graph, directed=False)
    labels = labels[inverse]
    parts = np.full(len(points), 'hardware', dtype='U12')
    for index in range(count):
        mask = labels == index
        lo, hi = points[mask].min(0), points[mask].max(0)
        if hi[2] < .51:
            parts[mask] = 'girth'
        elif lo[2] < .46:
            parts[mask] = 'billet'
        elif lo[1] < 1.98 and hi[2] > 1.40:
            parts[mask] = 'rail'
    return parts


class Armour:
    def __init__(self, path):
        with np.load(path, allow_pickle=False) as data:
            self.scene = EmbreeScene()
            t = data['tri'][:int(data['exterior_count'])]
            plate = data['face_plate'][:len(t)]
            self.mesh = TriangleMesh(self.scene, data['points'], t[plate < 0])

    def bearing(self, x, z, centre_x):
        directions = np.tile([0, -1, 0], (len(x), 1)).astype('f4')
        for fraction in np.linspace(1, 0, 21):
            at = centre_x + fraction * (x - centre_x)
            origin = np.column_stack([at, np.full_like(at, 6), z])
            result = self.scene.run(origin.astype('f4'), directions, output=1)
            if fraction == 1:
                left = np.ones(len(x), bool)
                xx, roof = at.copy(), np.zeros_like(at)
            seen = left & (result['primID'] >= 0)
            xx[seen], roof[seen] = at[seen], 6 - result['tfar'][seen]
            left &= ~seen
            if not left.any():
                return xx, roof
        raise ValueError('The tree extends beyond its supporting armour')


def normals(points, tri):
    corners = points[tri]
    face = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    n = np.zeros_like(points)
    for k in range(3):
        np.add.at(n, tri[:, k], face)
    length = np.linalg.norm(n, axis=1)
    n[length < 1e-9] = [0, 1, 0]
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def rails(source, points, armour, spec):
    centres = np.unique(source[source[:,0] > source[:,0].max()-.0002].round(4),axis=0)
    centres = centres[np.argsort(centres[:,2])]
    centres[:,0] = .105
    tangent = np.gradient(centres,axis=0)
    tangent /= np.linalg.norm(tangent,axis=1,keepdims=True)
    radial = np.cross(tangent,[1,0,0])
    xyz = points.copy()
    xyz[:,0] = abs(xyz[:,0])
    delta = xyz[:,None,:]-centres[None,:,:]
    # Each native hoop lies in the plane perpendicular to the tree rail at that station.
    distance = abs(np.einsum('nki,ki->nk',delta,tangent)) + .015*np.linalg.norm(delta,axis=2)
    rings = distance.argmin(1)
    cross_x = (xyz[:,0]-.105)/.07
    cross_y = np.einsum('ni,ni->n',delta[np.arange(len(points)),rings],radial[rings])
    cross_y /= (2.415-centres[rings,1]+.012)
    out = np.empty_like(points)
    for sign in (-1,1):
        take = points[:,0]*sign>0
        line = np.array(spec['railPath'],float)
        line[:,0] = spec['shift'][0]+sign*line[:,0]
        for i in (0,-1):
            xx,roof = armour.bearing(line[i:i+1,0] if i==0 else line[-1:,0],line[i:i+1,2] if i==0 else line[-1:,2],spec['shift'][0])
            line[i,0],line[i,1] = xx[0],roof[0]-.008
        axis = np.gradient(line,axis=0)
        axis /= np.linalg.norm(axis,axis=1,keepdims=True)
        width = np.tile([sign,0,0],(len(line),1)).astype(float)
        width -= (width*axis).sum(1)[:,None]*axis
        width /= np.linalg.norm(width,axis=1,keepdims=True)
        normal = sign*np.cross(axis,width)
        at = rings[take]
        if len(line)!=len(centres):
            raise ValueError('The native saddle has a different number of rail hoops')
        pad = np.isin(at,[0,1,len(line)-2,len(line)-1])
        half_width = np.where(pad,.062,.034)
        half_depth = np.where(pad,.038,.030)
        out[take] = line[at] + width[at]*(half_width*cross_x[take])[:,None] + normal[at]*(half_depth*cross_y[take])[:,None]
    return out


def billets(points,spec,girth):
    src = np.array([[.28,2.43,1.03],[.55,2.27,.83],[.86,1.98,.60],[1.04,1.60,.42]])
    out = np.empty_like(points)
    for sign in (-1,1):
        take = points[:,0]*sign>0
        donor = src.copy()
        donor[:,0] *= sign
        path = np.array(spec['billetPath'])
        path[:,0] = spec['shift'][0] + sign*path[:,0]
        path[-1] = girth(donor[-1:])[0]
        nearest = np.linalg.norm(points[take,None]-donor[None],axis=2).argmin(1)
        out[take] = points[take]+(path-donor)[nearest]
    return out


def fit(folder, spec=None):
    spec = spec or json.loads((HERE / 'saddle.json').read_text())
    delta, centre = np.asarray(spec['shift']), np.asarray(spec['girthCentre'])
    armour = Armour(HERE / 'low0.npz')
    source = np.fromfile(folder/'0.pos', 'f4').reshape(-1, 3)
    faces = np.fromfile(folder/'0.tri', 'u4').reshape(-1, 3)
    parts = components(source, faces)
    spatial = cKDTree(source)
    # The girth remains behind the forelegs while the billets reach the forward seat.
    sections = 180
    a = np.linspace(-np.pi, np.pi, sections+1)
    dirs = np.stack([np.cos(a), np.sin(a), np.zeros_like(a)], axis=1)
    origin = centre + dirs * 3
    hit = armour.scene.run(origin.astype('f4'), (-dirs).astype('f4'), output=1)
    seen = hit['primID'] >= 0
    if seen.sum() < .96 * len(a):
        raise ValueError('The fitted torso leaves the girth unsupported')
    radius = np.interp(a, a[seen], 3-hit['tfar'][seen], period=2*np.pi)
    belt = source[(parts == 'girth') & (np.abs(source[:, 0]) < 1)]
    theta = np.arctan2(belt[:, 1]-1.68, belt[:, 0])
    old_r = np.hypot(belt[:, 0], belt[:, 1]-1.68)
    profile = np.array([np.median(old_r[np.argsort(np.abs(np.angle(np.exp(1j*(theta-u)))))[:8]]) for u in a])
    def girth(v):
        x, y, z = v.T
        angle = np.arctan2(y-1.68, x)
        # Preserve the leather thickness and carry the buckles just outside the new belt.
        r = np.interp(angle, a, radius) + np.hypot(x, y-1.68) - np.interp(angle, a, profile) + .010
        return np.column_stack([centre[0]+r*np.cos(angle), centre[1]+r*np.sin(angle), centre[2]+z-.42])

    for path in sorted(folder.glob('*.pos')):
        points = np.fromfile(path, 'f4').reshape(-1, 3)
        t = np.fromfile(path.with_suffix('.tri'), 'u4').reshape(-1, 3)
        kind = parts[spatial.query(points)[1]]
        out = points + delta
        take = kind == 'girth'
        out[take] = girth(points[take])
        take = kind == 'billet'
        out[take] = billets(points[take],spec,girth)
        take = kind == 'rail'
        out[take] = rails(source[parts=='rail'],points[take],armour,spec)
        out.astype('f4').tofile(path.with_suffix('.fit'))
        normals(out, t).astype('f4').tofile(path.with_suffix('.normals'))


if __name__ == '__main__':
    fit(Path(sys.argv[1]))
