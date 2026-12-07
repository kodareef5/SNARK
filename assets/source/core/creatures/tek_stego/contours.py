"""Recover survey detail along silhouettes by subdividing the affected low facets."""
import numpy as np
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from scipy.ndimage import binary_fill_holes, distance_transform_edt, label
from scipy.spatial import cKDTree
from trimesh.triangles import closest_point, points_to_barycentric

from low import triangles, unit
from reduce_surface import split_edges
from review_surface import camera


def targets(points, faces, tree, scene, survey, view):
    eye, rays, high, eligible = view
    low = scene.run(np.tile(eye, (len(rays), 1)), rays)
    hm = (high['primID'] >= 0).reshape(580, 880)
    lm = (low >= 0).reshape(580, 880)
    original_gap = binary_fill_holes(hm) & ~hm
    gaps, n = label(binary_fill_holes(lm) & ~lm)
    hole = np.isin(gaps, np.setdiff1d(np.arange(1,n+1), np.unique(gaps[original_gap])))
    pixels = np.flatnonzero(hm & ~lm & eligible)
    if not len(pixels):
        return []
    query = eye + rays[pixels]*high['tfar'][pixels, None]
    near = tree.query(query, k=min(24, len(faces)))[1]
    xyz = points[faces[near]]
    nearest = closest_point(xyz.reshape(-1,3,3), np.repeat(query, near.shape[1], axis=0)).reshape(*near.shape,3)
    gap = np.linalg.norm(nearest-query[:, None], axis=2)
    facets = high['primID'][pixels]
    facing = np.einsum('nki,ni->nk', unit(triangles(points, faces))[near], survey.normals[facets])
    choice = (gap+.012*np.maximum(.2-facing,0)).argmin(1)
    row = np.arange(len(pixels))
    where = nearest[row,choice]
    axis = query-where
    axis -= rays[pixels] * np.sum(rays[pixels]*axis,axis=1,keepdims=True)
    detail = survey.xyz[facets]
    tips = np.einsum('nki,ni->nk', detail-query[:,None], axis).argmax(1)
    tri = near[row,choice]
    bary = points_to_barycentric(points[faces[tri]], where)
    severity = np.minimum(.060,gap[row,choice]) + .15*hole.ravel()[pixels]
    return [(tri[i], bary[i], detail[i,tips[i]], severity[i]) for i in np.argsort(-severity) if gap[i,choice[i]] < .04]


def recover(points, faces, survey, shots, count, full):
    views = []
    for shot, silhouette in zip(shots,full,strict=True):
        eye, rays, _ = camera(shot, .56, 880, 580)
        high = survey.scene.run(np.tile(eye, (len(rays), 1)), rays, output=1)
        common = np.abs(high['tfar']-silhouette['tfar']) < .001
        near_outline = distance_transform_edt((silhouette['primID'] >= 0).reshape(580,880)) < 5
        views.append((eye, rays, high, common.reshape(580,880) & near_outline))
    for step in range(4):
        scene = EmbreeScene()
        mesh = TriangleMesh(scene, points, faces)
        tree = cKDTree(points[faces].mean(1))
        cuts, interior, touched, moved = {}, {}, set(), {}
        occupied = cKDTree(points)
        chosen = set()
        for view in views:
            added = 0
            for face, bary, point, score in targets(points, faces, tree, scene, survey, view):
                key = tuple(np.round(point,4))
                if face in touched or score < .001 or key in chosen or occupied.query(point)[0] < .0005:
                    continue
                vertices = faces[face]
                if bary.max() > .94 and score < .035:
                    index = vertices[bary.argmax()]
                    if index in moved:
                        continue
                    moved[index] = point
                elif bary.min() < .09:
                    edge = tuple(sorted(np.delete(vertices, bary.argmin())))
                    if edge in cuts:
                        continue
                    cuts[edge] = point
                else:
                    interior[face] = point
                touched.add(face)
                chosen.add(key)
                added += 1
                if added >= max(3,count//(step+1)):
                    break
        if not touched:
            break
        if moved:
            points[list(moved)] = np.array(list(moved.values()))
        if interior:
            ids = np.array(list(interior))
            new = len(points) + np.arange(len(ids))
            old = faces[ids].copy()
            points = np.vstack([points, list(interior.values())])
            faces[ids] = np.c_[old[:,0],old[:,1],new]
            faces = np.vstack([faces, np.c_[old[:,1],old[:,2],new],np.c_[old[:,2],old[:,0],new]])
        if cuts:
            points, faces = split_edges(points, faces, np.array(list(cuts)), np.array(list(cuts.values())))
    return points.astype('f4'), faces.astype('i4')
