"""Fit the two far meshes from the welded hide. Run in Blender after repainting."""
import json
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform

HERE = Path(__file__).resolve().parents[1]
SWATCHES = np.array([[64, 59, 55], [98, 68, 64], [117, 82, 76], [137, 96, 88]])


def pixels(role):
    image = bpy.data.images.load(str(HERE / 'tex' / f'parasaur_hide_{role}.png'))
    image.colorspace_settings.name = 'Non-Color'
    width, height = image.size
    values = np.empty(width * height * 4, np.float32)
    image.pixels.foreach_get(values)
    return values.reshape(height, width, 4)


def main():
    skin = np.load(HERE / 'skin.npz')
    points, faces = skin['points'], skin['tri']
    mesh = bpy.data.meshes.new('Distance hide')
    mesh.from_pydata(points.tolist(), [], faces.tolist())
    obj = bpy.data.objects.new('Distance hide', mesh)
    bpy.context.collection.objects.link(obj)
    bones = [obj.vertex_groups.new(name=str(name)) for name in skin['bones']]
    for v, (joints, weights) in enumerate(zip(skin['joints'], skin['weights'])):
        for joint, weight in zip(joints, weights):
            if weight:
                bones[joint].add([v], weight, 'REPLACE')
    tree = BVHTree.FromPolygons(points.tolist(), faces.tolist(), all_triangles=True)
    uv = skin['uv']
    mask, mask2, base = (pixels(role) for role in ['mask', 'mask2', 'base'])

    def pigment(triangle):
        samples = []
        for i in range(3):
            xyz = .60 * triangle[i] + .20 * (triangle[i-1] + triangle[i-2])
            at, _, face, _ = tree.find_nearest(Vector(xyz))
            coords = barycentric_transform(at, *(Vector(p) for p in points[faces[face]]),
                                           *(Vector((u, v, 0)) for u, v in uv[face]))
            y, x = int((coords.y % 1) * len(base)), int((coords.x % 1) * len(base[0]))
            samples.append([*mask[y, x, :3], mask2[y, x, 0], *base[y, x, :3]])
        average = np.mean(samples, axis=0)
        if average[:4].sum() >= .5:
            return int(np.argmax(average[:4]))
        return 4 + int(np.argmin(np.sum((255 * average[4:] - SWATCHES)**2, axis=1)))

    # Interior teeth and corneas can collapse to detached, double-sided slivers.
    bm = bmesh.new()
    bm.from_mesh(mesh)
    tail = min(bm.verts, key=lambda v: v.co.z)
    keep, frontier = {tail}, [tail]
    while frontier:
        for edge in frontier.pop().link_edges:
            for vertex in edge.verts:
                if vertex not in keep:
                    keep.add(vertex)
                    frontier.append(vertex)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in keep], context='VERTS')
    bm.to_mesh(mesh)
    bm.free()
    levels = []
    for budget in (324, 164):
        modifier = obj.modifiers.new('Closed distance surface', 'DECIMATE')
        modifier.use_collapse_triangulate = True
        modifier.ratio = (budget + .1) / len(mesh.polygons)
        fitted = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
        xyz = np.array([v.co[:] for v in fitted.vertices])
        # Blender rounds the exported bind surface. Keep its shared packing box.
        xyz = np.clip(xyz, points.min(axis=0) + [.0002, 0, .0002], points.max(axis=0) - .0002)
        vertices = []
        for v, p in zip(fitted.vertices, xyz):
            bone = bones[max(v.groups, key=lambda g: g.weight).group].name
            # A flat sole should meet the same ground as the detailed foot.
            if bone.startswith(('toes_', 'manus_')) and p[1] < .055:
                p[1] = 0
            vertices.append([*np.round(p, 5), bone])
        triangles = []
        for face in fitted.polygons:
            ids = list(face.vertices)
            triangles.append([*ids, pigment(xyz[ids])])
        levels.append({'vertices': vertices, 'faces': triangles})
        obj.modifiers.remove(modifier)
    target = HERE / 'ref' / 'distance.json'
    target.write_text(json.dumps(levels, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
