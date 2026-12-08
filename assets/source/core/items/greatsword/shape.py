"""Make the greatsword's close mesh from the HY 3D scan.

    python shape.py SCAN.glb [--scratch DIR] [--triangles N]

The grip is turned onto the blade's axis and lengthened (frame.py). One flat's half of the scan is reduced in Blender,
its slits closed where they cross the middle, and it is laid out once; the other half is its mirror and shares its
texels. Writes low0.npz beside this file, and the lengthened scan that bake.py reads to SCRATCH/high.npz.
"""
import argparse
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import binary_erosion, binary_fill_holes, grey_closing
from trimesh.intersections import slice_faces_plane

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[1] / 'creatures' / 'scan_refit'))
import atlas  # noqa: E402
from atlas import border, edges, genus, loops  # noqa: E402
import frame  # noqa: E402
from low import compact, weld  # noqa: E402
from low_atlas import connectivity, partition  # noqa: E402
from source import read_glb  # noqa: E402

SIDE = 2048
PADDING = 8
# Game z of the cuts across the blade: it is too long for one chart in the square, so it goes in three of equal area.
BLADE_CUTS = (3.6, 5.18)
# The blade's cracks are filled before the reduction from this game z on, past the skull's teeth: the bake draws them.
CRACKS_FROM = 2.6
# The height map that finds them, in scan units: its texel and the radius of the closing, under a crack's width.
CRACK_TEXEL = 0.0002
CRACK_RADIUS = 12
# Points of the blade this near the middle, in metres, go onto it.
EDGE_SNAP = 0.004
# How far points inside the rim move off the middle plane, in metres, so the halves share only the rim.
LIFT = 0.0005
# Edges shorter than this, in metres, are collapsed: the pack's positions would stack their ends.
SHORTEST = 0.0003
# Corners whose faces turn further apart than this, in degrees, get normals of their own.
CREASE = 50


def clean(p, f):
    """Without faces of no area and faces made twice, which the scan has a few of."""
    n = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    f = f[np.linalg.norm(n, axis=1) > 1e-11]
    _, inv, count = np.unique(np.sort(f, axis=1), axis=0, return_inverse=True, return_counts=True)
    return compact(p, f[count[inv] == 1])


def fill_cracks(p, f):
    """The half's points in the blade's cracks lifted to the flat around them, so the reduction spends nothing there.

    The half is the +z side of the turned scan; a crack is where a closing of its height map stands above it.
    """
    corners = np.array([[1, 0, 0], [0, 1, 0], [0, 0, 1], [1 / 3, 1 / 3, 1 / 3], [.5, .5, 0], [0, .5, .5], [.5, 0, .5],
                        [2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3]])
    samples = np.einsum('kc,fcd->fkd', corners, p[f]).reshape(-1, 3)
    origin = p[:, :2].min(0)
    cells = np.floor((samples[:, :2] - origin) / CRACK_TEXEL).astype(int)
    height = np.zeros(cells.max(0)[::-1] + 1, 'f4')
    np.maximum.at(height, (cells[:, 1], cells[:, 0]), samples[:, 2] - frame.MIRROR_Z)
    r = CRACK_RADIUS
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    disk = xx ** 2 + yy ** 2 <= r * r
    closed = grey_closing(height, footprint=disk)
    # Not near the outline, which stays on the middle plane.
    inside = binary_erosion(binary_fill_holes(height > 0), structure=disk, iterations=2)
    at = np.floor((p[:, :2] - origin) / CRACK_TEXEL).astype(int)
    lifted = closed[at[:, 1], at[:, 0]] + frame.MIRROR_Z
    blade = (frame.game(p)[:, 2] > CRACKS_FROM) & inside[at[:, 1], at[:, 0]]
    out = p.copy()
    out[blade, 2] = np.maximum(p[blade, 2], lifted[blade])
    return out


