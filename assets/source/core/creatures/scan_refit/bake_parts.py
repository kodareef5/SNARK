"""Follow cast surfaces, their bevels and the bearings beneath them on the original scan."""

import numpy as np
from scipy.sparse import csr_matrix


def surface_mean(scan):
    xyz, inverse = np.unique(scan['points'], axis=0, return_inverse=True)
    corners = inverse[scan['tri']]
    row = corners.ravel()
    col = np.roll(corners, -1, axis=1).ravel()
    graph = csr_matrix((np.ones(len(row), 'f4'), (row, col)), shape=(len(xyz), len(xyz)))
    graph += graph.T
    graph.data /= np.repeat(np.maximum(1., graph.sum(1).A1), np.diff(graph.indptr))
    return xyz, inverse, graph


def part_field(scan, pigment, plan):
    xyz, inverse, graph = surface_mean(scan)
    count = np.bincount(inverse)
    grey = pigment @ np.array([.25, .5, .25], 'f4')
    warmth = pigment[:, 0] - pigment[:, 2]
    values = np.column_stack([grey, scan['normals'], warmth])
    fine = np.column_stack([np.bincount(inverse, weights=column) / count for column in values.T]).astype('f4')
    for _ in range(3):
        fine = .4 * fine + .6 * (graph @ fine)
    wide = fine.copy()
    for _ in range(28):
        wide = graph @ wide

    # Neighbourhoods follow the welded surface through thousands of source UV seams.
    grain = fine[:, 0] - wide[:, 0]
    bend = 1 - np.linalg.norm(wide[:, 1:4], axis=1)
    panel = (.55 * fine[:, 0] + .45 * wide[:, 0]) > plan['plateFloor']
    bevel = (fine[:, 0] > plan['rimFloor']) & (grain > plan['rimContrast']) & (bend > plan['rimBend'])
    out = np.where(panel, 0, 2)
    if 'skinWarmth' in plan:
        # Scaled skin is warm; cool metal too dark for a plate is mechanism.
        skin = fine[:, 4] > plan['skinWarmth']
        out = np.where(skin, 2, np.where(panel, 0, 5))
        bevel &= ~skin
    for bearing in plan['bearings']:
        d = (xyz - bearing[:3]) / bearing[3:]
        inside = (d * d).sum(1) <= 1
        out[inside] = 5
    for a, b, radius in plan['linkages']:
        first, last = np.array(a), np.array(b)
        axis = last - first
        t = np.clip((xyz-first) @ axis / (axis @ axis), 0, 1)
        dist = np.linalg.norm(xyz - first - t[:, None] * axis, axis=1)
        out[(dist < radius) & (fine[:, 0] < plan['linkCeiling'])] = 5
    out[bevel] = 1
    return out[inverse].astype('u1')
