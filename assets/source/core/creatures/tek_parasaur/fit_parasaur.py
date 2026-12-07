"""Fit the Tek Parasaur scan to the Parasaur's bones: fit_parasaur.py SCRATCH [--scan-dir DIR].

Writes bind.json beside this file and SCRATCH/high.npz: the scan moved into the bind, with skin weights and a
region per face (3 glass, 4 light, 255 neither).
"""
import argparse
import hashlib
import io
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
KIT = HERE.parent / 'scan_refit'
sys.path.insert(0, str(KIT))
from fit import bone_map, fit_high, placement, unit
from source import read_glb


def bind_skeleton(plan, rig, scale, offset):
    """Native joint directions at the scan's lengths, and the rigid map from each bind bone onto the scan."""
    names, parents = rig['names'], rig['parent']
    native = np.asarray(rig['rest']).reshape(-1, 3)
    marks = {k: np.asarray(v) * scale + offset for k, v in plan['landmarks'].items()}
    heads = np.zeros_like(native)
    pose = np.tile(np.eye(4), (len(names), 1, 1))
    lengths, ratios = [], []
    for i, name in enumerate(names):
        h, t, end = plan['segments'][name]
        tail = native[names.index(end)] if isinstance(end, str) else np.asarray(end)
        direction = unit(tail - native[i])
        length = float(np.linalg.norm(marks[t] - marks[h]))
        parent = parents[i]
        # Every joint sits where its parent's map puts the scanned joint.
        heads[i] = marks[name] if parent < 0 else np.linalg.solve(pose[parent], np.r_[marks[name], 1])[:3]
        if name in plan['skullFrame']:
            pose[i] = pose[parent]
        elif name in plan['scanTurn']:
            pose[i, :3, 3] = marks[name] - heads[i]
        else:
            pose[i] = bone_map(heads[i], heads[i] + direction * length, marks[h], marks[t], stretch=False)
        lengths.append(length)
        ratios.append(length / np.linalg.norm(tail - native[i]))
    legs = [i for i, n in enumerate(names) if n.startswith(('thigh', 'shank', 'hock', 'upper_arm', 'forearm'))]
    native_legs = sum(np.linalg.norm(native[names.index(plan['segments'][names[i]][1])] - native[i]) for i in legs)
    leg_scale = sum(lengths[i] for i in legs) / native_legs
    return heads, pose, np.array(lengths), np.array(ratios), leg_scale


def girths(plan, rig, native, heads, lengths, points, joints, weights):
    """How much thicker the scan is than the native body around each bone, for the hit zones' radii."""
    names = rig['names']
    rest = np.asarray(rig['rest']).reshape(-1, 3)
    def read(name, dtype, width):
        return np.fromfile(native / f'{name}.bin', dtype).reshape(-1, width)
    donor, dj, dw = read('positions', '<f4', 3), read('joints', 'u1', 4), read('weights', '<f4', 4)
    donor_bone = dj[np.arange(len(dj)), dw.argmax(1)]
    own_bone = joints[np.arange(len(joints)), weights.argmax(1)]

    def spread(p, a, b):
        t = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        return np.percentile(np.linalg.norm(p - a - t[:, None] * (b - a), axis=1), 75)

    out = []
    for i, name in enumerate(names):
        end = plan['segments'][name][2]
        tail = rest[names.index(end)] if isinstance(end, str) else np.asarray(end)
        own_tail = heads[i] + unit(tail - rest[i]) * lengths[i]
        own, theirs = points[own_bone == i], donor[donor_bone == i]
        # The crest tip carries no skin of its own here; its zone keeps the native radius.
        out.append(spread(own, heads[i], own_tail) / spread(theirs, rest[i], tail) if len(own) and len(theirs) else 1.)
    return np.array(out)