def welded(p, f, only=None):
    """Points within a micrometre made one, of those in `only` where given, and faces left with a repeated point dropped."""
    key = np.rint(p * 1e6).astype(np.int64)
    if only is not None:
        key[~only] = np.column_stack([np.full(np.count_nonzero(~only), -1), np.flatnonzero(~only), np.zeros(np.count_nonzero(~only))])
    _, keep, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    p, f = p[keep], inv.ravel()[f].astype('i4')
    return compact(p, f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])])


def manifold(p, f):
    """The reduced half with its coincident points made one, and the faces that leaves on an edge of three or more dropped.

    The reducer keeps points it has stacked on one another where the cracks were filled; the holes this leaves are
    closed with the rest.
    """
    p, f = clean(*welded(p, f))
    e = np.sort(edges(f), axis=1)
    _, inv, uses = np.unique(e, axis=0, return_inverse=True, return_counts=True)
    crowded = (uses[inv.ravel()] > 2).reshape(3, -1).any(0)
    return compact(p, f[~crowded])


def decimated(p, f, triangles, scratch):
    scratch.mkdir(parents=True, exist_ok=True)
    source, target = scratch / 'half-scan.npz', scratch / 'half-low.npz'
    np.savez(source, points=p, tri=f)
    run = subprocess.run(['blender', '-b', '--factory-startup', '-noaudio', '--python-exit-code', '1', '--python',
                          str(HERE / 'decimate.py'), '--', str(source), str(target), str(triangles)],
                         capture_output=True, text=True)
    if run.returncode:
        raise RuntimeError(run.stdout[-2000:] + run.stderr[-2000:])
    with np.load(target) as made:
        return made['points'].astype('f8'), made['tri'].astype('i4')


def ear_clip(points):
    """Triangles over a simple polygon in the plane, counter-clockwise, as index triples into `points`."""
    idx = list(range(len(points)))
    out = []

    def area(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])

    while len(idx) > 3:
        for k in range(len(idx)):
            i, j, l = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = points[i], points[j], points[l]
            if area(a, b, c) <= 1e-14:
                continue
            if any(area(a, b, points[m]) >= 0 and area(b, c, points[m]) >= 0 and area(c, a, points[m]) >= 0
                   for m in idx if m not in (i, j, l)):
                continue
            out.append((i, j, l))
            idx.pop(k)
            break
        else:
            return None
    return out + [tuple(idx)]


def across(points):
    """A loop's points in the plane its Newell normal faces, so a loop turning about that normal runs counter-clockwise."""
    n = np.cross(points, np.roll(points, -1, axis=0)).sum(0)
    n /= np.linalg.norm(n)
    u = np.cross(n, [1., 0, 0] if abs(n[0]) < .9 else [0, 1., 0])
    u /= np.linalg.norm(u)
    return np.column_stack([points @ u, points @ np.cross(n, u)])


def cap(order, plane, known):
    """Triangles over a loop given counter-clockwise, or None where one of their diagonals is already an edge."""
    tris = ear_clip(plane)
    if tris is None:
        return None
    for t in tris:
        for i, j in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            side = abs(i - j) in (1, len(order) - 1)
            if not side and tuple(sorted((order[i], order[j]))) in known:
                return None
    return [order[list(t)] for t in tris]


def close_border(p, f):
    """The outline put on the middle plane, holes there capped facing +z, and other holes filled.

    A hole on the plane is where a dent in the +z flat reaches past the middle; the mirror would make it a slot.
    """
    caps, added = [], []
    known = {tuple(e) for e in np.sort(edges(f), axis=1).tolist()}
    for ring in loops(f):
        order = ring[::-1]
        if np.abs(p[ring, 2] - frame.MIRROR_Z).max() < 5e-4:
            p[ring, 2] = frame.MIRROR_Z
            plane = p[order][:, :2]
            if np.sum(plane[:, 0] * np.roll(plane[:, 1], -1) - np.roll(plane[:, 0], -1) * plane[:, 1]) <= 0:
                continue
        else:
            plane = across(p[order])
        made = cap(order, plane, known)
        if made is None:
            # A fan from a new middle point never joins three faces on one edge.
            middle = len(p) + len(added)
            added.append(p[ring].mean(0))
            made = [(order[i], order[(i + 1) % len(order)], middle) for i in range(len(order))]
        caps.extend(made)
        known |= {tuple(sorted(e)) for t in made for e in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0]))}
    return np.vstack([p, np.reshape(added, (-1, 3))]), np.vstack([f, np.array(caps, 'i4').reshape(-1, 3)])


