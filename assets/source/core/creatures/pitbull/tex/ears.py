"""Sample the pinna by position and facing where the fitted flap departs from the sculpt."""

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates

from paint import ramp
from sculpt_transfer import unit


class EarField:
    cell = .003
    origin = np.array([-.36, .635, .185])

    def __init__(self, points, normals, area, colour):
        shape = (111, 51, 55)
        index = np.rint((points - self.origin) / self.cell).astype(int)
        keep = ((index >= 0) & (index < shape)).all(axis=1)
        ix = tuple(index[keep].T)
        samples = colour[keep]
        normals = normals[keep]
        weights = np.zeros(shape, 'f4')
        np.add.at(weights, ix, area[keep])
        empty = gaussian_filter(weights, 1.4) < 1e-8
        nearest = distance_transform_edt(empty, return_distances=False, return_indices=True)
        self.layers = []
        for axis in np.concatenate([np.eye(3), -np.eye(3)]):
            facing = np.maximum(0, np.einsum('ij,j->i', normals, axis))
            importance = area[keep] * (.018 + facing**4)
            weights.fill(0)
            np.add.at(weights, ix, importance)
            denominator = np.maximum(1e-13, gaussian_filter(weights, 1.4))
            layer = []
            for ch in samples.T:
                field = np.zeros(shape, 'f4')
                np.add.at(field, ix, importance*ch)
                field = gaussian_filter(field, 1.4) / denominator
                field[empty] = field[tuple(nearest[:, empty])]
                layer.append(field)
            self.layers.append(layer)

    def apply(self, p, n, colour):
        weight = np.zeros(len(p))
        for origin in ([-.121, .713, .260], [-.290, .722, .253]):
            r = (p-origin) / [.079, .078, .064]
            weight = np.maximum(weight, 1-ramp(.52, 1.01, np.linalg.norm(r, axis=1)))
        use = weight > .001
        if use.any():
            at = ((p[use]-self.origin)/self.cell).T
            octant = np.maximum(0, np.column_stack([n[use], -n[use]]))**3
            octant /= np.maximum(1e-8, octant.sum(axis=1, keepdims=True))
            value = np.zeros((len(octant), 3), 'f4')
            for j, layer in enumerate(self.layers):
                for c, grid in enumerate(layer):
                    value[:, c] += octant[:, j] * map_coordinates(grid, at, order=1, mode='nearest')
            # Keep small fur variations and discard rays which crossed the thin flap.
            grain = np.clip((colour[use, 1]+.01)/(value[:, 1]+.01), .94, 1.06)
            colour[use] += weight[use, None] * (value*grain[:, None] - colour[use])
        return weight
