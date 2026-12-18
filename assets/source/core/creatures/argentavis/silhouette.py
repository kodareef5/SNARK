"""The sculpt seen straight down and straight up: coverage and surface height on a metre grid, for the feather layout."""

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

# Grid cells of 1 cm over the whole bird, x across, y along.
CELL = .01
X0, X1, Y0, Y1 = -3.8, 3.8, -1.8, 1.8


def scene_of(pos, tri):
    scene = EmbreeScene()
    TriangleMesh(scene, np.ascontiguousarray(pos, 'f4'), np.ascontiguousarray(tri, 'i4'))
    return scene


def grid():
    xs = np.arange(X0, X1, CELL) + CELL / 2
    ys = np.arange(Y0, Y1, CELL) + CELL / 2
    return np.meshgrid(xs, ys, indexing='xy')


def heights(pos, tri, down=True, scene=None):
    """For each cell the first surface height met looking down (or up), NaN where the ray meets nothing."""
    scene = scene or scene_of(pos, tri)
    gx, gy = grid()
    start = 5. if down else -5.
    origin = np.stack([gx.ravel(), gy.ravel(), np.full(gx.size, start)], 1)
    direction = np.broadcast_to([0, 0, -1. if down else 1.], origin.shape)
    hit = scene.run(np.ascontiguousarray(origin, 'f4'), np.ascontiguousarray(direction, 'f4'), output=1)
    z = np.where(hit['primID'] >= 0, start - np.sign(start) * hit['tfar'], np.nan)
    return z.reshape(gx.shape), hit['primID'].reshape(gx.shape)


def cell_of(x, y):
    return int((y - Y0) / CELL), int((x - X0) / CELL)


if __name__ == '__main__':
    # Writes var/argentavis/silhouette.npz for feathers.py.
    from studio import OUT, sculpt
    placed = sculpt()
    top, _ = heights(placed['pos'], placed['tri'], True)
    bot, _ = heights(placed['pos'], placed['tri'], False)
    np.savez(OUT / 'silhouette.npz', top=top, bot=bot)
    print('silhouette: wrote', OUT / 'silhouette.npz')