def patch(p, f, take):
    """The faces with the region `take` replaced by a flat fan over its rim, or None where that does not fit."""
    region = f[take]
    rings = loops(region)
    if len(rings) != 1 or genus(region) == 0:
        return None
    ring = rings[0]
    tris = ear_clip(across(p[ring]))
    if tris is None:
        return None
    patched = np.vstack([f[~take], ring[np.array(tris)]])
    _, uses = np.unique(np.sort(edges(patched), axis=1), axis=0, return_counts=True)
    return patched if uses.max() <= 2 else None


def flatten_handles(p, f):
    """The scan's little tunnels in the blade's cracks, each replaced by a flat patch over its rim.

    A chart cannot be laid flat around a tunnel; the bake puts the cracks back. Tunnels too large to patch, such as
    between the skull's teeth and the blade, stay for the charts to cut.
    """
    for _ in range(100):
        if genus(f) == 0:
            return f
        graph = connectivity(p, f)
        patched = None
        for regions in (300, 150, 80, 40):
            for ids in partition(graph, regions):
                if genus(f[ids]) == 0:
                    continue
                take = np.zeros(len(f), bool)
                take[ids] = True
                for _ in range(8):
                    patched = patch(p, f, take)
                    if patched is not None:
                        break
                    take |= np.isin(f, np.unique(f[take])).any(1)
                if patched is not None:
                    break
            if patched is not None:
                break
        if patched is None:
            return f
        f = patched
    return f


def halves(p, f, axis, at):
    """The surface below and above the plane where coordinate `axis` is `at`, each welded along its new rim.

    Points a hair from the plane are moved off it first, so no new point lands on one and welds to it.
    """
    p = p.copy()
    near = np.abs(p[:, axis] - at) < 1e-5
    p[near, axis] = at + np.where(p[near, axis] < at, -1e-5, 1e-5)
    normal = np.eye(3)[axis]
    below = slice_faces_plane(p, f, -normal, normal * at)[:2]
    above = slice_faces_plane(p, f, normal, normal * at)[:2]
    return [welded(q, g, np.abs(q[:, axis] - at) < 1e-9) for q, g in (below, above)]


def lengthen(p, f):
    """Cuts the half at frame.CUT, moves the pommel's side back by frame.SHIFT and joins the two rings with a tube."""
    (lp, lf), (rp, rf) = halves(p, f, 0, frame.CUT)
    lp = lp.copy()
    lp[:, 0] -= frame.SHIFT
    key = {tuple(np.round(q[1:], 9)): i for i, q in enumerate(lp) if abs(q[0] - (frame.CUT - frame.SHIFT)) < 1e-9}
    strip = []
    for a, b in border(rf).tolist():
        if abs(rp[a, 0] - frame.CUT) > 1e-9 or abs(rp[b, 0] - frame.CUT) > 1e-9:
            continue
        a2, b2 = key[tuple(np.round(rp[a, 1:], 9))], key[tuple(np.round(rp[b, 1:], 9))]
        a, b = a + len(lp), b + len(lp)
        strip += [(b, a, a2), (b, a2, b2)]
    return np.vstack([lp, rp]), np.vstack([lf, rf + len(lp), np.array(strip, 'i4')])


