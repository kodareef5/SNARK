"""Re-place the Stego's plate castings on the fitted body from layout.json: relayout.py FIT OUT.

FIT holds the fitted surfaces before any re-layout: high.npz, low0-fit.npz, bind-fit.json and the plate build's
surface.json. OUT receives high.npz, low0.npz and bind.json.
Every plate is designed in the standing frame, the frame of plates.json, and rides one bone rigidly on its parent.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
from build_plates import DorsalSurface, unit


def frame(normal, blade, side, turn, size, mirror):
    """Columns map the donor's thickness, crown and rim length, as in build_plates.place_casting."""
    lateral = unit(np.array([1., 0, 0]) - normal[0] * normal)
    forward = np.cross(lateral, normal)
    yaw = Rotation.from_rotvec(normal * np.deg2rad(turn))
    size = np.array(size, 'f8')
    if mirror:
        size[0] *= -1
    return np.column_stack([yaw.apply(lateral), blade, yaw.apply(forward)]) @ np.diag(size)


def settle_flat_charts(tri, uv, grid=65535):
    """Lay every triangle one way round in the picture on the pack's 16-bit grid, as its neighbours lie.

    A triangle with no area on the grid takes a sliver of it. Where a vertex still has triangles both ways round, the
    fewer take their own copy of it one step along the grid.
    """
    corner = np.rint(uv.astype('f8') * grid)

    def sense(c):
        u, v = c[:, 1] - c[:, 0], c[:, 2] - c[:, 0]
        return np.sign(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0])

    # Only corners that share both the point and its place in the picture become one vertex, so only they vote.
    keys = np.column_stack([tri.reshape(-1), corner.reshape(-1, 2)]).astype('i8')
    _, corner_key = np.unique(keys, axis=0, return_inverse=True)
    corner_key = corner_key.reshape(-1, 3)
    signs = sense(corner)
    vote = np.zeros(corner_key.max() + 1)
    for k in range(3):
        np.add.at(vote, corner_key[:, k], signs)
    flat = np.flatnonzero(signs == 0)
    for f in flat:
        want = np.sign(vote[corner_key[f]].sum()) or 1.
        c = corner[f]
        far = int(np.argmax([np.abs(c[1] - c[2]).sum(), np.abs(c[2] - c[0]).sum(), np.abs(c[0] - c[1]).sum()]))
        ends = c[[k for k in range(3) if k != far]]
        line = ends[1] - ends[0]
        across = np.rint(np.array([-line[1], line[0]]) / max(np.abs(line).max(), 1) * 4) if line.any() else np.array([4., 0])
        for step in (across, -across):
            moved = c.copy()
            moved[far] += step
            if not line.any():
                moved[(far + 1) % 3] += [0, 4]
            if sense(moved[None])[0] == want:
                corner[f] = moved
                break
    signs = sense(corner)
    mixed = np.zeros((corner_key.max() + 1, 2), bool)
    for k in range(3):
        mixed[corner_key[signs > 0, k], 0] = True
        mixed[corner_key[signs < 0, k], 1] = True
    for key in np.flatnonzero(mixed.all(1)):
        faces, corners = np.nonzero(corner_key == key)
        few = -1 if (signs[faces] < 0).sum() <= (signs[faces] > 0).sum() else 1
        for f, c in zip(faces[signs[faces] == few], corners[signs[faces] == few]):
            corner[f, c, 0] += 1
    return (corner / grid).astype(uv.dtype), len(flat)


def old_frame(target, normal):
    normal = np.asarray(normal, 'f8')
    lateral = unit(np.array([1., 0, 0]) - normal[0] * normal)
    outward = lateral if target['side'] == 'left' else -lateral
    angle = np.deg2rad(target['lean'])
    blade = normal * np.cos(angle) + outward * np.sin(angle)
    return frame(normal, blade, target['side'], target['turn'], target['scale'], target['mirror'])


