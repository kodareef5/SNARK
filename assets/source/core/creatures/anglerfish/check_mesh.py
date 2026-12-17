"""Check the shipped primitives, their UV orientation and the jaw's closed skin."""

import json
import sys

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from mesh_io import HERE, HINTS, OUT

sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent/'carbonemys/tex'))
from paint import Source


def areas(points):
    delta = points[:, 1:] - points[:, :1]
    return np.linalg.norm(np.cross(delta[:, 0], delta[:, 1]), axis=1)


def manifold(tri):
    e = np.stack((tri, np.roll(tri,-1,axis=1)), axis=-1).reshape(-1, 2)
    edges, inv, counts = np.unique(np.sort(e,axis=1),axis=0,return_inverse=True,return_counts=True)
    balance = np.bincount(inv.ravel(), weights=np.where(e[:, 0] < e[:, 1], 1, -1))
    return int(np.sum(counts != 2)), int(np.count_nonzero(balance))


def uv_components(t, p, uv):
    # A pole may have several UV corners at the same point on its closed skin.
    key = np.c_[p, uv]
    _, inv = np.unique(key, axis=0, return_inverse=True)
    tri = inv.ravel()[t]
    a, b = tri.ravel(), np.roll(tri, -1, axis=1).ravel()
    return connected_components(coo_matrix((np.ones(len(a)),(a,b))), directed=False, return_labels=False)


def inspect(path, level):
    src = Source(path)
    if len(src.doc['materials']) != 1 or src.doc['materials'][0]['name'] != 'anglerfish' or src.doc.get('skins'):
        raise ValueError(f'{path.name} has an unexpected material or skin')
    prim = src.doc['meshes'][0]['primitives'][0]
    attr = {k:src.accessor(i) for k, i in prim['attributes'].items()}
    tri = src.accessor(prim['indices']).reshape(-1, 3)
    p = attr['POSITION']
    if any(not np.isfinite(v).all() for v in attr.values()):
        raise ValueError(f'{path.name} has a non-finite vertex attribute')
    _, inv = np.unique(p, axis=0, return_inverse=True)
    edge, winding = manifold(inv.ravel()[tri])
    area = areas(p[tri])
    stats = dict(triangles=len(tri), vertices=len(p), welded=len(np.unique(p, axis=0)), boundary_or_branch=edge,
                 unbalanced_edges=winding, collapsed_triangles=int(sum(area < 1e-12)))
    if level < 4:
        uv = attr['TEXCOORD_0']
        a, b = (uv[tri[:, j]]-uv[tri[:, 0]] for j in (1, 2))
        det = a[:, 0]*b[:, 1]-a[:, 1]*b[:, 0]
        stats['uv_flips'] = int(sum(det >= 0))
        stats['islands'] = int(uv_components(tri, p, uv))
    elif 'TEXCOORD_0' in attr or 'COLOR_0' not in attr:
        raise ValueError(f'{path.name} needs flat colour')
    if level == 0:
        missing = [name for name in HINTS if not attr['_HINT_'+name.upper()].any()]
        if missing or len(p) >= .6*len(tri):
            raise ValueError(f'{path.name} needs its skinning hints and vertex budget')
    return stats


def main():
    table = [inspect(HERE/('body.glb' if i == 0 else f'body_LOD{i}.glb'),i) for i in range(6)]
    print(json.dumps(table,indent=2))
    fine = table[0]
    if fine['boundary_or_branch'] or fine['unbalanced_edges'] or fine['uv_flips'] or fine['collapsed_triangles']:
        raise ValueError('The closest mesh has a surface fault')
    if [r['triangles'] for r in table[1:]] != [3500, 1400, 500, 160, 60]:
        raise ValueError('The distance meshes missed their targets')
    (OUT/'mesh-check.json').write_text(json.dumps(table,indent=2)+'\n')


if __name__ == '__main__':
    main()
