"""Render the close body, jaw poses, atlas edges and every distance mesh."""

import argparse
import importlib.util
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[4] / 'var/anglerfish'
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('pitbull_review', HERE.parent / 'pitbull/review.py')
studio = importlib.util.module_from_spec(spec)
spec.loader.exec_module(studio)

VIEWS = [
    ('Side', [1, 0, 0]), ('Front', [0, -1, 0]), ('Three-quarter', [1, -.85, .23]),
    ('Top', [0, 0, 1]), ('Below', [0, 0, -1]),
]
TEX = HERE / 'tex'


def read_geometry():
    with np.load(OUT / 'geometry.npz') as file:
        return dict(file.items())


def native_edges(faces):
    edges = set()
    for corners in faces:
        polygon = corners[corners >= 0]
        edges.update(tuple(sorted(pair)) for pair in zip(polygon, np.roll(polygon, -1)))
    return edges


def clay_mesh(geometry):
    faces = geometry['faces']
    quad = faces[:, 3] >= 0
    tri = np.concatenate((faces[:, :3], faces[quad][:, (0, 2, 3)]))
    position = geometry['positions']
    p = position[tri]
    weighted = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    normal = np.zeros_like(position)
    for indices in tri.T:
        np.add.at(normal, indices, weighted)
    return dict(pos=position, tri=tri, normal=studio.unit(normal)[tri],
                role=np.concatenate((geometry['parts'], geometry['parts'][quad])))


def wire_edges(mesh, geometry):
    edges = native_edges(geometry['faces'])
    tri = mesh['tri']
    mesh['edge_flags'] = np.array([
        [tuple(sorted((f[(i + 1) % 3], f[(i + 2) % 3]))) in edges for i in range(3)]
        for f in tri])
    p = mesh['pos'][tri]
    mesh['double_area'] = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)


def read_textures(mesh):
    for key, role in [('base', 'base'), ('bump', 'normal'), ('packed', 'packed')]:
        with Image.open(TEX / f'anglerfish_{role}.png') as tex:
            mesh[key] = np.array(tex.convert('RGB'))


    with Image.open(TEX / 'anglerfish_mask.png') as tex:
        mesh['glow'] = np.all(np.array(tex.convert('RGB')) == [255, 0, 255], axis=-1)


def light_lure(image, mesh, scene, centre, back, right, up, span):
    from paint import linear, srgb
    width, height = image.size
    out = np.asarray(image).copy()
    for row in range(0, height, 64):
        y, x = np.mgrid[row:min(row+64, height), :width]
        x = ((x.ravel() + .5) - width/2) * span/width
        y = (height/2 - (y.ravel() + .5)) * span/width
        orig = centre + 2*back + x[:, None]*right + y[:, None]*up
        direction = np.ascontiguousarray(np.broadcast_to(-back, orig.shape), 'f4')
        hit = scene.run(np.ascontiguousarray(orig, 'f4'), direction, output=1)
        pixels = np.flatnonzero(hit['primID'] >= 0)
        if not len(pixels):
            continue
        u, v = hit['u'][pixels], hit['v'][pixels]
        uv = np.einsum('ijk,ij->ik', mesh['uv'][hit['primID'][pixels]], np.c_[1-u-v, u, v])
        share = studio.sample(mesh['glow'][:, :, None], uv)[:, 0]
        lit = share > 0
        if not lit.any():
            continue
        rgb = out[row:row+64].reshape(-1, 3)
        base = linear(studio.sample(mesh['base'], uv[lit]) / 255)
        radiance = linear(rgb[pixels[lit]] / 255) + base * (1.3 * share[lit, None])
        rgb[pixels[lit]] = np.uint8(np.rint(255 * srgb(radiance)))
    return Image.fromarray(out)

def points_for(mesh, names):
    use = np.isin(mesh['role'], names)
    if not np.any(use):
        raise ValueError(f'No geometry found for {names}')
    return mesh['pos'][np.unique(mesh['tri'][use])]


def portrait_bounds(mesh):
    eye = points_for(mesh, ['eye_l', 'eye_r'])
    return mesh['pos'][mesh['pos'][:, 1] < eye[:, 1].max() + .32]


def overhead(mesh, toward):
    sign = np.sign(toward[2])

    def turn(array):
        return array[..., [1, 0, 2]] * [sign, -sign, 1]

    changed = dict(mesh, pos=turn(mesh['pos']), normal=turn(mesh['normal']))
    if 'tangent' in mesh:
        changed['tangent'] = mesh['tangent'].copy()
        changed['tangent'][..., :3] = turn(mesh['tangent'][..., :3])
    return changed