def rigid_parts(plan, p, glass):
    """The crest, the dorsal blades and the glass panes that seed each blade."""
    x, y, z = p.T
    line = np.array(plan['crest']['above'])
    crest = (z >= line[0, 0]) & (z <= line[-1, 0]) & (y > np.interp(z, line[:, 0], line[:, 1])) & (np.abs(x) < .03)
    spec = plan['fins']
    near = (np.abs(x) < .025) & (z > spec['from']) & (z < spec['to']) & ~crest
    # The armour top beside each blade; the blade rises from it.
    bins = np.floor((z[near] - spec['from']) / .004).astype(int)
    side = near.copy()
    side[near] = np.abs(x[near]) > .011
    top = np.full(bins.max() + 1, -np.inf)
    np.maximum.at(top, np.floor((z[side] - spec['from']) / .004).astype(int), y[side])
    floor = np.interp(np.arange(len(top)), np.flatnonzero(np.isfinite(top)), top[np.isfinite(top)])
    blade = near & (np.abs(x) < spec['halfWidth'])
    blade[near] &= y[near] > floor[bins] + spec['rise']
    seed = blade & glass & (np.abs(x) < spec['glassWidth'])
    return crest, blade, seed


def label_blades(points, tri, blade, seed, reach=.012):
    """Number the blades from the neck back. Each blade's glass pane is one surface; its frame joins the nearest pane."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    xyz, inverse = np.unique(points, axis=0, return_inverse=True)
    inverse = inverse.ravel()
    corners = inverse[tri]
    corners = corners[seed[tri].all(1)]
    edges = np.concatenate([corners[:, [0, 1]], corners[:, [1, 2]], corners[:, [2, 0]]])
    graph = coo_matrix((np.ones(len(edges), 'u1'), edges.T), shape=(len(xyz), len(xyz)))
    _, labels = connected_components(graph, directed=False)
    welded = labels[inverse]
    sizes = np.bincount(welded[seed], minlength=labels.max() + 1)
    big = np.flatnonzero(sizes > 200)
    span = np.array([np.percentile(points[seed & (welded == k), 2], [5, 95]) for k in big])
    big, span = big[np.argsort(-span.mean(1))], span[np.argsort(-span.mean(1))]
    rank = np.full(labels.max() + 1, -1)
    # The two faces of one pane can be separate surfaces; they share its place along the back.
    count = 0
    for k, (lo, hi) in zip(big, span):
        if count and min(hi, last[1]) - max(lo, last[0]) > .5 * (hi - lo):
            rank[k] = count - 1
            continue
        rank[k], last, count = count, (lo, hi), count + 1
    known = seed & (rank[welded] >= 0)
    distance, near = cKDTree(points[known]).query(points[blade])
    out = np.full(len(points), -1)
    out[np.flatnonzero(blade)[distance < reach]] = rank[welded[known]][near[distance < reach]]
    return out


def heat(plan, rig, marks, scan, tri, scratch):
    """Blender's bone heat on a reduced scan with bones along the scanned joints, carried to every scan point."""
    import pyfqmr
    names, parents = rig['names'], rig['parent']
    xyz, inverse = np.unique(scan, axis=0, return_inverse=True)
    simplify = pyfqmr.Simplify()
    simplify.setMesh(xyz.astype(float), inverse.ravel()[tri].astype(np.int32))
    simplify.simplify_mesh(target_count=120000, aggressiveness=6, max_iterations=150, preserve_border=False)
    reduced, faces, _ = simplify.getMesh()
    tails = np.array([marks[plan['segments'][n][1]] for n in names])
    heads = np.array([marks[n] for n in names])
    deform = [n for n in names if not n.startswith('crest')]
    np.savez(scratch / 'heat-in.npz', points=reduced.astype('f4'), tri=faces.astype('i4'), names=names,
             parent=np.array(parents), heads=heads, tails=tails, deform=deform)
    subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
                    '--python', str(HERE / 'heat_weights.py'), '--', str(scratch / 'heat-in.npz'),
                    str(scratch / 'heat-out.npz')], check=True)
    field = np.load(scratch / 'heat-out.npz')['weights']
    good = field.sum(1) > .5
    distance, near = cKDTree(reduced[good]).query(scan, k=6)
    kernel = 1 / np.maximum(distance, 1e-4) ** 2
    weights = np.einsum('nk,nkb->nb', kernel / kernel.sum(1, keepdims=True), field[good][near])
    return weights / np.maximum(weights.sum(1, keepdims=True), 1e-9)


