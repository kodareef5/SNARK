"""Bake short-range ambient visibility on the fitted hide with Blender's BVH."""
import math
from pathlib import Path
import sys

from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np


def bake(output):
    skin = np.load(Path(__file__).resolve().parents[1] / 'skin.npz')
    points, faces = skin['points'], skin['tri']
    tree = BVHTree.FromPolygons(points.tolist(), faces.tolist(), all_triangles=True)
    triangles = points[faces]
    normals = np.zeros_like(points)
    area = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    for corner in range(3):
        np.add.at(normals, faces[:, corner], area)
    normals /= np.maximum(1e-8, np.linalg.norm(normals, axis=1, keepdims=True))
    samples = []
    for index in range(48):
        r = math.sqrt((index + .5) / 48)
        phi = index * math.pi * (3 - math.sqrt(5))
        samples.append((r * math.cos(phi), r * math.sin(phi), math.sqrt(1 - r * r)))
    shadow = []
    for point, direction in zip(points, normals):
        n = Vector(direction)
        axis = Vector((0, 1, 0)) if abs(n.y) < .9 else Vector((1, 0, 0))
        u = n.cross(axis).normalized()
        v = n.cross(u)
        origin = Vector(point) + .004 * n
        near = 0
        for x, y, z in samples:
            hit = tree.ray_cast(origin, x * u + y * v + z * n, .32)[3]
            if hit is not None:
                near += (1 - hit / .32) ** 2
        shadow.append(near / len(samples))
    np.save(output, np.asarray(shadow, np.float32))


if __name__ == '__main__':
    bake(sys.argv[-1])