def view(mesh, direction, size, mode, *, crop=None, margin=1.09):
    back = studio.unit(np.asarray(direction, dtype=float))
    is_polar = abs(back[2]) > .999
    if is_polar:
        mesh = overhead(mesh, back)
    points = mesh['pos'] if crop is None else crop
    right = studio.unit(np.cross([0, 1, 0] if is_polar else [0, 0, 1], back))
    up = np.cross(back, right)
    axes = np.stack((right, up, back))
    projected = np.einsum('ij,kj->ik', points, axes)
    low, high = projected.min(axis=0), projected.max(axis=0)
    centre = (low + high) * .5 @ axes
    width, height = size
    span = max(high[0] - low[0], (high[1] - low[1]) * width / height) * margin
    scene, geometry = studio.setup(mesh)
    picture = studio.image(mesh, scene, direction, centre, span, size, mode)
    if mode == 'paint' and 'glow' in mesh:
        return light_lure(picture, mesh, scene, centre, back, right, up, span)
    return picture


def make_views(mesh, painted):
    size = (580, 410)
    mode = 'paint' if painted else 'clay'
    rows = [(name, view(mesh, direction, size, mode)) for name, direction in VIEWS]
    portrait = portrait_bounds(mesh)
    direction = [.89, -.74, .15]
    rows.append(('Head and lure', view(mesh, direction, size, mode, crop=portrait)))
    studio.panel(rows, 3).save(OUT / ('painted.png' if painted else 'clay.png'))
    if painted:
        view(mesh, direction, (920, 825), mode, crop=portrait).save(OUT / 'head-and-lure.png')


def make_wire(mesh):
    pectoral = max((points_for(mesh, [name]) for name in ['pectoral_l', 'pectoral_r']),
                   key=lambda p: p[:, 0].mean())
    tail = points_for(mesh, ['caudal'])
    tail = mesh['pos'][mesh['pos'][:, 1] > tail[:, 1].min() - .23]
    entries = [('Jaw and cheek', [.87, -.62, .05], points_for(mesh, ['fangs_upper', 'fangs_lower', 'eye_l', 'eye_r'])),
               ('Pectoral rays', [.7, .2, .8], pectoral), ('Tail stem and lobes', [1, .12, .07], tail)]
    rows = [(name, view(mesh, direction, (560, 500), 'wire', crop=points, margin=1.23))
            for name, direction, points in entries]
    studio.panel(rows, 3).save(OUT / 'wire.png')


def jaw_pose(mesh, weights, hinge, delta):
    angle = np.deg2rad(delta) * weights

    def turn(vector, a):
        x, y, z = np.moveaxis(vector, -1, 0)
        return np.stack([x, np.cos(a)*y - np.sin(a)*z, np.sin(a)*y + np.cos(a)*z], axis=-1)

    pose = dict(mesh, pos=hinge + turn(mesh['pos'] - hinge, angle))
    pose['normal'] = turn(mesh['normal'], angle[mesh['tri']])
    if 'tangent' in mesh:
        pose['tangent'] = mesh['tangent'].copy()
        pose['tangent'][..., :3] = turn(mesh['tangent'][..., :3], angle[mesh['tri']])
    return pose


def make_mouth(mesh, geometry, mode):
    hinge = geometry['hinge']
    weights = geometry['jaw']
    gape = float(geometry['rest_gape'])
    poses = [(target, jaw_pose(mesh, weights, hinge, target - gape)) for target in [10, 60]]
    crops = [points_for(p, ['fangs_upper', 'fangs_lower', 'eye_r', 'eye_l']) for _, p in poses]
    crops.extend(pose['pos'][weights > .7] for _, pose in poses)
    crop = np.concatenate(crops + [np.asarray(hinge).reshape(1, 3)])
    rows = []
    for target, pose in poses:
        for name, direction in [('Profile', [1, -.28, 0]), ('Inside', [.12, -1, -.11])]:
            rows.append((f'{name}  /  {target}°', view(pose, direction, (600, 480), mode, crop=crop, margin=1.2)))
    studio.panel(rows, 2).save(OUT / 'mouth.png')