def new_frame(plate, normal):
    # Lean is measured in the cross-section, from the back's own fore-aft slope, so a row stands as one fence.
    sagittal = unit(normal * np.array([0, 1, 1]))
    # On the steep neck and tail a plate stands part way from the slope's normal towards vertical.
    up = plate.get('upright', 0)
    sagittal = unit(sagittal * (1 - up) + np.array([0, 1., 0]) * up)
    out = np.array([1., 0, 0]) * (1 if plate['side'] == 'left' else -1)
    angle = np.deg2rad(plate['lean'])
    blade = unit(sagittal * np.cos(angle) + out * np.sin(angle))
    pitch = np.deg2rad(plate.get('pitch', 0))
    blade = Rotation.from_rotvec([pitch, 0, 0]).apply(blade)
    return frame(normal, blade, plate['side'], plate.get('turn', 0), plate['scale'], plate['mirror'])


def depth_order(names, parent):
    """Depth first from the root, children by name: the exporter's bone order."""
    children = {}
    for name, p in zip(names, parent):
        children.setdefault(p, []).append(name)
    order = []
    def visit(name):
        order.append(name)
        for child in sorted(children.get(name, [])):
            visit(child)
    for root in sorted(children[None]):
        visit(root)
    return order


def apply(m, p):
    return np.einsum('nij,nj->ni', m[:, :, :3], p) + m[:, :, 3]


def invert(m):
    r = np.linalg.inv(m[:3, :3])
    return np.hstack([r, -(r @ m[:3, 3])[:, None]])


