"""The close mesh: the kit's envelope (envelope.py) with the kit's skin, reduced by the engine's own reducer.

The head and the feet are held finer than the rest: a rider and a bystander look at them from a metre or two.
"""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from kit import vertex_normals

HERE = Path(__file__).resolve().parent
TRIANGLES = 60000
# The kit's bones of each part, by the start of their names. What is on none of them is the rest.
PARTS = {
    'head': ('Skull', 'Beak.', 'Neck.Crown'),
    'feet': ('Talon.', 'Fore.Palm', 'Hind.Paw', 'Fore.Pastern'),
    'fore': ('Neck.Base', 'Neck.Nape', 'Withers', 'Chest', 'Ribs.', 'Fore.Scapula', 'Fore.Radius'),
    'hind': ('Pelvis', 'Loin', 'Haunch.', 'Hind.Thigh', 'Hind.Tibia', 'Hind.Hock', 'Tail.0'),
    'scaled': ('Talon.', 'Fore.Palm', 'Hind.Paw', 'Fore.Pastern', 'Hind.Hock', 'Beak.'),
}
# Where along the kit's length the beak starts and where it is all beak, in metres ahead of the origin.
BEAK = (1.18, 1.34)
# What moving a point of each part costs the reducer, against the rest.
HOLD = {'head': 5, 'feet': 4}
# A triangle is too flat when it stands lower than this over its longest edge, in metres.
CAP = .002
MOST = 4


def part_share(mesh, part):
    """How much of each point's skin is on the bones of `part`."""
    on = np.array([str(name).startswith(PARTS[part]) for name in mesh['bones']])
    return (mesh['weights'] * on[mesh['joints']]).sum(1)


def face_parts(mesh, parts):
    """Each face's part: 0 for the rest, then `parts` in order, by where most of its corners' skin is."""
    share = np.zeros((len(mesh['points']), len(parts) + 1), 'f4')
    for column, part in enumerate(parts, 1):
        share[:, column] = part_share(mesh, part)
    share[:, 0] = mesh['weights'].sum(1) - share.sum(1)
    return share[mesh['tri']].sum(1).argmax(1)


def outside(points, tri):
    """The largest connected piece: closing a gap can seal a hollow, which leaves a shell inside."""
    graph = coo_matrix((np.ones(tri.size), (tri.ravel(), np.roll(tri, 1, axis=1).ravel())), shape=(len(points),) * 2)
    _, label = connected_components(graph, directed=False)
    keep = label[tri[:, 0]] == np.bincount(label[tri[:, 0]]).argmax()
    used, inverse = np.unique(tri[keep], return_inverse=True)
    return points[used], inverse.reshape(-1, 3).astype('i4')


def closest(points, triangles):
    """The nearest place to each point on each of its candidate triangles: the distance and the corners' weights."""
    a, b, c = (triangles[:, :, k].astype('f8') for k in range(3))
    ab, ac, ap = b - a, c - a, points[:, None].astype('f8') - a
    d00, d01, d11 = (ab * ab).sum(-1), (ab * ac).sum(-1), (ac * ac).sum(-1)
    d20, d21 = (ap * ab).sum(-1), (ap * ac).sum(-1)
    det = np.maximum(d00 * d11 - d01 * d01, 1e-30)
    v, w = (d11 * d20 - d01 * d21) / det, (d00 * d21 - d01 * d20) / det
    gap = np.linalg.norm(ap - ab * v[..., None] - ac * w[..., None], axis=-1)
    gap[(v < 0) | (w < 0) | (v + w > 1)] = np.inf
    # Outside the triangle the nearest place is on one of its edges.
    for start, edge, on in ((a, ab, 0), (a, ac, 1), (b, c - b, 2)):
        delta = points[:, None] - start
        t = np.clip((delta * edge).sum(-1) / np.maximum((edge * edge).sum(-1), 1e-30), 0, 1)
        far = np.linalg.norm(delta - t[..., None] * edge, axis=-1)
        nearer = far < gap
        gap[nearer] = far[nearer]
        v[nearer] = (t if on == 0 else 0 * t if on == 1 else 1 - t)[nearer]
        w[nearer] = (0 * t if on == 0 else t)[nearer]
    return gap, np.stack([1 - v - w, v, w], -1)


def kit_nearest(points, kit):
    """The nearest place to each point on the kit's surface: the kit points around it and their shares."""
    tree = cKDTree(kit['points'][kit['tri']].mean(1))
    corners = np.zeros((len(points), 3), 'i4')
    shares = np.zeros((len(points), 3), 'f4')
    for start in range(0, len(points), 8192):
        part = points[start:start + 8192]
        near = tree.query(part, k=16)[1]
        gap, share = closest(part, kit['points'][kit['tri'][near]])
        rows, best = np.arange(len(part)), gap.argmin(1)
        corners[start:start + 8192] = kit['tri'][near[rows, best]]
        shares[start:start + 8192] = share[rows, best]
    return corners, shares


def kit_skin(points, kit, tri):
    """Each point's skin from the nearest place on the kit's surface, evened with its neighbours' as mesh.py evens it."""
    corners, shares = kit_nearest(points, kit)
    dense = np.zeros((len(kit['points']), len(kit['bones'])), 'f4')
    np.add.at(dense, (np.arange(len(dense))[:, None], kit['joints']), kit['weights'])
    out = np.einsum('nkb,nk->nb', dense[corners], shares)
    pairs = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
    pairs = np.unique(np.concatenate([pairs, pairs[:, ::-1]]), axis=0)
    count = np.bincount(pairs[:, 0], minlength=len(points))[:, None]
    for _ in range(2):
        around = np.zeros_like(out)
        np.add.at(around, pairs[:, 0], out[pairs[:, 1]])
        out = .5 * out + .5 * around / np.maximum(count, 1)
    joints = np.argsort(-out, axis=1)[:, :MOST]
    weights = np.take_along_axis(out, joints, axis=1)
    return joints.astype('u1'), (weights / np.maximum(weights.sum(1, keepdims=True), 1e-12)).astype('f4')


