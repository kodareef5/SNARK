"""Render the scan, the plate correction and the cut lines from matched cameras."""

import argparse
import hashlib
import io
from pathlib import Path
import sys

from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'scan_refit'))
from bake import dot, interp, sample, unit
from bake_paint import linear, pixels, srgb
from source import read_glb

SCAN_SHA = '0d96838b45dabd3da588c4b37e6d8cb00db347971e08b0dd07664882f9b98f94'
SIDE, TOP = (-1, 0, 0), (0, 1, 0)
BACKGROUND, PAPER, INK = (31, 38, 46), (19, 24, 30), (235, 240, 245)
FRAME, PANE, GLOW = (237, 147, 66), (85, 202, 241), (244, 93, 172)
PALETTE = np.array([(247, 130, 83), (99, 216, 217), (188, 152, 244), (254, 209, 80),
                    (103, 174, 247), (249, 144, 174), (149, 216, 119)], dtype='f4') / 255
# The first socket review fixes each crop's centre and width in scan-space metres.
SOCKETS = (
    ('Hip', (.06984127, 2.6465487, .7053828), 3.20094632),
    ('Neck', (.01848471, 1.711839, 2.5091178), 1.12296540),
    ('Tail', (.08537483, 1.5870433, -2.890887), 1.31893777),
)


def mapped_normal(xyz, coords, normal, bump):
    ab, ac = xyz[:, 1] - xyz[:, 0], xyz[:, 2] - xyz[:, 0]
    u, v = coords[:, 1] - coords[:, 0], coords[:, 2] - coords[:, 0]
    sign = np.sign(u[:, :1] * v[:, 1:] - u[:, 1:] * v[:, :1])
    du = (ab * v[:, 1:] - ac * u[:, 1:]) * sign
    along = unit(du - normal * dot(du, normal)[:, None])
    # Blender computes its glTF preview tangents after converting the image UV to (u, 1-v).
    across = -np.cross(normal, along) * sign
    bump = bump * 2 - 1
    return unit(normal * bump[:, 2:] + along * bump[:, :1] + across * bump[:, 1:2])


class Surface:
    def __init__(self, archive):
        for key in ('points', 'normals', 'tri', 'uv', 'face_plate', 'face_region'):
            setattr(self, key, archive[key])
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, self.points, self.tri)


class Camera:
    def __init__(self, eye, clouds, size, padding=1.075, width_m=None):
        self.width, self.height = size
        self.eye = unit(np.array(eye, 'f4'))
        self.right = (np.array([0, 0, 1], 'f4') if eye == TOP
                      else unit(np.cross([0, 1, 0], self.eye)).astype('f4'))
        self.up = np.cross(self.eye, self.right)
        xy = [np.stack([dot(p, self.right), dot(p, self.up)], axis=1) for p in clouds]
        lo = np.min([p.min(0) for p in xy], axis=0)
        hi = np.max([p.max(0) for p in xy], axis=0)
        self.centre = (hi + lo) / 2
        self.scale = (self.width / width_m if width_m else
                      min(np.array(size) / np.maximum(hi - lo, 1.e-6)) / padding)

    def cast(self, mesh, textures, style='textured', focus=None):
        ss = 2
        width, height = self.width * ss, self.height * ss
        scale = self.scale * ss
        far = dot(mesh.points, self.eye).max() + 1
        canvas = np.empty((height, width, 3), 'u1')
        canvas[:] = BACKGROUND
        labels = np.full((height, width), -1, 'i2') if style == 'pieces' else None
        x = (np.arange(width, dtype='f4') + .5 - width / 2) / scale + self.centre[0]
        for row in range(0, height, 32):
            rows = min(32, height - row)
            y = (height / 2 - .5 - row - np.arange(rows, dtype='f4')) / scale + self.centre[1]
            origin = (self.eye * far + self.right * x[:, None] + self.up * y[:, None, None]).reshape(-1, 3)
            rays = np.broadcast_to(-self.eye, origin.shape).copy()
            hit = mesh.scene.run(np.ascontiguousarray(origin, dtype='f4'), rays, output=1)
            valid = hit['primID'] >= 0
            if not valid.any():
                continue
            face = hit['primID'][valid]
            u, v = hit['u'][valid], hit['v'][valid]
            bary = np.column_stack([1 - u - v, u, v])
            ids = mesh.tri[face]
            normal = unit(interp(mesh.normals[ids], bary))
            plate = mesh.face_plate[face]
            if style == 'textured':
                rgb = self.textured(mesh, ids, bary, normal, textures)
            else:
                rgb = np.broadcast_to([.36, .40, .43], normal.shape).copy()
                if style == 'pieces':
                    rgb[plate >= 0] = PALETTE[plate[plate >= 0] % len(PALETTE)]
                    labels[row:row + rows].reshape(-1)[valid] = plate
                else:
                    part = plate == focus
                    region = mesh.face_region[face]
                    for mask, colour in [(part, FRAME), (part & (region == 3), PANE),
                                         (part & (region == 4), GLOW)]:
                        rgb[mask] = np.array(colour) / 255
                key = unit(self.eye + self.up + self.right * .4)
                rgb *= .66 + .34 * dot(normal, key).clip(0, 1)[:, None]
            canvas[row:row + rows].reshape(-1, 3)[valid] = pixels(rgb)
        img = Image.fromarray(canvas).resize((self.width, self.height), Image.Resampling.LANCZOS)
        if labels is not None:
            self.add_ids(img, labels, ss)
        return img

    def textured(self, mesh, ids, bary, normal, textures):
        coords = mesh.uv[ids]
        uv = interp(coords, bary)
        base, packed, bump = [sample(textures[k], uv) for k in ('base', 'packed', 'normal')]
        xyz = mesh.points[ids]
        n = mapped_normal(xyz, coords, normal, bump)
        key = unit(self.eye * .70 + self.right * .45 + self.up * .95)
        sky = .5 + .5 * n[:, 1:2]
        diffuse = dot(n, key).clip(0, 1)[:, None]
        rough, metal = packed[:, 1:2], packed[:, 2:]
        highlight = dot(n, unit(key + self.eye)).clip(0, 1)[:, None] ** (9 + 35 * (1 - rough))
        base = linear(base)
        spec = (.045 * (1 - metal) + base * metal) * highlight
        return srgb(base * (.56 + .27 * sky + .50 * diffuse) + spec * .55)

    def add_ids(self, img, labels, ss):
        draw = ImageDraw.Draw(img)
        for plate in np.unique(labels):
            if plate < 0:
                continue
            yy, xx = np.where(labels == plate)
            tip_y = yy.min()
            tip_x = int(np.median(xx[yy < tip_y + ss * 3]) / ss)
            tip_y = int(tip_y / ss)
            tag_y = max(10, tip_y - 16 - 16 * (plate % 2))
            draw.line((tip_x, tag_y + 7, tip_x, tip_y), fill=INK)
            draw.text((tip_x, tag_y), f'{plate:02}', anchor='mm', fill=INK,
                      stroke_fill=PAPER, stroke_width=2, font=ImageFont.load_default(size=15))

    def ruler(self, img):
        length = max(x for x in (.001, .01, .025, .05, .1, .25, .5, 1, 2) if x * self.scale < self.width * .14)
        draw = ImageDraw.Draw(img)
        x, y = 18, img.height - 16
        end = int(x + length * self.scale)
        draw.line((x, y, end, y), fill=INK, width=2)
        for tick in (x, end):
            draw.line((tick, y - 3, tick, y + 2), fill=INK)
        draw.text((end + 6, y), f'{length:g} m', anchor='lm', font=ImageFont.load_default(size=13), fill=INK)