class Layout:
    def __init__(self, fit):
        self.plan = json.loads((HERE / 'layout.json').read_text())
        old = json.loads((HERE / 'plates.json').read_text())
        self.old = old['plates']
        self.normals = [o['normal'] for o in json.loads((fit / 'surface.json').read_text())['orientation']]
        self.high = dict(np.load(fit / 'high.npz'))
        self.low = dict(np.load(fit / 'low0-fit.npz'))
        self.bind = json.loads((fit / 'bind-fit.json').read_text())
        h = self.high
        body = h['tri'][h['face_plate'] < 0]
        # The standing body, without any plate, bears the new sockets.
        self.roof = DorsalSurface(dict(points=h['scan'].astype('f4'), tri=body))
        self.source = {}
        for i, t in enumerate(self.old):
            best = self.source.get(t['source'])
            if best is None or np.prod(t['scale']) > np.prod(self.old[best]['scale']):
                self.source[t['source']] = i

    def bones(self):
        """The tek rig: native bones in their order with plate parents moved, then the added plate joints."""
        b = self.bind
        names = list(b['names'])
        parent = {n: (b['names'][p] if p >= 0 else None) for n, p in zip(b['names'], b['parent'])}
        template = {n: n for n in names}
        for plate in self.plan['plates']:
            if plate['bone'] not in parent:
                names.append(plate['bone'])
                template[plate['bone']] = plate['template']
            parent[plate['bone']] = plate['parent']
        order = depth_order(names, [parent[n] for n in names])
        return order, parent, template

    def place(self, plate):
        mid = self.plan['midline']
        sign = 1 if plate['side'] == 'left' else -1
        base = np.array([mid + sign * plate['offset'], 0., plate['z']])
        base[1] = float(self.roof.height(base[None].astype('f4'))[0]) - self.plan['seatDepth'] - plate.get('sink', 0)
        normal = self.roof.socket_normal(base, plate['radius'])
        i = self.source[plate['donor']]
        old = self.old[i]
        f_new = new_frame(plate, normal)
        f_old = old_frame(old, self.normals[i])
        linear = f_new @ np.linalg.inv(f_old)
        return base, linear, i, np.asarray(old['base'], 'f8')

    def build(self):
        order, parent, template = self.bones()
        index = {n: k for k, n in enumerate(order)}
        h, l = self.high, self.low
        A = {n: h['assembly_pose'][list(h['bones']).index(n)] for n in h['bones']}
        P = {n: h['pose'][list(h['bones']).index(n)] for n in h['bones']}
        # Source castings keep the standing place of the bones they rode before the re-layout.
        self.before = dict(A)
        for n in order:
            if n not in A:
                A[n], P[n] = A[parent[n]], P[parent[n]]
        placed = [self.place(p) for p in self.plan['plates']]
        for p, (base, *_rest) in zip(self.plan['plates'], placed):
            A[p['bone']] = A[p['parent']]
            P[p['bone']] = P[p['parent']]
        # The broad plates' edge contacts stay with their plate.
        for edge in [n for n in order if n.startswith('edge_')]:
            A[edge] = A[parent[edge]]
            P[edge] = P[parent[edge]]
        high = self.mesh(h, placed, order, index, A, high=True)
        high['bones'] = np.array(order)
        high['assembly_pose'] = np.stack([A[n] for n in order]).astype(h['assembly_pose'].dtype)
        high['pose'] = np.stack([P[n] for n in order]).astype(h['pose'].dtype)
        low = self.mesh(l, placed, order, index, A, high=False)
        low['bones'] = np.array(order)
        bind = self.rig(order, parent, template, placed, A)
        return high, low, bind

    def mesh(self, m, placed, order, index, A, high):
        old_bones = list(m['bones'])
        remap = np.array([index[n] for n in old_bones])
        faces = m['tri']
        count = len(faces) if high else int(m['exterior_count'])
        plate = m['face_plate'][:len(faces)]
        body = np.flatnonzero(plate < 0)
        exterior_body = body[body < count]
        interior = body[body >= count]
        m = dict(m)
        if not high:
            # Interior faces have no flank; pad so every face list has one entry per face.
            m['flank'] = np.concatenate([m['flank'], np.zeros(len(faces) - count, m['flank'].dtype)])
        per_face = [k for k in m if m[k].ndim and len(m[k]) == len(faces) and k != 'tri']
        per_vertex = [k for k in m if m[k].ndim and len(m[k]) == len(m['points'])]
        keep = np.unique(faces[body])
        new_index = np.full(len(m['points']), -1, 'i8')
        new_index[keep] = np.arange(len(keep))
        verts = {k: [m[k][keep]] for k in per_vertex}
        sources = [keep]
        verts['joints'][0] = remap[m['joints'][keep]].astype(m['joints'].dtype)
        tris, attrs, offset = [], {k: [] for k in per_face}, len(keep)
        def take(ids):
            tris.append(new_index[faces[ids]])
            for k in per_face:
                attrs[k].append(m[k][ids])
        take(exterior_body)
        standing = 'scan' if high else 'survey_points'
        for j, (p, (base, linear, source, old_base)) in enumerate(zip(self.plan['plates'], placed)):
            ids = np.flatnonzero(plate == source)
            used, local = np.unique(faces[ids], return_inverse=True)
            sources.append(used)
            if high:
                stand = m['scan'][used].astype('f8')
            else:
                # Each low casting is rigid on its own bone, so its standing place is that bone's assembly.
                stand = apply(np.broadcast_to(self.before[old_bones[m['joints'][used[0], 0]]], (len(used), 3, 4)), m['points'][used].astype('f8'))
            moved = (stand - old_base) @ linear.T + base
            to_bind = invert(A[p['parent']])
            bind = moved @ to_bind[:, :3].T + to_bind[:, 3]
            normal_map = np.linalg.inv(linear).T
            for k in per_vertex:
                v = m[k][used]
                if k == 'points':
                    v = bind
                elif k == standing:
                    v = moved
                elif k in ('normals', 'scan_normals'):
                    # Low normals are per vertex in bind; scan normals are in the standing frame.
                    if k == 'scan_normals':
                        v = unit(v.astype('f8') @ normal_map.T)
                    else:
                        g = self.before[old_bones[m['joints'][used[0], 0]]][:, :3]
                        v = unit(unit(v.astype('f8') @ g.T) @ normal_map.T) @ to_bind[:, :3].T
                elif k == 'joints':
                    v = np.zeros_like(v)
                    v[:, 0] = index[p['bone']]
                elif k == 'weights':
                    v = np.zeros_like(v)
                    v[:, 0] = 1
                verts[k].append(v.astype(m[k].dtype))
            tri = local.reshape(-1, 3) + offset
            if np.linalg.det(linear) < 0:
                tri = tri[:, ::-1]
            tris.append(tri)
            for k in per_face:
                v = m[k][ids]
                if k == 'face_plate':
                    v = np.full(len(ids), j, v.dtype)
                elif k == 'uv' and v.ndim == 3 and np.linalg.det(linear) < 0:
                    v = v[:, ::-1]
                attrs[k].append(v)
            offset += len(used)
        exterior = sum(len(t) for t in tris)
        take(interior)
        out = {k: np.concatenate(v) for k, v in verts.items()}
        out['tri'] = np.concatenate(tris).astype(m['tri'].dtype)
        for k in per_face:
            out[k] = np.concatenate(attrs[k])
        for k in m:
            if k not in out:
                out[k] = m[k]
        if high:
            # The bake reads the scan's colours by vertex, so each vertex names the scan vertex it came from.
            out['vertex_source'] = np.concatenate(sources)
        if not high:
            out['exterior_count'] = np.array(exterior)
            out['flank'] = out['flank'][:exterior]
            # Plate copies keep their donor's picture exactly; only the body needs settling.
            body_faces = out['face_plate'] < 0
            out['uv'][body_faces], self.settled = settle_flat_charts(out['tri'][body_faces], out['uv'][body_faces])
        return out

    def rig(self, order, parent, template, placed, A):
        b = self.bind
        old = {n: k for k, n in enumerate(b['names'])}
        heads = {n: b['heads'][k] for n, k in old.items()}
        standing = {n: b['standingHeads'][k] for n, k in old.items()}
        lengths = {n: b['lengths'][k] for n, k in old.items()}
        ratios = {n: b['ratios'][k] for n, k in old.items()}
        for p, (base, linear, source, old_base) in zip(self.plan['plates'], placed):
            back = invert(A[p['parent']])
            heads[p['bone']] = (back[:, :3] @ base + back[:, 3]).tolist()
            standing[p['bone']] = base.tolist()
            crown = self.high['scan'][np.unique(self.high['tri'][self.high['face_plate'] == source])].astype('f8')
            top = ((crown - old_base) @ linear.T + base)
            lengths[p['bone']] = float(np.max(np.linalg.norm(top - base, axis=1)))
            ratios[p['bone']] = ratios.get(template[p['bone']], 1.) if p['bone'] not in ratios else ratios[p['bone']]
        for edge in [n for n in order if n.startswith('edge_')]:
            heads[edge], standing[edge] = heads[parent[edge]], standing[parent[edge]]
        out = dict(b)
        out.update(names=order, heads=[heads[n] for n in order], standingHeads=[standing[n] for n in order],
                   lengths=[lengths[n] for n in order], ratios=[ratios.get(n, 1.) for n in order],
                   parent=[order.index(parent[n]) if parent[n] else -1 for n in order],
                   templates={n: template[n] for n in order if template[n] != n})
        return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('fit', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    layout = Layout(args.fit)
    high, low, bind = layout.build()
    args.out.mkdir(parents=True, exist_ok=True)
    np.savez(args.out / 'high.npz', **high)
    np.savez_compressed(args.out / 'low0.npz', **low)
    (args.out / 'bind.json').write_text(json.dumps(bind, separators=(',', ':')) + '\n')
    print(json.dumps(dict(plates=len(layout.plan['plates']), bones=len(bind['names']),
                          highTriangles=len(high['tri']), lowTriangles=len(low['tri']),
                          lowExterior=int(low['exterior_count'])), indent=1))


if __name__ == '__main__':
    main()
