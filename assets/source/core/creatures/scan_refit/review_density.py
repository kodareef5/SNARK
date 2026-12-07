"""Draw the atlas's lowest directional texel density on the fitted head."""

import argparse
import json
from pathlib import Path
import sys

import cv2
import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from bake import dot, interp, sample, unit
from fit import apply, matrices


def density(body):
    xyz = body['points'][body['tri']]
    ab, ac = xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]
    length = np.maximum(.000001, np.linalg.norm(ab, axis=1))
    x = dot(ab, ac) / length
    y = np.maximum(.000001, np.linalg.norm(np.cross(ab, ac), axis=1) / length)
    uv = body['uv'] * 2048
    u, v = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    jacobian = np.stack([u / length[:, None], (v - u * (x / length)[:, None]) / y[:, None]], axis=2)
    return np.linalg.svd(jacobian, compute_uv=False)[:, 1]


def visible(body, camera, fov, w, h):
    a, e = np.radians([camera['around'], camera['above']])
    back = np.array([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)])
    right = unit(np.cross([0, 1, 0], back))
    up = np.cross(back, right)
    eye = np.asarray(camera['centre']) + camera['distance'] * back
    y, x = np.indices((h, w))
    direction = unit(-back + np.tan(fov / 2) * (right * ((x - w / 2 + .5) * 2 / h)[:, :, None]
                                                 - up * ((y - h / 2 + .5) * 2 / h)[:, :, None]))
    mesh = body['points']
    pose = np.asarray(camera['matrices']).reshape(-1, 3, 4)
    drawn = apply(matrices(pose, body['joints'], body['weights']), mesh)
    scene = EmbreeScene()
    geometry = TriangleMesh(scene, drawn.astype('f4'), body['tri'])
    hits = scene.run(np.broadcast_to(eye, (w * h, 3)).astype('f4'), direction.reshape(-1, 3).astype('f4'), output=1)
    valid = hits['primID'] >= 0
    u, v = hits['u'][valid], hits['v'][valid]
    return valid, hits['primID'][valid], np.column_stack([1 - u - v, u, v])


def survey_panes(body, high, landmarks, crystal, panels):
    skull = list(high['bones']).index(landmarks['posture']['skull'])
    skull_pose = high['pose'][skull]
    placed = body['points'] @ skull_pose[:3, :3].T + skull_pose[:3, 3]
    raw = ((placed - high['offset']) @ landmarks['axes'] / high['scale']).astype('f4')
    faces = body['tri'][:int(body['exterior_count'])]
    cutoff = np.asarray(crystal['depth'])
    front = np.flatnonzero((raw @ cutoff[:3] + cutoff[3] < .003)[faces].all(1))
    scene = EmbreeScene()
    mesh = TriangleMesh(scene, raw, faces[front])
    screen = np.asarray([crystal['screenX'], crystal['screenY']])
    basis = screen[:, :3]
    direction = unit(np.cross(*basis)).astype('f4')
    depth = (raw @ direction).min() - .01
    for name, index in panels.items():
        polygon = np.asarray(crystal['polygons'][index], 'i4')
        lower = polygon.min(0)
        stencil = np.zeros(tuple((polygon.max(0) - lower + 1)[::-1]), 'u1')
        cv2.fillPoly(stencil, [polygon - lower], 1)
        y, x = np.nonzero(stencil)
        plane = np.column_stack((x, y)) + lower - screen[:, 3]
        origins = plane @ np.linalg.pinv(basis).T + depth*direction
        hit = scene.run(np.ascontiguousarray(origins, 'f4'), np.broadcast_to(direction, origins.shape).copy())
        yield name, front[hit[hit >= 0]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('species')
    parser.add_argument('previous', type=Path, help='previous species folder with its atlas and low0.npz')
    parser.add_argument('--scratch', type=Path, default=Path('/private/tmp/snark-tek'))
    parser.add_argument('--previous-shots', type=Path)
    parser.add_argument('--survey-high', type=Path, help='common high bind of both versions for a pane-by-pane UV comparison')
    args = parser.parse_args()
    folder = HERE.parent / args.species
    shots = args.scratch / 'review' / 'shots.json'
    w, h = 660, 435
    config = json.loads((folder / 'review.json').read_text())
    panels = config['densityPanes'] if args.survey_high else {}
    if panels:
        high = np.load(args.survey_high)
        landmarks = json.loads((folder / 'landmarks.json').read_text())
        crystal = json.loads((folder / 'paint.json').read_text())['crystal']
    legend = h + 88 + 21 * len(panels)
    figure = Image.new('RGB', (w * 2, legend + 34), '#122025')
    draw = ImageDraw.Draw(figure)
    font = ImageFont.load_default(size=19)
    caption = ImageFont.load_default(size=16)
    for i, (label, path, view) in enumerate([('Previous', args.previous, args.previous_shots or shots), ('Revised', folder, shots)]):
        archive = np.load(path / 'low0.npz')
        review = json.loads(view.read_text())
        camera = next(s for s in review['shots'] if s['name'] == 'head')
        valid, ids, bary = visible(archive, camera, review['fovY'], w, h)
        uv = interp(archive['uv'][ids], bary)
        uv[:, 1] = 1 - uv[:, 1]
        glass = sample(np.asarray(Image.open(path / 'tex' / 'body_mask2.png')), uv)[:, 0] > .25
        p = interp(archive['points'][archive['tri'][ids]], bary)
        body = (p[:, 2] < 1) & (p[:, 1] > 1)
        per_face = density(archive)
        values = per_face[ids]
        gradient = np.clip(values / 400 * 255, 0, 255).astype('u1')
        colours = cv2.applyColorMap(gradient[:, None], cv2.COLORMAP_VIRIDIS)[:, 0, ::-1]
        picture = np.full((h * w, 3), [24, 33, 37], 'u1')
        picture[valid] = colours
        figure.paste(Image.fromarray(picture.reshape(h, w, 3)), (w * i, 38))
        draw.text((w * i + 16, 9), label, '#f3f5ee', font)
        fields = [(name, per_face[faces]) for name, faces in survey_panes(archive, high, landmarks, crystal, panels)] if panels else []
        fields.extend([('Visible glass', values[glass]), ('Visible trunk', values[body])])
        for row, (name, field) in enumerate(fields):
            q = np.percentile(field, [10, 50, 90])
            msg = f'{name}   {q[0]:.0f} / {q[1]:.0f} / {q[2]:.0f} texels per metre'
            draw.text((w * i + 16, h + 44 + 21 * row), msg, '#f3f5ee', caption)
            print(label, msg)
    draw.text((16, legend), 'Weakest UV direction at 2048. Values show the 10th, 50th and 90th percentiles.', '#cbd9d5', caption)
    ramp = cv2.applyColorMap(np.arange(256, dtype='u1')[None], cv2.COLORMAP_VIRIDIS)[:, :, ::-1]
    figure.paste(Image.fromarray(ramp).resize((250, 13)), (w + 24, legend + 7))
    draw.text((w + 5, legend + 1), '0', '#cbd9d5', caption)
    draw.text((w + 285, legend + 1), '400+ texels per metre', '#cbd9d5', caption)
    figure.save(folder / 'ref' / 'review' / 'frill-density.jpg', quality=92)


if __name__ == '__main__':
    main()
