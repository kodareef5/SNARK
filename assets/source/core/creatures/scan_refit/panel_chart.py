"""Unwrap a planar casting at its measured density inside the existing atlas."""

import cv2
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from low_atlas import snap
from shells import neighbors


def planar_panel(low, plan):
    faces = low['tri'][:int(low['exterior_count'])]
    surface = low['points'][faces] - plan['centre']
    axes = np.array([plan['axisU'], plan['axisV']])
    outward = np.cross(*axes)
    normals = np.cross(surface[:, 1] - surface[:, 0], surface[:, 2] - surface[:, 0])
    facing = normals @ outward > plan['minFacing'] * np.linalg.norm(normals, axis=1)
    front = facing & (np.abs(surface @ outward).max(1) < plan['depth'])
    if not np.any(front):
        raise ValueError(f"The landmark misses the casting on {plan['name']}")
    start = np.flatnonzero(front)[np.linalg.norm(surface[front].mean(1), axis=1).argmin()]
    # The bezel and backing end the connected front even where they project onto the same plane.
    a, b, _ = neighbors(faces)
    keep = front[a] & front[b]
    graph = coo_matrix((np.ones(keep.sum()), (a[keep], b[keep])), shape=(len(faces), len(faces)))
    groups = connected_components(graph, directed=False)[1]
    ids = np.flatnonzero(groups == groups[start])

    side = 1024
    used = np.ones(len(low['uv']), bool)
    used[ids] = False
    occupied = np.zeros((side, side), 'u1')
    for tri in np.rint(low['uv'][used] * side).astype('i4'):
        cv2.fillConvexPoly(occupied, tri, 1)
    padding = plan['padding2048'] // 2
    coords = (surface[ids] @ axes.T) * (plan['texelsPerMetre2048'] / 2)
    coords += padding + 1 - coords.min(axis=(0, 1))
    outline = np.rint(coords).astype('i4')
    width, height = outline.max(axis=(0, 1)) + padding + 2
    footprint = np.zeros((height, width), 'u1')
    for tri in outline:
        cv2.fillConvexPoly(footprint, tri, 1)
    guard = cv2.dilate(footprint, np.ones((2*padding + 1, 2*padding + 1), 'u1'))
    free = np.argwhere(cv2.matchTemplate(occupied, guard, cv2.TM_CCORR) < .5)
    if not len(free):
        raise ValueError(f"The atlas has no room for {plan['name']} and its padding")
    y, x = free[len(free) // 2]
    atlas = snap((coords + [x, y]) / side)
    if atlas is None:
        raise ValueError(f"The packed UV grid collapses {plan['name']}")
    low['uv'][ids] = atlas
