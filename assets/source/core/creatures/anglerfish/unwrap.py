"""Pack the anatomical charts with independent, eight-pixel gutters."""

import json
import sys

import numpy as np
from rectpack import MaxRectsBaf, MaxRectsBssf, newPacker

from mesh_io import HERE, OUT

sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent / 'pitbull/tex'))
import unwrap as dog

SIZE = 2048
GUTTER = 8
HEAD = {'head', 'jaw', 'mouth', 'eye_l', 'eye_r', 'lure', 'fangs_upper', 'fangs_lower'}


def twice_area(xy):
    a, b = xy[:, 1] - xy[:, 0], xy[:, 2] - xy[:, 0]
    return a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]


def aspect(xyz):
    sides = xyz - np.roll(xyz, -1, axis=1)
    area = np.linalg.norm(np.cross(sides[:, 0], sides[:, 1]), axis=1)
    return np.sum(sides ** 2, axis=2).max(1) / np.maximum(area, 1e-14)


def triangulate(geo):
    faces = geo['faces']
    quads = np.flatnonzero(faces[:, 3] >= 0)
    first = np.tile([0, 1, 2], (len(faces), 1))
    second = np.tile([0, 2, 3], (len(quads), 1))
    pos, uv = geo['positions'][faces[quads]], geo['uv'][quads]

    def cost(a, b):
        fold = twice_area(uv[:, a]) * twice_area(uv[:, b]) <= 0
        return np.maximum(aspect(pos[:, a]), aspect(pos[:, b])) + 1e8 * fold

    alternate = cost([1, 2, 3], [1, 3, 0]) < cost([0, 1, 2], [0, 2, 3])
    first[quads[alternate]], second[alternate] = [1, 2, 3], [1, 3, 0]
    face = np.r_[np.arange(len(faces)), quads]
    corners = np.vstack([first, second])
    return face, corners, faces[face[:, None], corners]


def shelves(sizes, fraction, algorithm):
    packer = newPacker(pack_algo=algorithm, rotation=True)
    for i, (w, h) in enumerate(sizes):
        packer.add_rect(int(np.ceil(w * fraction)) + 2*GUTTER,
                        int(np.ceil(h * fraction)) + 2*GUTTER, rid=i)
    packer.add_bin(SIZE, SIZE)
    packer.pack()
    boxes = {i: (x, y, w, h) for _, x, y, w, h, i in packer.rect_list()}
    return boxes if len(boxes) == len(sizes) else None


def divide(weights):
    boxes = {}

    def place(ids, x, y, w, h):
        if len(ids) == 1:
            boxes[int(ids[0])] = (x, y, w, h)
            return
        cdf = weights[ids].cumsum() / weights[ids].sum()
        k = np.argmin(abs(cdf[:-1] - .5)) + 1
        if w >= h:
            dx = int(np.clip(round(w*cdf[k-1]), 1, w-1))
            place(ids[:k], x, y, dx, h)
            place(ids[k:], x+dx, y, w-dx, h)
        else:
            dy = int(np.clip(round(h*cdf[k-1]), 1, h-1))
            place(ids[:k], x, y, w, dy)
            place(ids[k:], x, y+dy, w, h-dy)

    place(np.argsort(-weights), 0, 0, SIZE, SIZE)
    return boxes


def choose_boxes(sizes, fill):
    bound = SIZE / np.sqrt(sizes.prod(1).sum())
    best = None
    best_scale = 0.
    for algorithm in (MaxRectsBssf, MaxRectsBaf):
        low, high = 0, bound
        for _ in range(18):
            scale = (low + high) / 2
            boxes = shelves(sizes, scale, algorithm)
            if boxes:
                if scale > best_scale:
                    best, best_scale = boxes, scale
                low = scale
            else:
                high = scale
    def inner(boxes):
        return np.array([[boxes[i][2]-2*GUTTER, boxes[i][3]-2*GUTTER] for i in range(len(sizes))])

    if best and np.sum(inner(best).prod(1)*fill) >= .81 * SIZE**2:
        return best
    target = sizes.prod(1)
    weights = target.copy()
    for _ in range(80):
        boxes = divide(weights)
        net = np.maximum(1, inner(boxes)).prod(1)
        ratio = (target/target.sum()) / (net/net.sum())
        if np.max(abs(np.log(ratio))) < .035:
            break
        weights *= np.clip(ratio**.4, .85, 1.18)
    return boxes


def main():
    geo = np.load(OUT / 'geometry.npz')
    face, corner, tri = triangulate(geo)
    local = geo['uv'][face[:, None], corner].astype(float)
    role = geo['parts'][face]
    chart = geo['charts'][face]
    xyz = geo['positions'][tri]
    skin = .5*np.linalg.norm(np.cross(xyz[:, 1]-xyz[:, 0], xyz[:, 2]-xyz[:, 0]), axis=1)
    tiles = []
    for label in np.unique(chart):
        ids = np.flatnonzero(chart == label)
        uv = local[ids].copy()
        uv -= uv.min(axis=(0, 1))
        uv /= np.maximum(uv.max(axis=(0, 1)), 1e-15)
        if twice_area(uv).sum() < 0:
            uv[..., 1] = 1 - uv[..., 1]
        signed = twice_area(uv)
        if signed.min() <= 0:
            raise ValueError(f'{label} has {sum(signed<=0)} folded triangles')
        fill = signed.sum() / 2
        density = np.where(np.isin(role[ids], list(HEAD)), 1.5, 1.)
        area = np.sum(skin[ids]*density**2) / fill
        spatial = xyz[ids, 1:] - xyz[ids, :1]
        derivative = np.linalg.solve(uv[:, 1:]-uv[:, :1], spatial)
        lengths = np.average(np.linalg.norm(derivative, axis=2), axis=0, weights=signed)
        ratio = np.clip(lengths[0]/lengths[1], .025, 40)
        tiles.append((ids, uv, np.sqrt(area*np.array([ratio, 1/ratio])), fill))
    boxes = choose_boxes(np.array([t[2] for t in tiles]), np.array([t[3] for t in tiles]))
    packed = np.empty_like(local)
    for i, (ids, uv, size, fill) in enumerate(tiles):
        x, y, w, h = boxes[i]
        if min(w, h) <= 2*GUTTER:
            raise ValueError('An island has no room inside its gutter')
        if (w > h) != (size[0] > size[1]):
            uv = np.stack([1-uv[..., 1], uv[..., 0]], axis=2)
        uv = ([x+GUTTER, y+GUTTER] + uv * [w-2*GUTTER, h-2*GUTTER]) / SIZE
        _, wedges = np.unique(uv.reshape(-1, 2), axis=0, return_inverse=True)
        packed[ids] = dog.snap_positive(uv, wedges.reshape(-1, 3))
    coverage, overlaps = dog.occupied(packed)
    if overlaps:
        raise ValueError(f'The atlas has {overlaps} overlapping texels')
    uv_area = twice_area(packed)/2
    density = {str(key): round(SIZE*np.sqrt(uv_area[role == key].sum()/skin[role == key].sum()), 1)
               for key in np.unique(role)}
    np.savez(OUT / 'corners.npz', tri=tri, face=face, corner=corner, uv=packed.astype('f4'))
    stats = dict(charts=len(tiles), coverage=coverage, overlaps=overlaps, padding=GUTTER,
                 density=density, worst_aspect=float(aspect(xyz).max()), slivers=int(sum(aspect(xyz)>8)))
    (OUT / 'uv.json').write_text(json.dumps(stats, indent=2)+'\n')
    print(stats, flush=True)


if __name__ == '__main__':
    main()
