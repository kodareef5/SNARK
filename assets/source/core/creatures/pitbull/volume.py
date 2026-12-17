"""Make the closed QuadriFlow input from a filtered solid sampled on a 4 mm grid."""

from pathlib import Path
import sys

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.ndimage import binary_fill_holes, gaussian_filter, label

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'carbonemys/tex'))
from paint import Source
from frame import place

ROOT = HERE.parents[4]


def solid():
    src = Source(ROOT / 'assets/raw/generated/pitbull-v2.glb')
    primitive = src.doc['meshes'][0]['primitives'][0]
    pos = place(src.accessor(primitive['attributes']['POSITION'])).astype('f4')
    tri = src.accessor(primitive['indices']).reshape(-1, 3).astype('i4')
    scene = EmbreeScene()
    mesh = TriangleMesh(scene, pos, tri)
    step = .004
    lo = pos.min(0) - 3 * step
    shape = np.ceil((pos.max(0) - lo) / step).astype(int) + 4
    points = np.indices(shape, dtype='f4').reshape(3,-1).T * step + lo
    inside = np.zeros(len(points), bool)
    for i in range(0, len(points), 65536):
        p = points[i:i+65536]
        ray = np.broadcast_to([1., .0027, .0013], p.shape).astype('f4')
        hit = scene.run(np.ascontiguousarray(p), ray, output=1)
        inside[i:i+len(p)] = (hit['primID'] >= 0) & (np.sum(ray*hit['Ng'], axis=1)>0)
    ids, _ = label(binary_fill_holes(inside.reshape(shape)))
    body = ids == np.argmax(np.bincount(ids.ravel())[1:]) + 1
    field = gaussian_filter(body.astype('f4'), .85) - .4997
    return points, field


def surface(points, field):
    # Six tetrahedra around the same diagonal give adjacent cells matching face splits.
    sx, sy, sz = field.shape
    plane = sy * sz
    corners = np.array([0, plane, sz, plane+sz, 1, plane+1, sz+1, plane+sz+1])
    front = np.arange(field.size).reshape(field.shape)[:-1,:-1,:-1].ravel()
    offsets = front[:, None] + corners
    values = field.ravel()
    mixed = (values[offsets].max(1) > 0) & (values[offsets].min(1) < 0)
    cells = offsets[mixed]
    edges, outward = [], []
    for tet in [[0,1,3,7], [0,1,5,7], [0,2,3,7], [0,2,6,7], [0,4,5,7], [0,4,6,7]]:
        ids = cells[:,tet]
        bits = (values[ids] > 0) @ (1 << np.arange(4))
        for case in range(1,15):
            a = [k for k in range(4) if case & 1 << k]
            b = [k for k in range(4) if k not in a]
            part = ids[bits == case]
            out = points[part[:,b]].mean(1) - points[part[:,a]].mean(1)
            pairs = [(i,j) for i in a for j in b]
            for face in ([(0,1,2),(1,3,2)] if len(pairs)==4 else [(0,1,2)]):
                edges.append(part[:, np.array([pairs[i] for i in face])])
                outward.append(out)
    cut = np.sort(np.concatenate(edges).reshape(-1,2), axis=1)
    pair, index = np.unique(cut, axis=0, return_inverse=True)
    a, b = pair.T
    t = values[a] / (values[a]-values[b])
    pos = points[a] + (points[b]-points[a])*t[:,None]
    tri = index.reshape(-1,3)
    p = pos[tri]
    flip = np.sum(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0])*np.concatenate(outward),axis=1)<0
    tri[flip] = tri[flip, ::-1]
    return pos, tri.astype('i4')


if __name__ == '__main__':
    pos, tri = surface(*solid())
    np.savez(ROOT / 'var/pitbull/solid.npz', pos=pos, tri=tri)