def card(image, title):
    panel = Image.new('RGB', (image.width, image.height + 41), PAPER)
    panel.paste(image, (0, 41))
    ImageDraw.Draw(panel).text((16, 10), title, font=ImageFont.load_default(size=20), fill=INK)
    return panel


def sheet(rows, path):
    gutter = 4
    width = max(sum(c.width + gutter for c in row) - gutter for row in rows)
    height = sum(max(c.height for c in row) + gutter for row in rows) - gutter
    image = Image.new('RGB', (width, height), PAPER)
    y = 0
    for row in rows:
        x = 0
        for cell in row:
            image.paste(cell, (x, y))
            x += cell.width + gutter
        y += max(c.height for c in row) + gutter
    image.save(path, **({'quality': 94, 'subsampling': 0} if path.suffix == '.jpg' else {}))


def pair(meshes, eye, size, name, textures):
    cam = Camera(eye, [s.points for s in meshes], size)
    pair = []
    for mesh, label in zip(meshes, ('Scan', 'Corrected')):
        image = cam.cast(mesh, textures)
        cam.ruler(image)
        pair.append(card(image, f'{name}   /   {label}'))
    return pair


def segmentation(mesh, corrected, textures, output):
    rows = []
    for eye, size, name in [(SIDE, (1200, 575), 'Side'), (TOP, (1200, 380), 'Top')]:
        cam = Camera(eye, [mesh.points], size, padding=1.12)
        image = cam.cast(mesh, textures, 'pieces')
        cam.ruler(image)
        rows.append([card(image, f'{name}   /   Source plate IDs')])
    cam = Camera(TOP, [mesh.points, corrected.points], (1200, 380), padding=1.12)
    target = cam.cast(corrected, textures, 'pieces')
    cam.ruler(target)
    rows.append([card(target, 'Top   /   Corrected plate bones')])
    parts = []
    for num in np.unique(mesh.face_plate[mesh.face_plate >= 0]):
        triangles = mesh.points[mesh.tri[mesh.face_plate == num]]
        a, b, c = triangles.transpose(1, 0, 2)
        area = np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2
        parts.append((area, num, np.stack([triangles.min((0, 1)), triangles.max((0, 1))])))
    selected = [max(parts, key=lambda x: x[0]), min(parts, key=lambda x: x[0])]
    for (area, num, bounds), label in zip(selected, ('Largest plate', 'Smallest plate')):
        cam = Camera(SIDE, [bounds], (598, 355), padding=1.40)
        texture = cam.cast(mesh, textures)
        face = cam.cast(mesh, textures, 'region', num)
        cam.ruler(texture)
        cam.ruler(face)
        rows.append([card(texture, f'{label}   /   Source {num:02}   /   {area:.3f} sq m'),
                     card(face, f'Cut and material regions   /   Vertical span {np.ptp(bounds[:, 1]):.3f} m')])
    legend = Image.new('RGB', (1200, 52), PAPER)
    draw = ImageDraw.Draw(legend)
    for x, c, name in [(14, FRAME, 'Metal frame'), (245, PANE, 'Crystal pane · region 3'),
                       (572, GLOW, 'Glowing line · region 4'), (928, (99, 108, 114), 'Surrounding scan')]:
        draw.rectangle((x, 17, x + 17, 34), fill=c)
        draw.text((x + 26, 14), name, font=ImageFont.load_default(size=18), fill=INK)
    rows.append([legend])
    sheet(rows, output / 'segmentation.png')


