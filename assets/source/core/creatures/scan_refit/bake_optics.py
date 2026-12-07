"""Keep glass inside its aperture and preserve the coverage of narrow light strips."""

import subprocess
from pathlib import Path

import cv2
import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from PIL import Image
from scipy.ndimage import distance_transform_edt


class Apertures:
    def __init__(self, plan, panes):
        self.view = np.array(panes['view'], 'f4')
        self.z, self.y = panes['z'], panes['y']
        shapes = [[plan['frillRim']], plan['glassRims'], plan['lineRims'], [plan['farRim']], plan['farGlass']]
        polygons = [[np.asarray(p, 'i4') * 4 for p in group] for group in shapes]
        bounds = np.concatenate(sum(polygons, []))
        self.origin = bounds.min(0) - 2
        size = bounds.max(0) - self.origin + 3
        self.survey = np.zeros((*size[::-1], len(shapes)), 'u1')
        for channel, group in enumerate(polygons):
            ink = np.zeros(size[::-1], 'u1')
            for poly in group:
                cv2.fillPoly(ink, [poly - self.origin], 1)
            if channel == 4:
                for hole in plan['farHoles']:
                    cv2.fillPoly(ink, [np.array(hole, 'i4') * 4 - self.origin], 0)
            self.survey[:, :, channel] = cv2.erode(ink, np.ones((5, 5), 'u1')) if channel in (1, 4) else ink

    def trace_survey(self, points, tri):
        # A visible piece of the far casting can cross the near rim in the survey.
        y, x = np.indices(self.survey.shape[:2], 'f4')
        xyw = np.stack([(x.ravel() + self.origin[0]) / 4, (y.ravel() + self.origin[1]) / 4, x.ravel() * 0 + 1], axis=1)
        inverse = np.linalg.inv(self.view[:, :3])
        eye = np.array(-inverse @ self.view[:, 3], 'f4')
        direction = np.ascontiguousarray(xyw @ inverse.T, dtype='f4')
        scene = EmbreeScene()
        mesh = TriangleMesh(scene, points, tri)
        hit = scene.run(np.broadcast_to(eye, direction.shape).copy(), direction, output=1)
        self.depth = hit['tfar'].reshape(x.shape)

    def sample(self, guide, visible=False):
        line = np.ones(len(guide), bool)
        clear = np.full(len(guide), visible, bool)
        face = np.flatnonzero((guide[:, 2] >= self.z[0]) & (guide[:, 2] <= self.z[1]) &
                              (guide[:, 1] >= self.y[0]) & (guide[:, 1] <= self.y[1]))
        if len(face):
            xyw = guide[face] @ self.view[:, :3].T + self.view[:, 3]
            xy = np.rint(4 * xyw[:, :2] / xyw[:, 2:]).astype('i4') - self.origin
            take = (xy >= 0).all(1) & (xy < self.survey.shape[1::-1]).all(1)
            x, y = xy[take].T
            ids = face[take]
            frill, glass, strip, far, far_glass = self.survey[y, x].T != 0
            if visible:
                covered = (frill | far) & (np.abs(xyw[take, 2] - self.depth[y, x]) < .002)
                clear[ids] = ~covered | np.where(far, far_glass, glass)
                line[ids] = ~covered | (strip & ~far)
            else:
                clear[ids] = glass
                line[ids] = (~frill | strip) & ~glass
        return clear.astype('u1') | (line.astype('u1') << 1)


def painted_support(support, colour, weights):
    from bake_paint import srgb
    # Shared texels show the registered pigment, including on asymmetric light strips.
    r, g, b = srgb(colour).transpose(2, 0, 1)
    cyan = np.minimum(g, b)
    chroma = cyan - r
    glass = (chroma > .12 * cyan) & (weights[:, :, 0] > .015)
    line = (chroma > .38 * cyan) & (cyan > .27) & (weights[:, :, 1] > .02)
    return support & (glass.astype('u1') | (line.astype('u1') << 1))


def permitted(support, side):
    # A bilinear tap reaches half a texel beyond each side of its area-average cell.
    stride = len(support) // side
    half = stride // 2
    cells = np.bitwise_and.reduce(support.reshape(2 * side, half, 2 * side, half), axis=(1, 3))
    cells = np.pad(cells, 1, mode='constant')
    allowed = np.full((side, side), 3, 'u1')
    for j in range(4):
        for i in range(4):
            allowed &= cells[j:j + 2 * side:2, i:i + 2 * side:2]
    return allowed


def mask_steps(tex, top, support):
    folder = tex / 'mask2'
    folder.mkdir(parents=True, exist_ok=True)
    side = len(top)
    while side:
        mip = cv2.resize(top, (side, side), interpolation=cv2.INTER_AREA)
        mip[:, :, 0] *= (permitted(support, side) & 1) != 0
        if side < len(top):
            # Once a distant filter loses the strip, its average must not light a whole casting.
            mip[:, :, 1] *= mip[:, :, 1] >= 32
        Image.fromarray(mip).save(folder / f'{side}.png', compress_level=5)
        side //= 2
    subprocess.run(['bun', str(Path(__file__).with_name('mask_blocks.ts')), str(folder)], check=True)
    ink = (support & 2) != 0
    distance = distance_transform_edt(~ink).astype('f4')
    side = len(top)
    while side:
        image = np.array(Image.open(folder / f'{side}.png'))
        taps = cv2.resize(image[:, :, 1], support.shape[::-1], interpolation=cv2.INTER_LINEAR)
        rim = distance[taps >= 26] * (side / len(support))
        print(f'Strip {side}: {100*(image[:, :, 1] > 0).mean():.3f}% lit texels, '
              f'10% glow reaches {rim.max(initial=0):.2f} mip texels outside the ink.', flush=True)
        side //= 2
    return np.array(Image.open(folder / f'{len(top)}.png'))