def cyan_points(source):
    image = np.asarray(Image.open(io.BytesIO(source['images']['base'])).convert('RGB'), 'f4') / 255
    h, w = image.shape[:2]
    uv = source['uv']
    r, g, b = image[np.clip((uv[:, 1] * h).astype(int), 0, h - 1), np.clip((uv[:, 0] * w).astype(int), 0, w - 1)].T
    cyan = np.minimum(g, b)
    return (cyan - r > .12) & (cyan - r > .3 * cyan)


def region_per_face(source, plan, crest, blade_id):
    image = np.asarray(Image.open(io.BytesIO(source['images']['base'])).convert('RGB'), 'f4') / 255
    h, w = image.shape[:2]
    tri = source['tri']
    corners = source['uv'][tri]
    # A pane face can span several honeycomb cells, so it is read at seven points, not at its centre alone.
    weights = np.array([[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4], [1, 2, 2], [2, 1, 2], [2, 2, 1]], 'f4')
    lit, light = np.zeros(len(tri)), np.zeros(len(tri))
    for weight in weights / weights.sum(1, keepdims=True):
        uv = np.einsum('k,nkj->nj', weight, corners)
        r, g, b = image[np.clip((uv[:, 1] * h).astype(int), 0, h - 1), np.clip((uv[:, 0] * w).astype(int), 0, w - 1)].T
        cyan = np.minimum(g, b)
        chroma = cyan - r
        lit += (chroma > .12) & (chroma > .3 * cyan)
        light += (chroma > .13) & (chroma > .3 * cyan) & (cyan > .31)
    glass_part = (crest[tri].sum(1) >= 2) | ((blade_id[tri] >= 0).sum(1) >= 2)
    region = np.full(len(tri), 255, 'u1')
    region[glass_part & (lit >= 2)] = 3
    region[~glass_part & (light >= 4)] = 4
    return region


