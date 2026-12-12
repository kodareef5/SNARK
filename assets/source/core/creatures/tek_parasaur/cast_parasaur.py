"""Split the painted scan in its standing pose, then return each closed part to its own bind."""
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

HERE = Path(__file__).resolve().parent
KIT = HERE.parent / 'scan_refit'
sys.path.insert(0, str(KIT))
from low import triangles, unit, vertex_normals
from low_levels import engine, wedges
from proportions import separate_components
from retarget import native_view
from shells import cast
from standing_surface import assembled, standing_frame


def stance(work, plan, low):
    donor = work / plan['family']
    donor.mkdir(parents=True, exist_ok=True)
    subprocess.run(['bun', str(KIT / 'native.ts'), plan['family'], str(donor), '--motion'], check=True)
    rig = json.loads((donor / 'rig.json').read_text())
    bind = json.loads((HERE / 'bind.json').read_text())
    # The seat fin is a still child of the pelvis, absent from the donor.
    names = rig['names']
    carrier = [names.index(bind['templates'].get(name, name)) for name in low['bones']]
    source = dict(low, joints=np.asarray(carrier)[low['joints']])
    return standing_frame(plan, rig, native_view(bind, names), source, work)[carrier]


def unfold(low, stance, standing):
    """Open folds in the standing skin before they become permanent creases in the metal."""
    tri = low['tri']
    cross = triangles(low['points'], tri)
    area = np.linalg.norm(cross, axis=1)
    blend = np.einsum('nk,nkij->nij', low['weights'], stance[low['joints'], :, :3])
    normal = unit(np.einsum('nij,nj->ni', blend[tri].mean(1), cross))
    points = standing.astype(float)
    for _ in range(40):
        signed = np.sum(triangles(points, tri) * normal, axis=1)
        narrow = signed < .12 * area
        if not narrow.any():
            break
        # Share the correction along the area gradient between the three corners.
        a, b, c = points[tri[narrow]].transpose(1, 0, 2)
        gradient = np.cross(np.stack([b-c, c-a, a-b], axis=1), normal[narrow, None])
        scale = (.14 * area[narrow] - signed[narrow]) / np.maximum(1e-16, (gradient ** 2).sum((1, 2)))
        total = np.zeros_like(points)
        np.add.at(total, tri[narrow], scale[:, None, None] * gradient)
        count = np.bincount(tri[narrow].ravel(), minlength=len(points))
        points += total / np.maximum(1, count)[:, None]
    if np.any(np.sum(triangles(points, tri) * normal, axis=1) <= 0):
        raise ValueError('An exterior panel folds in the standing pose')
    return points.astype('f4')


def mechanism():
    """Borrow the centre of the broadest joint-metal patch for the recessed caps."""
    pigment = np.asarray(Image.open(HERE / 'tex/body_mask2.png').convert('RGB'))[:, :, 2]
    distance = distance_transform_edt(pigment > 200)
    y, x = np.unravel_index(distance.argmax(), distance.shape)
    if distance[y, x] < 8:
        raise ValueError('No joint-metal patch to line the casting ends')
    size = pigment.shape[0]
    return np.array([x + .5, size - y - .5]) / size, .6 * distance[y, x] / size


def check(surface):
    """A single rigid transform per triangle preserves winding and every edge throughout a clip."""
    tri, points = surface['tri'], surface['points'].astype(float)
    if np.any(surface['weights'][:, 0] != 1) or np.any(np.ptp(surface['joints'][tri, 0], axis=1)):
        raise ValueError('An armour face crosses a moving joint')
    step = np.ptp(points, axis=0) / 65534
    centre = (points.max(0) + points.min(0)) / 2
    grid = np.floor((points - centre) / step + .5) * step
    if np.any(np.sum(triangles(points, tri) * triangles(grid, tri), axis=1) <= 0):
        raise ValueError('An armour face collapses or turns over on the packed grid')


def prepare(work):
    plan = json.loads((HERE / 'landmarks.json').read_text())
    with np.load(HERE / 'low0.npz') as data:
        low = dict(data)
    pose = stance(work, plan, low)
    points, low['normals'] = assembled(low, pose)
    low['points'] = unfold(low, pose, points)
    body = cast(low, plan, painted=mechanism())
    owner = pose[body['joints'][:, 0]]
    body['points'] = np.einsum('nji,nj->ni', owner[:, :, :3], body['points'] - owner[:, :, 3]).astype('f4')
    body['normals'] = np.einsum('nji,nj->ni', owner[:, :, :3], body['normals']).astype('f4')
    separate_components(body)
    fine = wedges(body)
    # The cap and the outside meet on a hard rim, with separate UVs and normals.
    caps = fine['tri'][body['exterior_count']:]
    rim = np.unique(caps)
    fine['normals'][rim] = vertex_normals(fine['points'], caps)[rim]
    budget = plan['castings']['closeBudget']
    keep = ['crest_root', 'crest_tip', plan['seatFin']['bone']]
    surface, = engine(fine, list(body['bones']), keep, [budget], work / 'surface')
    check(surface)
    surface['uv'] = surface['uv'][surface['tri']]
    np.savez(work / 'low0.npz', bones=body['bones'], **surface)


if __name__ == '__main__':
    prepare(Path(sys.argv[1]))