def cut_blade(p, f):
    """The half cut across at BLADE_CUTS, and each face's zone counted from the pommel."""
    for z in BLADE_CUTS:
        (bp, bf), (ap, af) = halves(p, f, 2, z)
        p = np.vstack([bp, ap])
        p, f = welded(p, np.vstack([bf, af + len(bp)]), np.abs(p[:, 2] - z) < 1e-9)
    return p, f, np.searchsorted(BLADE_CUTS, p[f].mean(1)[:, 2])


def without_twins(f):
    """Without faces made twice. A lone face the reducer left and the cap over its rim make a flap of no volume."""
    _, inv, count = np.unique(np.sort(f, axis=1), axis=0, return_inverse=True, return_counts=True)
    return f[count[inv.ravel()] == 1]


def collapse_short(p, f, zone):
    """Edges under SHORTEST made one point, a rim point kept where there is one, unless that crowds an edge."""
    rim = np.zeros(len(p), bool)
    rim[border(f).ravel()] = True
    skip = set()
    while True:
        pair = np.unique(np.sort(edges(f), axis=1), axis=0)
        short = pair[np.linalg.norm(p[pair[:, 0]] - p[pair[:, 1]], axis=1) < SHORTEST]
        short = [e for e in map(tuple, short.tolist()) if e not in skip]
        if not short:
            return (*compact(p, f), zone)
        a, b = short[0]
        keep, drop = (b, a) if rim[b] and not rim[a] else (a, b)
        g = np.where(f == drop, keep, f)
        alive = (g[:, 0] != g[:, 1]) & (g[:, 1] != g[:, 2]) & (g[:, 2] != g[:, 0])
        _, uses = np.unique(np.sort(edges(g[alive]), axis=1), axis=0, return_counts=True)
        _, twice = np.unique(np.sort(g[alive], axis=1), axis=0, return_counts=True)
        if uses.max() > 2 or twice.max() > 1:
            skip.add((a, b))
            continue
        f, zone = g[alive], zone[alive]


def off_middle(p, f, zone):
    """The half with only its rim on the middle plane, so the mirror shares no inner edge.

    Caps of dents and snapped points lie on the plane inside the rim; they move LIFT off it. An inner edge between two
    rim points is split at a lifted middle point.
    """
    rim = np.zeros(len(p), bool)
    rim[border(f).ravel()] = True
    on = np.abs(p[:, 0]) < 1e-6
    p = p.copy()
    p[on & ~rim, 0] = -LIFT
    f, zone = f.copy(), zone.copy()
    while True:
        pair, uses = np.unique(np.sort(edges(f), axis=1), axis=0, return_counts=True)
        chord = (uses == 2) & rim[pair[:, 0]] & rim[pair[:, 1]] & on[pair[:, 0]] & on[pair[:, 1]]
        if not chord.any():
            return p, f, zone
        a, b = pair[np.flatnonzero(chord)[0]]
        middle = len(p)
        p = np.vstack([p, (p[a] + p[b]) / 2 * [0, 1, 1] + [-LIFT, 0, 0]])
        on, rim = np.append(on, False), np.append(rim, False)
        split = np.flatnonzero(np.isin(f, [a, b]).sum(1) == 2)
        made, zones = [], []
        for t in split:
            k = [i for i in range(3) if {f[t, i], f[t, (i + 1) % 3]} == {a, b}][0]
            u, v, w = f[t, k], f[t, (k + 1) % 3], f[t, (k + 2) % 3]
            made += [(u, middle, w), (middle, v, w)]
            zones += [zone[t]] * 2
        keep = np.ones(len(f), bool)
        keep[split] = False
        f = np.vstack([f[keep], np.array(made, f.dtype)])
        zone = np.concatenate([zone[keep], zones])


