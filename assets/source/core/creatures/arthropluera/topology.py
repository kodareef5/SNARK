"""Recover intact plate and leg patterns from the owner’s sculpt before building the chain."""

from pathlib import Path
import sys
import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
OUT = ROOT/'var/arthropluera'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(HERE))
from frame import place


def apply(obj, kind, **options):
    mod = obj.modifiers.new(kind, kind)
    for key, value in options.items():
        setattr(mod, key, value)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def components(vertices, tri):
    links = {i: set() for i in vertices}
    for face in tri:
        for i in face:
            links[i].update(face)
    while links:
        todo = {next(iter(links))}
        found = set()
        while todo:
            i = todo.pop()
            found.add(i)
            todo.update(links.pop(i)-found)
        yield list(found)


def source():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/raw/generated/arthropluera.glb'))
    obj = next(o for o in bpy.context.scene.objects if o.type == 'MESH')
    mesh = obj.data
    coords = np.empty(len(mesh.vertices)*3)
    faces = np.empty(len(mesh.polygons)*3, 'i4')
    mesh.vertices.foreach_get('co', coords)
    mesh.loops.foreach_get('vertex_index', faces)
    p, index = np.unique(coords.reshape(-1, 3), axis=0, return_inverse=True)
    xyz = place(p[:, (0, 2, 1)] * [1, 1, -1])
    bpy.data.objects.remove(obj, do_unlink=True)
    return xyz, index.ravel()[faces].reshape(-1,3)


def piece(name, pos, tri, mask, count, cell=.008):
    tri = tri[mask[tri].all(1)]
    largest = max(components(np.unique(tri), tri), key=len)
    tri = tri[np.isin(tri[:,0], largest)]
    subset, local = np.unique(tri, return_inverse=True)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(pos[subset][:, (0, 2, 1)]*[1,-1,1], [], local.reshape(-1, 3))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    apply(obj, 'REMESH', mode='VOXEL', voxel_size=cell, adaptivity=0)
    apply(obj, 'CORRECTIVE_SMOOTH', iterations=4, use_only_smooth=True)
    mesh = obj.data
    target = count/sum(len(f.vertices)-2 for f in mesh.polygons)
    apply(obj, 'DECIMATE', ratio=target, use_collapse_triangulate=True)
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=.00005)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))

    main = set()
    queue = [max(bm.faces, key=lambda f: f.calc_area())]
    while queue:
        f = queue.pop()
        if f not in main:
            main.add(f)
            queue.extend(h for e in f.edges for h in e.link_faces)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f not in main], context='FACES')
    for _ in range(6):
        bad = [e for e in bm.edges if not e.is_manifold]
        if not bad:
            break
        bmesh.ops.collapse(bm, edges=bad)
        bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
    if any(not e.is_manifold for e in bm.edges):
        raise ValueError(f'{name} has an open or branched edge')
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    p = np.array([v.co[:] for v in mesh.vertices])
    if len(mesh.polygons) < count*.9:
        raise ValueError(f'{name} lost a piece during remeshing')
    print(name, len(mesh.polygons), p.min(0), p.max(0))
    return obj


def build():
    p, t = source()
    x, y, z = p.T
    # The first complete left leg and its forked claw supply all thirty-four limbs.
    legs = (np.abs(x) > .273) & (y < .307)
    groups = [g for g in components(np.flatnonzero(legs), t[legs[t].all(1)])
              if len(g)>180 and y[g].min()<.075]
    foot = min(groups, key=lambda g: np.linalg.norm(p[g].mean(0)-[.39,.12,.22]))
    mask = np.ones(len(p), bool)
    mask[np.concatenate(groups)] = False
    pieces = [piece('leg', p, t, np.isin(np.arange(len(p)), foot), 148,.0048),
              piece('face', p, t, mask & (z>2.275), 2120,.006),
              piece('end', p, t, mask & (z< -2.305), 740)]
    for i,(lo,hi) in enumerate([(.171,.475),(.782,1.105),(-.748,-.454)]):
        pieces.append(piece(f'plate{i}', p, t, mask & (z>lo) & (z<hi), 426))
    for side,sign in [('l',1),('r',-1)]:
        pieces.append(piece('feeler_'+side, p, t, (z>2.642)&(x*sign>.092)&(y>.337), 382,.004))
    for o in pieces:
        o.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.join()
    pieces[0].name = 'coat'
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'low.blend'))


if __name__ == '__main__':
    build()