def seat_fin(spec, names, points, joints, weights, blade_id):
    """Put the fin under the saddle on a joint of its own inside the seat, where a saddle shrinks it. Returns its head and length."""
    part = blade_id == spec['blade']
    joints[part], weights[part] = [len(names), 0, 0, 0], [1, 0, 0, 0]
    fin = points[part]
    head = np.array([0, fin[:, 1].min() - spec['depth'], (fin[:, 2].min() + fin[:, 2].max()) / 2])
    print(f'Seat fin {spec["blade"]} rides {spec["bone"]} from {np.round(head, 3).tolist()}', flush=True)
    return head, float(fin[:, 1].max() - head[1])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scratch', type=Path)
    parser.add_argument('--scan-dir', type=Path, default=HERE.parents[4] / 'var/tek-scans')
    args = parser.parse_args()
    scratch = args.scratch.resolve()
    scratch.mkdir(parents=True, exist_ok=True)
    plan = json.loads((HERE / 'landmarks.json').read_text())
    path = args.scan_dir / plan['source']
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != plan['sha256']:
            raise ValueError('Scan differs from the credited source')
    source = read_glb(path)
    native = scratch / plan['family']
    native.mkdir(exist_ok=True)
    subprocess.run(['bun', str(KIT / 'native.ts'), plan['family'], str(native)], check=True)
    rig = json.loads((native / 'rig.json').read_text())
    names = rig['names']
    scale, offset = placement(plan, rig)
    axes = np.array(plan['axes'], 'f4')
    oriented, normal = source['points'] @ axes.T, source['normals'] @ axes.T
    scan = (oriented * scale + offset).astype('f4')
    print(f'{scale:.4f} metres per scan unit', flush=True)

    marks = {k: np.asarray(v) * scale + offset for k, v in plan['landmarks'].items()}
    weights = heat(plan, rig, marks, scan, source['tri'], scratch)
    # Heat reaches over the barrel; the legs let go of the back.
    limbs = [i for i, n in enumerate(names) if n.startswith(('thigh', 'upper_arm'))]
    weights[:, limbs] *= np.clip((.30 - oriented[:, 1:2]) / .03, 0, 1)
    weights /= weights.sum(1, keepdims=True)

    glass = cyan_points(source)
    crest, blade, seed = rigid_parts(plan, oriented, glass)
    blade_id = label_blades(oriented, source['tri'], blade, seed)
    print(f'{crest.sum()} crest points; {blade_id.max() + 1} blades', flush=True)
    # A rigid part takes one blend for all its points, the mean of the armour it stands in.
    weights[crest] = np.eye(len(names))[names.index('crest_root')]
    tree = cKDTree(oriented)
    for k in range(blade_id.max() + 1):
        part = blade_id == k
        foot = oriented[part][oriented[part, 1] < oriented[part, 1].min() + .006]
        near = np.unique(np.concatenate(tree.query_ball_point(foot, .012)))
        near = near[(blade_id[near] < 0) & ~crest[near]]
        weights[part] = weights[near].mean(0)
    # Each sole and hand moves whole below its joint.
    marks = plan['landmarks']
    for bone in ('toes_l', 'toes_r', 'manus_l', 'manus_r'):
        anchor = np.asarray(marks[bone])
        reach = np.linalg.norm(oriented[:, [0, 2]] - anchor[[0, 2]], axis=1)
        below = oriented[:, 1] < anchor[1] - .004
        alpha = below * np.clip((.05 - reach) / .015, 0, 1)
        alpha *= np.clip((anchor[1] - .004 - oriented[:, 1]) / .006, 0, 1)
        weights *= 1 - alpha[:, None]
        weights[:, names.index(bone)] += alpha
    which = np.argsort(-weights, axis=1, kind='stable')[:, :4]
    w = np.take_along_axis(weights, which, axis=1)
    w /= w.sum(1, keepdims=True)
    joints = which.astype('u1')

    heads, pose, lengths, ratios, leg_scale = bind_skeleton(plan, rig, scale, offset)
    rest, placed, normals, error, _ = fit_high(scan, normal, pose, joints, w, {})
    if error > .001:
        raise ValueError('The fitted scan missed its one-millimetre round trip')
    # The blade counts toward its armour's girth as the other blades do.
    girth = girths(plan, rig, native, heads, lengths, rest, joints, w)
    fin = plan['seatFin']
    head, length = seat_fin(fin, names, rest, joints, w, blade_id)
    names = [*names, fin['bone']]
    parent = [*rig['parent'], names.index(fin['parent'])]
    heads, lengths = np.vstack([heads, head]), np.r_[lengths, length]
    ratios, girth = np.r_[ratios, 1.], np.r_[girth, 1.]
    region = region_per_face(source, plan, crest, blade_id)
    print(f'{(region == 3).sum()} glass faces, {(region == 4).sum()} light faces', flush=True)
    np.savez(scratch / 'high.npz', points=rest, normals=normals, tri=source['tri'], uv=source['uv'], scan=placed,
             scan_normals=normal, pose=pose, scale=scale, offset=offset, bones=names, joints=joints, weights=w,
             face_region=region, crest=crest, blade=blade_id.astype('i1'))
    bind = dict(names=names, heads=heads.round(8).tolist(), ratios=ratios.round(8).tolist(),
                lengths=lengths.round(8).tolist(), legScale=round(float(leg_scale), 8))
    rows = ',\n    '.join(json.dumps(row) for row in bind['heads'])
    (HERE / 'bind.json').write_text(
        '{\n  "names": ' + json.dumps(names) + ',\n  "heads": [\n    ' + rows + '\n  ],\n  "ratios": ' +
        json.dumps(bind['ratios']) + ',\n  "lengths": ' + json.dumps(bind['lengths']) +
        ',\n  "legScale": ' + str(bind['legScale']) + ',\n  "girths": ' + json.dumps(girth.round(4).tolist()) +
        ',\n  "parent": ' + json.dumps(parent) + ',\n  "templates": ' + json.dumps({fin['bone']: fin['parent']}) + '\n}\n')
    print(f'{len(rest)} points; round trip {error * 1000:.4f} mm; legs {leg_scale:.3f} of the Parasaur\'s')


if __name__ == '__main__':
    main()
