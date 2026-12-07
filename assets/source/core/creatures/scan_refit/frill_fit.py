"""Place a rigid cranial casting using the skull's measured pitch and turn."""

import numpy as np


def heads_under(rig, root):
    branch = np.zeros(len(rig['names']), bool)
    for i, parent in enumerate(rig['parent']):
        branch[i] = i == root or (parent >= 0 and branch[parent])
    return branch


def yaw(angle):
    s, c = np.sin(angle), np.cos(angle)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def pitch(angle):
    s, c = np.sin(angle), np.cos(angle)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def bearing(v):
    return yaw(np.arctan2(v[0], v[2])) @ pitch(-np.arctan2(v[1], np.hypot(v[0], v[2])))


def cranial_pose(plan, rig, bind, pose):
    spec = plan['posture']
    name = spec['skull']
    i = rig['names'].index(name)
    root, tip, end = plan['segments'][name]
    marks = plan['landmarks']
    raw_axis = np.asarray(marks[tip]) - marks[root]
    native = np.asarray(rig['rest']).reshape(-1, 3)
    tail = native[rig['names'].index(end)] if isinstance(end, str) else np.asarray(end)
    turn = bearing(raw_axis) @ bearing(tail - native[i]).T
    hinge = np.asarray(bind['heads'][i])
    target = pose[i, :3, :3] @ hinge + pose[i, :3, 3]
    common = np.eye(4)
    common[:3, :3], common[:3, 3] = turn, target - turn @ hinge
    result = pose.copy()
    result[heads_under(rig, i)] = common
    return result


def straightened_reference(plan, rig, raw, normals, joints, weights, scale, offset):
    name = plan['posture']['skull']
    i = rig['names'].index(name)
    start, end, _ = plan['segments'][name]
    axis = np.asarray(plan['landmarks'][end]) - plan['landmarks'][start]
    hinge = np.asarray(plan['landmarks'][start]) * scale + offset
    undo = yaw(-np.arctan2(axis[0], axis[2]))
    share = np.sum(weights * heads_under(rig, i)[joints], axis=1)
    points, directions = raw.copy(), normals.copy()
    for start in range(0, len(raw), 32768):
        sl = slice(start, start + 32768)
        points[sl] += share[sl, None] * ((raw[sl] - hinge) @ (undo - np.eye(3)).T)
        m = np.eye(3) + share[sl, None, None] * (undo - np.eye(3))
        n = np.linalg.solve(m.transpose(0, 2, 1), normals[sl, :, None])[:, :, 0]
        directions[sl] = n / np.maximum(1.e-9, np.linalg.norm(n, axis=1, keepdims=True))
    return points, directions


def finish_frill_weights(rig, joints, weights):
    names = rig['names']
    frill = np.array([name.startswith('frill_') for name in names])[joints]
    head = heads_under(rig, names.index('skull'))[joints]
    pane = np.sum(weights * frill, axis=1)
    alpha = np.clip((pane - .28) / .45, 0, 1)
    alpha *= alpha * (3 - 2 * alpha)
    shifted = weights * (~head) * alpha[:, None]
    return weights - shifted + weights * frill * (shifted.sum(1) / np.maximum(1.e-10, pane))[:, None]


def hold_outline(high, low, witnesses):
    from trimesh.triangles import closest_point

    points = low['points']
    faces = low['tri'][:int(low['exterior_count'])]
    owners = low['joints'][:, 0]
    for witness in witnesses:
        face, u, v = witness['source']
        target = np.array([1-u-v, u, v]) @ high['points'][high['tri'][face]]
        bone = list(low['bones']).index(witness['bone'])
        patch = faces[(owners[faces] == bone).all(1)]
        if not len(patch):
            raise ValueError(f'No rigid exterior belongs to {witness["bone"]}')
        coordinates = points[patch]
        nearest = closest_point(coordinates, np.broadcast_to(target, (len(patch), 3)))
        index = np.linalg.norm(nearest-target, axis=1).argmin()
        shift = target-nearest[index]
        if np.linalg.norm(shift) > witness['radius']:
            raise ValueError('The outline landmark is beyond its casting')
        # The selected facet meets its source witness. The next ring absorbs the correction.
        triangle = points[patch[index]]
        ids = np.flatnonzero(owners == bone)
        nearest = closest_point(np.broadcast_to(triangle, (len(ids), 3, 3)), points[ids])
        t = np.clip(1-np.linalg.norm(points[ids]-nearest, axis=1) / witness['radius'], 0, 1)
        points[ids] += (t*t*(3-2*t))[:, None] * shift