def corner_normals(p, f, chart):
    """A normal at each corner, one per point within a chart, so normals split only where the texture does.

    A point's charts share its smooth normal unless their own ones turn more than CREASE degrees apart. On the middle
    plane the normal lies in the plane, smooth across the mirror, unless the two halves meet sharper than that.
    """
    n = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    unit = n / np.maximum(1e-15, np.linalg.norm(n, axis=1, keepdims=True))
    weight = np.zeros(f.shape)
    for i in range(3):
        a = p[f[:, (i + 1) % 3]] - p[f[:, i]]
        b = p[f[:, (i + 2) % 3]] - p[f[:, i]]
        cos = (a * b).sum(1) / np.maximum(1e-15, np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1))
        weight[:, i] = np.arccos(np.clip(cos, -1, 1))
    pairs = np.column_stack([f.ravel(), np.repeat(chart, 3)])
    wedge, inv = np.unique(pairs, axis=0, return_inverse=True)
    inv = inv.ravel()
    own = np.zeros((len(wedge), 3))
    np.add.at(own, inv, (weight[..., None] * unit[:, None, :]).reshape(-1, 3))
    whole = np.zeros((len(p), 3))
    np.add.at(whole, wedge[:, 0], own)

    def unit_rows(v):
        return v / np.maximum(1e-15, np.linalg.norm(v, axis=1, keepdims=True))

    own, whole = unit_rows(own), unit_rows(whole)
    limit = np.cos(np.radians(CREASE))
    sharp = np.zeros(len(p), bool)
    np.logical_or.at(sharp, wedge[:, 0], (own * whole[wedge[:, 0]]).sum(1) < np.sqrt((1 + limit) / 2))
    chosen = np.where(sharp[wedge[:, 0]][:, None], own, whole[wedge[:, 0]])
    seam = np.abs(p[wedge[:, 0], 0]) < 1e-6
    flat = chosen.copy()
    flat[:, 0] = 0
    flat = unit_rows(flat)
    # The normal and its mirror image are twice its angle to the plane apart.
    smooth = seam & ((chosen * flat).sum(1) > np.sqrt((1 + limit) / 2))
    chosen[smooth] = flat[smooth]
    return chosen[inv].reshape(len(f), 3, 3)