def crisp(surface, kit):
    """The surface's points on the scaled legs, the feet and the beak put back on the kit's own surface.

    Nothing overlaps there, so the fill only rounded the steps between scales, which a talon shows up close.
    """
    share = part_share(surface, 'scaled')
    # The upper beak is on the skull's bone: it is what of the skull lies ahead of the jaw's hinge.
    ahead = np.clip((surface['points'][:, 2] - BEAK[0]) / (BEAK[1] - BEAK[0]), 0, 1)
    share = np.maximum(share, ahead * part_share(surface, 'head'))
    share = share * share * (3 - 2 * share)
    move = np.flatnonzero(share > 0)
    corners, shares = kit_nearest(surface['points'][move], kit)
    on_kit = np.einsum('nkc,nk->nc', kit['points'][corners], shares)
    points = surface['points'].copy()
    points[move] += share[move, None] * (on_kit - points[move])
    return points


def reduce(surface, triangles=TRIANGLES):
    """A skinned surface at `triangles`. A collapse moves a point onto another, so every point kept is one it had."""
    heaviest = surface['joints'][np.arange(len(surface['joints'])), surface['weights'].argmax(1)]
    with TemporaryDirectory() as scratch:
        scratch = Path(scratch)
        surface['points'].astype('<f4').tofile(scratch / 'positions.bin')
        surface['tri'].astype('<u4').tofile(scratch / 'indices.bin')
        heaviest.astype('u1').tofile(scratch / 'bones.bin')
        face_parts(surface, list(HOLD)).astype('u1').tofile(scratch / 'zones.bin')
        said = subprocess.run(['bun', str(HERE / 'reduce.ts'), str(scratch), str(triangles), '1', *map(str, HOLD.values())],
                              check=True, capture_output=True, text=True, cwd=HERE.parents[5])
        print(said.stdout.strip(), flush=True)
        tri = np.fromfile(scratch / 'reduced.bin', '<u4').reshape(-1, 3)
    points, tri = outside(surface['points'], without_fins(tri))
    tri = without_caps(points, tri)
    return dict(points=points, tri=tri, normals=vertex_normals(points, tri))


def without_fins(tri):
    """Triangles that are not one of two or more on the same three points: a collapse can leave such a pair back to back."""
    _, inverse, count = np.unique(np.sort(tri, axis=1), axis=0, return_inverse=True, return_counts=True)
    keep = count[inverse.ravel()] == 1
    print(f'low: {int((~keep).sum())} triangles lay back to back on the same points and are left out', flush=True)
    return tri[keep].astype('i4')


def heights(points, tri):
    """Each triangle's height over its longest edge, and which corner faces that edge."""
    t = points[tri].astype('f8')
    opposite = np.stack([np.linalg.norm(t[:, 2] - t[:, 1], axis=1), np.linalg.norm(t[:, 0] - t[:, 2], axis=1),
                         np.linalg.norm(t[:, 1] - t[:, 0], axis=1)], 1)
    area = np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
    return area / np.maximum(opposite.max(1), 1e-12), opposite.argmax(1)


def without_caps(points, tri, least=CAP):
    """Triangles with three points nearly in line are turned with their neighbour across the long edge.

    Blender's exporter drops a triangle that flat, which leaves a hole. Turning the shared edge keeps every point.
    """
    tri = tri.copy()
    for _ in range(4):
        height, corner = heights(points, tri)
        flat = np.flatnonzero(height < least)
        if not len(flat):
            break
        edges = {}
        for f, (a, b, c) in enumerate(tri.tolist()):
            edges[a, b], edges[b, c], edges[c, a] = f, f, f
        turned = set()
        for f in flat.tolist():
            c = tri[f, corner[f]]
            a, b = tri[f, (corner[f] + 1) % 3], tri[f, (corner[f] + 2) % 3]
            other = edges.get((b, a))
            if other is None or f in turned or other in turned:
                continue
            d = next(v for v in tri[other].tolist() if v not in (a, b))
            if (c, d) in edges or (d, c) in edges:
                continue
            was = np.cross(points[a] - points[b], points[d] - points[b])
            new = [np.array([a, d, c]), np.array([d, b, c])]
            sides = [np.cross(points[n[1]] - points[n[0]], points[n[2]] - points[n[0]]) for n in new]
            # The turn must leave two triangles that face as the neighbour did and are less flat than this one was.
            if min(heights(points, np.array(new))[0]) <= height[f] or any(side @ was <= 0 for side in sides):
                continue
            tri[f], tri[other] = new
            turned.update((f, other))
        if not turned:
            break
    left = int((heights(points, tri)[0] < least).sum())
    print(f'low: {left} triangles are flatter than {least * 1000:.1f} mm over their longest edge', flush=True)
    return tri


def close_mesh(kit, envelope, triangles=TRIANGLES):
    """The envelope's outside with the kit's skin, reduced, and skinned again as it then lies."""
    points, tri = outside(envelope['points'], envelope['tri'])
    joints, weights = kit_skin(points, kit, tri)
    surface = dict(points=points, tri=tri, joints=joints, weights=weights, bones=kit['bones'])
    surface['points'] = crisp(surface, kit)
    low = reduce(surface, triangles)
    joints, weights = kit_skin(low['points'], kit, low['tri'])
    return dict(**low, joints=joints, weights=weights, bones=np.array(kit['bones']), rest=kit['rest'],
                kit_bounds=np.array([kit['points'].min(0), kit['points'].max(0)]))