def sockets(mesh, maps, output):
    body_faces = mesh.face_plate < 0
    body = Surface(dict(points=mesh.points, normals=mesh.normals, uv=mesh.uv,
                        tri=mesh.tri[body_faces], face_plate=mesh.face_plate[body_faces],
                        face_region=mesh.face_region[body_faces]))
    rows = []
    for title, centre, width in SOCKETS:
        cam = Camera((-.75, 1.3, .15), [np.array([centre])], (740, 345), width_m=width)
        pair = []
        for surface, label in [(body, 'Armour with plates hidden'), (mesh, 'Plates seated')]:
            image = cam.cast(surface, maps)
            cam.ruler(image)
            pair.append(card(image, f'{title}   /   {label}'))
        rows.append(pair)
    sheet(rows, output / 'sockets.jpg')
    rows = armour_flanks(body, maps)
    for eye, direction in [(SIDE, 'Right profile'), ((1, 0, 0), 'Left profile')]:
        row = []
        for bones, title in [((0, 1, 2), 'Neck'), ((13, 14, 15), 'Tail')]:
            faces = mesh.tri[np.isin(mesh.face_plate, bones)]
            cam = Camera(eye, [mesh.points[np.unique(faces)]], (740, 345), padding=1.35)
            image = cam.cast(mesh, maps)
            cam.ruler(image)
            row.append(card(image, f'{title}   /   {direction} · plates seated'))
        rows.append(row)
    sheet(rows, output / 'socket-flanks.jpg')


def armour_flanks(body, maps):
    rows = []
    for eye, direction in [((-1, .62, 0), 'Right flank'), ((1, .62, 0), 'Left flank'),
                           ((.15, 1.0, 1), 'From head'), ((-.15, 1.0, -1), 'From tail')]:
        row = []
        for title, centre, width in SOCKETS[1:]:
            cam = Camera(eye, [np.array([centre])], (740, 345), width_m=width)
            image = cam.cast(body, maps)
            cam.ruler(image)
            row.append(card(image, f'{title}   /   {direction} · plates hidden'))
        rows.append(row)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--scan-dir', type=Path, default=(Path(__file__).resolve().parents[5] / 'var/tek-scans'))
    parser.add_argument('--scratch', type=Path, default=Path('var/tek-stego-plates'))
    parser.add_argument('--out', type=Path, default=HERE / 'ref')
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    path = args.scan_dir / 'tek_stego.glb'
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != SCAN_SHA:
            raise ValueError('Unexpected Stego scan digest')
    scan = read_glb(path)
    maps = {k: np.asarray(Image.open(io.BytesIO(v)).convert('RGB')) for k, v in scan['images'].items()}
    del scan
    meshes = []
    for name in ('source', 'corrected'):
        with np.load(args.scratch / (name + '.npz'), allow_pickle=False) as archive:
            meshes.append(Surface(archive))
    side = pair(meshes, SIDE, (880, 586), 'Side', maps)
    concept = Image.open(path.with_suffix('.png')).convert('RGB')
    side.append(card(ImageOps.pad(concept, (880, 586), color=BACKGROUND), 'Side   /   Concept'))
    sheet([side], args.out / 'side.jpg')
    ortho = [(TOP, (880, 304), 'Top'), ((0, 0, 1), (880, 460), 'Front'), ((0, 0, -1), (880, 460), 'Rear')]
    sheet([pair(meshes, eye, size, title, maps) for eye, size, title in ortho], args.out / 'orthographic.jpg')
    quarters = [((-1, .42, .88), 'Front three-quarter'), ((-.90, .48, -1), 'Rear three-quarter')]
    sheet([pair(meshes, eye, (880, 485), title, maps) for eye, title in quarters], args.out / 'quarters.jpg')
    segmentation(*meshes, maps, args.out)
    sockets(meshes[1], maps, args.out)


if __name__ == '__main__':
    main()
