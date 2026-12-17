"""Weights for the Argentavis's body: each feather card wholly on its own bone, the shell by distance to the bones that
may move it, smoothed over the surface. The lower beak is told from the upper by distance over the surface from each
tip, so the open mouth parts where its two halves meet."""

import heapq

import bpy
import numpy as np

from rig import FEATHERS, all_bones

# Bones a shell vertex may take, by where it is. Names without a side are the body's.
WING = ('humerus', 'forearm', 'hand')
LEG = ('thigh', 'shin', 'tarsus', 'toes', 'hallux')
JAW_TIP, BEAK_TIP, CROWN = (0, -1.58, .84), (0, -1.47, 1.26), (0, -1.12, 1.46)
SMOOTHING = 12


def segment_distance(p, a, b):
    ab = np.subtract(b, a)
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1)


def weld(points):
    """Index of each vertex's welded twin, so the weights cross the UV seams."""
    key = np.round(points / 1e-5).astype(np.int64)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return first, inverse.ravel()


def neighbours(count, edges):
    out = [[] for _ in range(count)]
    for a, b in edges:
        if a != b:
            out[a].append(b)
            out[b].append(a)
    return out


def geodesic(points, near, seed):
    dist = np.full(len(points), np.inf)
    start = int(np.argmin(np.linalg.norm(points - seed, axis=1)))
    dist[start] = 0
    heap = [(0., start)]
    while heap:
        d, i = heapq.heappop(heap)
        if d > dist[i]:
            continue
        for j in near[i]:
            nd = d + float(np.linalg.norm(points[i] - points[j]))
            if nd < dist[j]:
                dist[j] = nd
                heapq.heappush(heap, (nd, j))
    return dist


def allowed(name, p):
    """Where on the shell a bone may pull."""
    x, y, z = p.T
    base, _, side = name.rpartition('_')
    if side in ('l', 'r') and base in WING + LEG:
        s = 1 if side == 'l' else -1
        if base in WING:
            reach = {'humerus': .3, 'forearm': .9, 'hand': 1.9}[base]
            return (s * x > reach) & (z > .8)
        return (s * x > .04) & (z < .9) & (y > -.45)
    if name in ('head', 'jaw'):
        return y < -.95
    if name in ('neck_1', 'neck_2', 'neck_3'):
        return (y < -.45) & (np.abs(x) < .5)
    if name == 'tail':
        return y > .25
    if name in ('chest', 'spine'):
        return np.abs(x) < 1.
    return np.abs(x) < .8


def shell_weights(points, near, body):
    names = [b[0] for b in body]
    weights = np.zeros((len(points), len(names)))
    for k, (name, _, head, tail) in enumerate(body):
        d = segment_distance(points, np.array(head), np.array(tail))
        weights[:, k] = allowed(name, points) / (d ** 4 + 1e-4)
    jaw = geodesic(points, near, JAW_TIP) < np.minimum(geodesic(points, near, BEAK_TIP), geodesic(points, near, CROWN))
    jaw &= points[:, 1] < -1.02
    weights[jaw, names.index('head')] = 0
    weights[~jaw, names.index('jaw')] = 0
    keep = weights > 0
    weights /= np.maximum(weights.sum(1, keepdims=True), 1e-12)
    for _ in range(SMOOTHING):
        mean = np.array([weights[n].mean(0) if n else weights[i] for i, n in enumerate(near)])
        weights = np.where(keep, .5 * weights + .5 * mean, 0)
        weights /= np.maximum(weights.sum(1, keepdims=True), 1e-12)
    # Four bones at most, as the game skins.
    order = np.argsort(-weights, axis=1)
    weights[np.arange(len(points))[:, None], order[:, 4:]] = 0
    weights[weights < .02] = 0
    weights /= np.maximum(weights.sum(1, keepdims=True), 1e-12)
    return names, weights


def bind(obj, arm):
    mesh = obj.data
    count = len(mesh.vertices)
    points = np.empty(count * 3)
    mesh.vertices.foreach_get('co', points)
    points = points.reshape(-1, 3)
    feather = np.zeros(count)
    mesh.attributes['_FEATHER'].data.foreach_get('value', feather)
    feather = np.rint(feather).astype(int)
    first, twin = weld(points)
    edges = np.empty(len(mesh.edges) * 2, np.int64)
    mesh.edges.foreach_get('vertices', edges)
    edges = twin[edges.reshape(-1, 2)]
    shell = feather[first] == 0
    near = neighbours(len(first), [e for e in edges if shell[e[0]] and shell[e[1]]])
    body = [b for b in all_bones() if b[0] not in {f['name'] for f in FEATHERS}]
    names, welded = shell_weights(points[first], near, body)
    obj.vertex_groups.clear()
    groups = {name: obj.vertex_groups.new(name=name) for name, *_ in all_bones()}
    for i in range(count):
        if feather[i]:
            groups[FEATHERS[feather[i] - 1]['name']].add([i], 1., 'REPLACE')
            continue
        row = welded[twin[i]]
        for k in np.flatnonzero(row):
            groups[names[k]].add([i], float(row[k]), 'REPLACE')
    obj.parent = arm
    obj.modifiers.new('skin', 'ARMATURE').object = arm
    return names, welded, twin
