"""Carry the donor's cut rim and planar foot into each reduced plate casting."""
import cv2
import numpy as np
from scipy.spatial import cKDTree
from plate_cuts import cap_triangles
from shells import loops


def rim(f):
    edges = f[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
    _, idx, n = np.unique(np.sort(edges, axis=1), axis=0, return_index=True, return_counts=True)
    ring, = loops(edges[idx[n == 1]])
    return ring


def plate_template(pp, pf, high_points, faces, kind, survey):
    from low import vertex_normals
    own = faces[kind >= 0]
    src, bary = survey.coordinates(pp, vertex_normals(pp, pf))
    corners = own[src].copy()
    # HY cuts keep texture seams. Their welded border and skirt use the same 3-D contour.
    _, top_id, inv = np.unique(np.rint(high_points*1.e6).astype('i4'), axis=0, return_index=True,
                                     return_inverse=True)
    border = top_id[rim(inv[own])]
    ring = rim(pf)
    path = high_points[border].astype('f8')
    lengths = np.linalg.norm(np.roll(path, -1, axis=0)-path, axis=1)
    phase = np.r_[0, np.cumsum(lengths)]/lengths.sum()
    low_path = pp[ring]
    spans = np.linalg.norm(np.roll(low_path, -1, axis=0)-low_path, axis=1)
    steps = np.r_[0, np.cumsum(spans[:-1])]/spans.sum()

    def match(offset, sign):
        stations = (offset+sign*steps) % 1
        edge = np.minimum(np.searchsorted(phase[1:], stations), len(border)-1)
        blend = (stations-phase[edge]) / np.maximum(1.e-20, np.diff(phase)[edge])
        predicted = (1.-blend[:, None])*path[edge] + blend[:, None]*path[(edge+1) % len(path)]
        return np.square(predicted-low_path).sum(), edge, blend

    _, edge, blend = min((match(shift, sign) for shift in phase[:-1] for sign in (1, -1)), key=lambda a: a[0])
    next_edge = (edge+1) % len(border)
    blend = np.column_stack([1-blend, blend, np.zeros_like(blend)])
    corners[ring] = np.column_stack([border[edge], border[next_edge], border[edge]])
    bary[ring] = blend
    cap_ring = rim(faces[kind == -1])
    coords = high_points[cap_ring][:, [0, 2]].astype('f4')
    thin = cv2.approxPolyDP(coords, .0008, True)[:, 0]
    cap_ring = cap_ring[cKDTree(coords).query(thin)[1]]
    cap_coords = high_points[cap_ring]
    def lengths(x):
        cumulative = np.r_[0, np.cumsum(np.linalg.norm(np.roll(x,-1,axis=0)-x, axis=1))]
        return cumulative/cumulative[-1]
    upper = np.einsum('nij,ni->nj', high_points[corners[ring]],bary[ring])
    def direction(c):
        d = c[:,[0,2]]-c[:,[0,2]].mean(0)
        return np.sum(d[:,0]*np.roll(d[:,1],-1)-d[:,1]*np.roll(d[:,0],-1))
    if direction(upper)*direction(cap_coords) < 0:
        cap_ring = cap_ring[::-1]
    t = lengths(upper)
    def aligned(roll):
        ids = np.roll(cap_ring, roll)
        lower = high_points[ids]
        s = lengths(lower)
        sample = np.column_stack([np.interp(t[:-1],s,np.r_[axis,axis[:1]]) for axis in lower.T])
        return np.square((sample-sample.mean(0))-(upper-upper.mean(0))).sum()
    cap_ring = np.roll(cap_ring,min(range(len(cap_ring)), key=aligned))
    pad_points = high_points[cap_ring]
    s = lengths(pad_points)
    pad = np.arange(len(cap_ring))+len(pp)
    walls = []
    a = b = 0
    while a < len(ring) or b < len(pad):
        if b == len(pad) or (a < len(ring) and t[a+1] <= s[b+1]):
            walls.append([ring[(a+1)%len(ring)],ring[a%len(ring)],pad[b%len(pad)]])
            a += 1
        else:
            walls.append([ring[a%len(ring)],pad[b%len(pad)],pad[(b+1)%len(pad)]])
            b += 1
    corners = np.vstack([corners, np.repeat(cap_ring[:,None],3,axis=1)])
    bary = np.vstack([bary, np.tile([1.,0.,0.],(len(pad),1))])
    caps = cap_triangles(pad_points[:, [0, 2]], np.c_[np.arange(len(pad)), np.roll(np.arange(len(pad)), -1)])
    # The disk's edge follows the outside rim. Its mate in the wall has inverse winding.
    if not np.any((caps == 0) & (np.roll(caps, -1, axis=1) == 1)):
        caps = caps[:, ::-1]
    f = np.vstack([pf, walls, pad[caps]]).astype('i4')
    mask = np.arange(len(f)) >= len(pf) + len(walls)
    canonical = np.einsum('nij,ni->nj', high_points[corners], bary)
    _, keep, inverse = np.unique(np.rint(canonical*1.e6).astype('i4'),axis=0,return_index=True,return_inverse=True)
    welded = inverse[f]
    valid = (welded != np.roll(welded,1,axis=1)).all(1)
    _, same, count = np.unique(np.sort(welded,axis=1),axis=0,return_inverse=True,return_counts=True)
    valid &= count[same] == 1
    return welded[valid].astype('i4'), corners[keep], bary[keep], inverse[pad], mask[valid]

