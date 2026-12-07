"""Recover the source detail at enclosed openings in the reduced silhouette."""

import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.ndimage import binary_fill_holes, label
from scipy.spatial import cKDTree
from trimesh.triangles import closest_point

from low import triangles, unit
from review_surface import camera


def recover(survey, points, faces, views):
    shots = {shot['name']: shot for shot in views['shots']}
    height, width = views['height'], views['width']
    scene = EmbreeScene()
    mesh = TriangleMesh(scene, points, faces)
    centers = cKDTree(points[faces].mean(1))
    replacements = {}
    for shot in (shots['profile'], shots['quarter'], {**shots['profile'], 'above': -86}):
        eye, rays, _ = camera(shot, views['fovY'], width, height)
        origins = np.tile(eye, (len(rays), 1))
        coarse = scene.run(origins, rays, output=1)
        low = (coarse['primID'] >= 0).reshape(height, width)
        gaps, count = label(binary_fill_holes(low) & ~low)
        if not count:
            continue
        fine = survey.scene.run(origins, rays, output=1)
        high = (fine['primID'] >= 0).reshape(height, width)
        genuine = binary_fill_holes(high) & ~high
        for k in range(1, count+1):
            gap = gaps == k
            if (gap & genuine).any():
                continue
            for pixel in np.flatnonzero(gap & high):
                source = fine['primID'][pixel]
                target = eye + fine['tfar'][pixel]*rays[pixel]
                near = centers.query(target, k=32)[1]
                patch = points[faces[near]]
                projected = closest_point(patch, np.broadcast_to(target, (len(near), 3)))
                facing = unit(triangles(points, faces[near])) @ survey.normals[source]
                score = np.linalg.norm(projected-target, axis=1) + .012*np.maximum(.15-facing, 0)
                replacements.setdefault(near[score.argmin()], survey.xyz[source])
    if not replacements:
        return points, faces, False

    extra, border = [], []
    for i, source_triangle in replacements.items():
        outer = faces[i].copy()
        choices = [np.roll(source_triangle, j, axis=0) for j in range(3)]
        inner = min(choices, key=lambda tri: np.linalg.norm(points[outer]-tri, axis=1).sum())
        vertices = np.arange(3) + len(points) + len(extra)
        extra.extend(inner)
        faces[i] = vertices
        # The original facet covers the missing tip. Six faces join its rim to the reduced shell.
        for j in range(3):
            k = (j+1) % 3
            border.extend([[outer[j], outer[k], vertices[j]], [outer[k], vertices[k], vertices[j]]])
    return np.vstack((points, extra)).astype('f4'), np.vstack((faces, border)).astype('i4'), True
