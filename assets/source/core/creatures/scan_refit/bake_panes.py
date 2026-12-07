"""Register the source photograph of each pane to landmarks on its fitted rim."""

import cv2
import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.interpolate import RBFInterpolator


class ScanPane:
    """Sample a rigid pane along the direction of its surveyed front face."""

    def __init__(self, config, survey, scan, fitted, crystal):
        self.screen = np.asarray([survey['screenX'], survey['screenY']])
        polygon = np.asarray(survey['polygons'][config['polygon']], 'i4')
        self.lo, self.hi = polygon.min(0), polygon.max(0)
        self.stencil = np.zeros(tuple((self.hi - self.lo + 1)[::-1]), 'u1')
        cv2.fillPoly(self.stencil, [polygon - self.lo], 1)
        axes = self.screen[:, :3]
        direction = np.cross(*axes)
        self.direction = (direction / np.linalg.norm(direction)).astype('f4')
        xyz, tri = scan['points'], scan['tri']
        depth = np.asarray(survey['depth'])
        xy = xyz @ axes.T + self.screen[:, 3]
        nearby = ((xy >= self.lo - 4) & (xy <= self.hi + 4)).all(1)
        front = xyz @ depth[:3] + depth[3] < .003
        self.faces = tri[nearby[tri].any(1) & front[tri].all(1)]
        vertices, local = np.unique(self.faces, return_inverse=True)
        self.scene = EmbreeScene()
        self.mesh = TriangleMesh(self.scene, xyz[vertices], local.reshape(-1, 3).astype('i4'))
        self.depth = (xyz[vertices] @ self.direction).min() - .01
        self.tolerance = config['depthTolerance']
        self.crystal = crystal
        self.uv = scan['uv']

        # Only the first visible sheet supplies the scan-to-fit correspondences.
        y, x = np.nonzero(self.stencil[::4, ::4])
        plane = np.column_stack((4*x + self.lo[0], 4*y + self.lo[1])) - self.screen[:, 3]
        xyz_on_plane = plane @ np.linalg.pinv(axes).T
        hit = self.front(xyz_on_plane)
        vertices = np.unique(self.faces[hit['primID'][hit['primID'] >= 0]])
        assembled, source = fitted[vertices].astype(float), xyz[vertices].astype(float)
        fit_centre, scan_centre = assembled.mean(0), source.mean(0)
        assembled -= fit_centre
        u, singular, vt = np.linalg.svd(assembled.T @ (source - scan_centre))
        self.to_scan = (u @ vt) * (singular.sum() / (assembled*assembled).sum())
        self.shift = scan_centre - fit_centre @ self.to_scan

    def front(self, points):
        start = points + (self.depth - points @ self.direction)[:, None] * self.direction
        directions = np.broadcast_to(self.direction, start.shape)
        return self.scene.run(np.ascontiguousarray(start, 'f4'), directions.copy(), output=1)

    def apply(self, colour, panel, points, base, sample):
        choose = np.flatnonzero(panel)
        raw = points[choose] @ self.to_scan + self.shift
        xy = np.rint(raw @ self.screen[:, :3].T + self.screen[:, 3]).astype(int) - self.lo
        in_box = ((xy >= 0) & (xy <= self.hi - self.lo)).all(1)
        local = np.flatnonzero(in_box)
        local = local[self.stencil[xy[local, 1], xy[local, 0]].astype(bool)]
        if not len(local):
            return
        hit = self.front(raw[local])
        same = (hit['primID'] >= 0) & (abs(hit['tfar'] + self.depth - raw[local] @ self.direction) < self.tolerance)
        ids = self.faces[hit['primID'][same]]
        u, v = hit['u'][same], hit['v'][same]
        bary = np.column_stack((1-u-v, u, v))
        glass = np.einsum('ij,ij->i', self.crystal[ids], bary) > .5
        uv = np.einsum('ijk,ij->ik', self.uv[ids[glass]], bary[glass])
        colour[choose[local[same][glass]]] = sample(base, uv)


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