def half_mesh(scan, triangles, scratch):
    """The reduced, closed and lengthened half on the -x side of the game's frame, x up to 0, and its faces' zones."""
    p, f = clean(*weld(scan['points'].astype('f8'), scan['tri']))
    p = frame.turn(p)
    q, g, _ = slice_faces_plane(p, f, [0, 0, 1], [0, 0, frame.MIRROR_Z])
    q[np.abs(q[:, 2] - frame.MIRROR_Z) < 1e-7, 2] = frame.MIRROR_Z
    q, g = clean(*weld(q, g))
    # Caps, the grip's tube and the blade's cuts add about a hundred triangles to the half.
    p, f = manifold(*decimated(fill_cracks(q, g), g, triangles // 2 - 150, scratch))
    p, f = close_border(p, f)
    f = without_twins(f)
    # The reducer moves a few points a hair past the middle; the mirror would cross them.
    p[:, 2] = np.maximum(p[:, 2], frame.MIRROR_Z)
    # The cutting edge is so thin the scan crosses the middle in slits; on the middle there, they fold no chart.
    edge = (p[:, 2] - frame.MIRROR_Z < EDGE_SNAP / frame.SCALE) & (frame.game(p)[:, 2] > CRACKS_FROM)
    p[edge, 2] = frame.MIRROR_Z
    p, f = compact(p, flatten_handles(p, f))
    p, f = lengthen(p, f)
    p, f, zone = collapse_short(*off_middle(*cut_blade(frame.game(p), f)))
    _, uses = np.unique(np.sort(edges(f), axis=1), axis=0, return_counts=True)
    if uses.max() > 2:
        raise ValueError(f'{np.count_nonzero(uses > 2)} edges of the half join more than two faces')
    if np.abs(p[border(f).ravel(), 0]).max() > 1e-6:
        raise ValueError('the half is open off the middle plane')
    return p, f, zone


def mirror(p, f, uv, normals):
    """The whole sword: the half and its mirror across x = 0, which shares its points on the middle plane."""
    seam = np.abs(p[:, 0]) < 1e-6
    p[seam, 0] = 0
    twin = np.arange(len(p))
    twin[~seam] = len(p) + np.arange(np.count_nonzero(~seam))
    flip = np.array([-1., 1, 1])
    points = np.vstack([p, p[~seam] * flip])
    faces = np.vstack([f, twin[f[:, ::-1]]])
    return points, faces, np.vstack([uv, uv[:, ::-1]]), np.vstack([normals, normals[:, ::-1] * flip]), seam


def high_mesh(scan):
    """The whole scan turned and lengthened by copies of the slab, in the game's frame: what the bake reads."""
    p, uv, f = frame.turn(scan['points']), scan['uv'].astype('f8'), scan['tri']
    keep = slice_faces_plane(p, f, [1, 0, 0], [frame.CUT + frame.PERIOD, 0, 0], uv=uv)
    rest = slice_faces_plane(p, f, [-1, 0, 0], [frame.CUT + frame.PERIOD, 0, 0], uv=uv)
    slab = slice_faces_plane(*rest[:2], [1, 0, 0], [frame.CUT, 0, 0], uv=rest[2])
    pommel = slice_faces_plane(*rest[:2], [-1, 0, 0], [frame.CUT, 0, 0], uv=rest[2])
    pieces = [keep]
    for k in range(frame.COPIES + 1):
        moved = slab[0].copy()
        moved[:, 0] -= k * frame.PERIOD
        pieces.append((moved, slab[1], slab[2]))
    moved = pommel[0].copy()
    moved[:, 0] -= frame.SHIFT
    pieces.append((moved, pommel[1], pommel[2]))
    points, faces, uvs, at = [], [], [], 0
    for q, g, u in pieces:
        points.append(q)
        faces.append(g + at)
        uvs.append(u)
        at += len(q)
    return frame.game(np.vstack(points)), np.vstack(faces).astype('i4'), np.vstack(uvs).astype('f4')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scan', type=Path)
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-greatsword'))
    parser.add_argument('--triangles', type=int, default=8000)
    args = parser.parse_args()
    scan = read_glb(args.scan)
    p, f, zone = half_mesh(scan, args.triangles, args.scratch)
    uv, _, groups = atlas.unwrap(p, f, zone, SIDE, PADDING)
    uv[:, :, 1] = 1 - uv[:, :, 1]
    chart = np.zeros(len(f), int)
    for k, ids in enumerate(groups):
        chart[ids] = k
    normals = corner_normals(p, f, chart)
    points, faces, uvs, corners, seam = mirror(p, f, uv, normals)
    wedges = np.c_[f.ravel(), np.rint(uv.reshape(-1, 2) * 65535), np.rint(normals.reshape(-1, 3) * 1000)]
    split = len(np.unique(wedges, axis=0))
    # Each half draws its own vertices: the mirror's tangents turn the other way, even on the middle plane.
    print(f'{len(faces)} triangles, {len(points)} points, {2 * split} vertices drawn: '
          f'{2 * split / len(points):.3f} to a point, {np.count_nonzero(seam)} on the middle plane', flush=True)
    print('extent', np.round(points.min(0), 3), np.round(points.max(0), 3), f'grip {frame.grip_metres():.3f} m',
          flush=True)
    np.savez_compressed(HERE / 'low0.npz', points=points.astype('f4'), tri=faces.astype('i4'), uv=uvs.astype('f4'),
                        normals=corners.astype('f4'))
    hp, hf, huv = high_mesh(scan)
    np.savez(args.scratch / 'high.npz', points=hp.astype('f4'), tri=hf, uv=huv)
    print(f'lengthened scan: {len(hf)} triangles', flush=True)


if __name__ == '__main__':
    main()
