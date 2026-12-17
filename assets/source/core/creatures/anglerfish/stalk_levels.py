"""Keep the hanging arch continuous by removing whole rings between bend stations."""

import numpy as np


def stalk_levels(geo, layout, split_tri):
    rows, cols = layout['face'], layout['corner']
    charts = geo['charts'][rows]
    param = geo['uv'][rows[:, None], cols]
    tube = charts == 'stalk'
    stations = np.unique(param[tube, :, 1])
    shell = {}
    for corners, indices in zip(param[tube], split_tri[tube]):
        for (u, v), i in zip(corners, indices):
            shell[np.searchsorted(stations, v), round(u*8)] = i
    mapping = {}
    for end, chart in [(0, 'stalk_root'), (len(stations)-1, 'stalk_tip')]:
        mask = charts == chart
        cap_tri, original = split_tri[mask], layout['tri'][mask]
        counts = np.bincount(original.ravel())
        hub = counts.argmax()
        mapping[end] = {vertex: index for t, s in zip(original, cap_tri) for vertex, index in zip(t, s)}
        mapping[end]['hub'] = mapping[end][hub]
    original = np.zeros(split_tri.max()+1, int)
    original[split_tri] = layout['tri']
    signature = np.sign(np.cross(param[tube][0, 1]-param[tube][0, 0], param[tube][0, 2]-param[tube][0, 0]))
    result = []
    for level, (rings, around) in enumerate( [(20, 6), (12, 6), (8, 4), (6, 3), (5, 3)]):
        ring = np.rint(np.linspace(0, len(stations)-1, rings)).astype(int)
        sides = np.rint(np.linspace(0, 8, around+1)).astype(int)
        triangles = []
        body_rings = ring[1:-1] if level == 4 else ring
        for lo, hi in zip(body_rings, body_rings[1:]):
            for a, b in zip(sides, sides[1:]):
                p, q, r, s = (shell[key] for key in [(lo,a),(lo,b),(hi,b),(hi,a)])
                triangles.extend([(p,q,r), (p,r,s)])
        for end in (ring[0], ring[-1]):
            cap = mapping[end]
            for a, b in zip(sides, sides[1:]):
                if level == 4:
                    edge = body_rings[0] if end == 0 else body_rings[-1]
                    p, q = shell[edge, a], shell[edge, b]
                else:
                    p, q = cap[original[shell[end, a]]], cap[original[shell[end, b]]]
                triangles.append((q,p,cap['hub']) if end == 0 else (p,q,cap['hub']))
        t = np.array(triangles)
        result.append(t if signature > 0 else t[:, ::-1])
    return result