def make_uv(mesh):
    layout = Image.fromarray(mesh['base']).convert('RGBA')
    lines = Image.new('RGBA', layout.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(lines)
    uv = np.rint(mesh['uv'] * np.array(layout.size)).astype(int)
    for corners, visible in zip(uv, mesh['edge_flags']):
        for j in np.where(visible)[0]:
            draw.line([tuple(corners[(j+1) % 3]), tuple(corners[(j+2) % 3])],
                      fill=(217, 242, 228, 145), width=1)
    Image.alpha_composite(layout, lines).convert('RGB').save(OUT / 'uv.png')



def level_mesh(path):
    src = studio.Source(path)
    parts = src.doc['meshes'][0]['primitives']
    fields = {name: [] for name in ('pos', 'tri', 'normal', 'tangent', 'uv', 'flat')}
    count = 0
    for part in parts:
        attrs = part['attributes']
        tri = src.accessor(part['indices']).reshape(-1, 3)
        pos = src.accessor(attrs['POSITION'])
        pos = pos[:, [0, 2, 1]] * [1, -1, 1]
        fields['pos'].append(pos)
        fields['tri'].append(tri.astype(int) + count)
        count += len(pos)
        xyz = pos[tri]
        if 'NORMAL' in attrs:
            normal = src.accessor(attrs['NORMAL'])[tri][:, :, [0, 2, 1]] * [1, -1, 1]
        else:
            face = studio.unit(np.cross(xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]))
            normal = np.repeat(face[:, None, :], 3, axis=1)
        fields['normal'].append(normal)
        if 'TANGENT' in attrs:
            tangent = src.accessor(attrs['TANGENT'])[tri][:, :, [0, 2, 1, 3]] * [1, -1, 1, 1]
        else:
            direction = studio.unit(xyz[:, 1] - xyz[:, 0])
            tangent = np.repeat(np.c_[direction, np.ones(len(tri))][:, None, :], 3, axis=1)
        fields['tangent'].append(tangent)
        if 'TEXCOORD_0' in attrs:
            fields['uv'].append(src.accessor(attrs['TEXCOORD_0'])[tri])
        if 'COLOR_0' in attrs:
            colour = src.accessor(attrs['COLOR_0'])
            denom = np.iinfo(colour.dtype).max if colour.dtype.kind == 'u' else 1
            linear = np.mean(colour[tri][..., :3], axis=1) / denom
        else:
            material = src.doc['materials'][part['material']]['pbrMetallicRoughness']
            base = material.get('baseColorFactor', [1.] * 4)[:3]
            linear = np.broadcast_to(base, (len(tri), 3))
        rgb = np.where(linear <= .0031308, 12.92 * linear, 1.055 * linear ** (1/2.4) - .055)
        fields['flat'].append(np.uint8(np.clip(np.rint(255 * rgb), 0, 255)))
    return {key: np.concatenate(value) for key, value in fields.items() if value}


def make_levels():
    rows = []
    reference = None
    for level in range(6):
        path = HERE / ('body.glb' if level == 0 else f'body_LOD{level}.glb')
        mesh = level_mesh(path)
        if reference is None:
            reference = mesh['pos']
        if level < 4:
            read_textures(mesh)
        else:
            # Each triangle samples its flat colour at the centre of one swatch.
            width = len(mesh['tri'])
            uv = np.c_[(np.arange(width) + .5) / width, np.full(width, .5)]
            mesh['uv'] = np.repeat(uv[:, None, :], 3, axis=1)
            mesh['base'] = mesh['flat'][None, ...]
            mesh['packed'] = np.array([[[255, 255, 0]]], dtype='u1')
            mesh['bump'] = np.array([[[128, 128, 255]]], dtype='u1')
        image = view(mesh, [1, -.08, .08], (480, 310), 'paint', crop=reference)
        rows.append((f'Level {level}   /   {len(mesh["tri"]):,} triangles', image))
    studio.panel(rows, 3).save(OUT / 'levels.png')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=['clay', 'paint', 'levels', 'all'], default='all', nargs='?')
    stage = parser.parse_args().stage
    geometry = read_geometry()
    mesh = None
    if stage != 'levels' and (OUT / 'atlas.npz').exists():
        with np.load(OUT / 'atlas.npz') as archive:
            positions = geometry['positions']
            if np.array_equal(archive['pos'], positions.astype(archive['pos'].dtype)):
                mesh = dict(archive.items())
    if stage in ('paint', 'all') and mesh is None:
        raise ValueError('Rebuild the atlas for the current geometry before reviewing its maps')
    if stage in ('clay', 'all'):
        mesh = mesh if mesh is not None else clay_mesh(geometry)
        wire_edges(mesh, geometry)
        make_views(mesh, False)
        make_wire(mesh)
        make_mouth(mesh, geometry, 'clay')
    if stage in ('paint', 'all'):
        read_textures(mesh)
        wire_edges(mesh, geometry)
        make_views(mesh, True)
        make_mouth(mesh, geometry, 'paint')
        make_uv(mesh)
    if stage in ('levels', 'all'):
        make_levels()


if __name__ == '__main__':
    main()
