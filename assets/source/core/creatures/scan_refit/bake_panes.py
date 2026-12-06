"""Register the source photograph of each pane to landmarks on its fitted rim."""

import cv2
import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.interpolate import RBFInterpolator


class PanePrint:
    def __init__(self, plan, scan, base, crystal, sample):
        self.view = np.asarray(plan['view'])
        self.limits = plan['z'], plan['y']
        depth = np.asarray(plan['sourceDepth'])
        xyz, tri = scan['points'], scan['tri']
        accept = xyz @ depth[:3] + depth[3] < .003
        front = tri[accept[tri].all(axis=1)]
        scene = EmbreeScene()
        mesh = TriangleMesh(scene, xyz, front)
        self.patches = []
        for panel in plan['panels']:
            rim, source = (np.asarray(panel[key], 'f4') for key in ('target', 'from'))
            low, high = np.floor(rim.min(0) - 2), np.ceil(rim.max(0) + 2)
            size = (high - low).astype(int) * 4 + 1
            y, x = np.indices(size[::-1])
            xy = np.column_stack([x.ravel(), y.ravel()]) / 4 + low
            where = RBFInterpolator(rim, source, kernel='thin_plate_spline')(xy)
            origin = np.ones((len(xy), 3), 'f4')
            origin[:, 1] = where[:, 1] * plan['sourceY'][0] + plan['sourceY'][1]
            origin[:, 2] = where[:, 0] * plan['sourceZ'][0] + plan['sourceZ'][1]
            directions = np.zeros_like(origin)
            directions[:, 0] = -1
            hit = scene.run(origin, directions, output=1)
            ids = front[np.maximum(0, hit['primID'])]
            u, v = hit['u'], hit['v']
            bary = np.column_stack([1 - u - v, u, v])
            uv = np.einsum('nij,ni->nj', scan['uv'][ids], bary)
            ink = sample(base, uv)
            inside = np.zeros(size[::-1], 'u1')
            cv2.fillPoly(inside, [np.rint((rim - low) * 4).astype('i4')], 1)
            alpha = cv2.distanceTransform(inside, cv2.DIST_L2, 3).ravel() / 5
            alpha = np.clip(alpha, 0, 1) * (hit['primID'] >= 0)
            pane = np.einsum('ni,ni->n', crystal[ids], bary) > .45
            patch = np.column_stack([ink, alpha * pane]).reshape(size[1], size[0], 4)
            self.patches.append((low, high, patch.astype('f4')))

    def apply(self, colour, panel, points):
        z, y = self.limits
        selected = np.flatnonzero((points[:, 2] >= z[0]) & (points[:, 2] <= z[1]) &
                                  (points[:, 1] >= y[0]) & (points[:, 1] <= y[1]))
        if not len(selected):
            return
        pos = points[selected] @ self.view[:, :3].T + self.view[:, 3]
        xy = pos[:, :2] / pos[:, 2:]
        for low, high, patch in self.patches:
            local = np.flatnonzero(((xy >= low) & (xy <= high)).all(1))
            if not len(local):
                continue
            ix = selected[local]
            coord = (xy[local] - low) * 4
            pixel = np.floor(coord).astype('i4')
            u, v = (coord - pixel).T
            x, y = np.minimum(pixel, np.asarray(patch.shape[1::-1]) - 2).T
            a = patch[y, x] * (1 - u[:, None]) + patch[y, x + 1] * u[:, None]
            b = patch[y + 1, x] * (1 - u[:, None]) + patch[y + 1, x + 1] * u[:, None]
            value = a * (1 - v[:, None]) + b * v[:, None]
            # Recessed faces on the rear of the pane keep their own projection.
            strength = value[:, 3] * panel[ix]
            colour[ix] += strength[:, None] * (value[:, :3] - colour[ix])
