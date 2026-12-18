"""Cut the flight and tail feathers off the placed sculpt and reduce the rest, body and covert shell, to the game mesh.

  blender -b --factory-startup --python shell.py -- [triangles]

Writes var/argentavis/shell.blend with the object `shell`: welded, symmetric, triangulated, no UVs yet.
"""

import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from frame import place  # noqa: E402

ROOT = HERE.parents[4]
RAW = ROOT / 'assets/raw/generated/argentavis.glb'
OUT = ROOT / 'var/argentavis'
VOXEL = .015
# Where the finer beak starts (scripts' y), and how far its vertices are kept from the collapse.
BEAK_FROM, BEAK_FINE = -1.2, .2
TARGET = int(sys.argv[sys.argv.index('--') + 1]) if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1 else 6570


def covert_edge(x):
    """The far edge of the greater coverts, in y, along the wing: flight feathers lie behind it."""
    return np.interp(x, [.58, 2.3, 2.85], [.13, .12, .0])


def flight(c):
    """Faces of the wing's flight feathers and of the tail fan, by their centres."""
    x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]
    wing = (x > .58) & (z > .85) & ((y > covert_edge(x)) | (x > 2.95))
    tail = (x < .62) & (y > .94) & (z > .85)
    return wing | tail


# The rump behind the hips: its half-width as the sculpt has it, flared by the sculpt's spread tail, and the half-width
# it is drawn in to, the folded tail's at the cut. Spread, the tail's feathers fan from under that narrow root.
RUMP_Y = (.48, .55, .6, .7, .8, .85, .95)
RUMP_SCULPT = (.30, .275, .28, .34, .41, .46, .50)
RUMP_DRAWN = (.30, .26, .24, .21, .18, .16, .13)


def taper(points):
    """Draw the rump in from the sculpt's spread-tail flare to the folded tail's root."""
    y = points[:, 1]
    k = np.where(y > RUMP_Y[0], np.minimum(1, np.interp(y, RUMP_Y, RUMP_DRAWN) / np.interp(y, RUMP_Y, RUMP_SCULPT)), 1)
    out = points.copy()
    out[:, 0] *= k
    return out


def close(mesh):
    """Close the shell: drop faces on edges shared by more than two, then fill every hole and triangulate the fill."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    for _ in range(8):
        crowded = {f for e in bm.edges if len(e.link_faces) > 2 for f in e.link_faces}
        if crowded:
            bmesh.ops.delete(bm, geom=list(crowded), context='FACES')
        loose = [v for v in bm.verts if not v.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context='VERTS')
        rim = [e for e in bm.edges if len(e.link_faces) == 1]
        if not rim and not crowded:
            break
        made = bmesh.ops.holes_fill(bm, edges=rim, sides=0)['faces']
        bmesh.ops.triangulate(bm, faces=made)
        # A hole whose rim passes a point twice does not fill: open the faces round it wider and try again.
        left = {v for e in bm.edges if len(e.link_faces) == 1 for v in e.verts}
        if left:
            bmesh.ops.delete(bm, geom=list({f for v in left for f in v.link_faces}), context='FACES')
    rim = sum(1 for e in bm.edges if len(e.link_faces) != 2)
    print(f'shell: {rim} edges not shared by two faces after closing')
    bm.to_mesh(mesh)
    bm.free()


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(RAW))
    obj = next(o for o in bpy.context.scene.objects if o.type == 'MESH')
    obj.parent = None
    mesh = obj.data
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get('co', co)
    # The importer turned glTF's y-up into Blender's z-up; take the raw glTF axes back, then place them.
    bx, by, bz = co.reshape(-1, 3).T
    placed = place(np.stack([bx, bz, -by], 1))
    mesh.vertices.foreach_set('co', placed.ravel())
    obj.matrix_world.identity()
    for layer in list(mesh.uv_layers):
        mesh.uv_layers.remove(layer)
    obj.data.materials.clear()

    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    # A voxel skin fills the gaps between the sculpt's covert plates and seals the cuts; the relief goes to the normal map.
    remesh = obj.modifiers.new('skin', 'REMESH')
    remesh.mode = 'VOXEL'
    remesh.voxel_size = VOXEL
    remesh.adaptivity = 0
    bpy.ops.object.modifier_apply(modifier=remesh.name)
    smooth = obj.modifiers.new('settle', 'CORRECTIVE_SMOOTH')
    smooth.iterations = 4
    smooth.use_only_smooth = True
    bpy.ops.object.modifier_apply(modifier=smooth.name)
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.faces.ensure_lookup_table()
    centres = np.array([f.calc_center_median() for f in bm.faces])
    cut = flight(centres)
    bmesh.ops.delete(bm, geom=[f for f, c in zip(bm.faces, cut) if c], context='FACES')
    # Keep only the large pieces: the cut leaves slivers of feathers behind.
    bm.faces.ensure_lookup_table()
    seen, pieces = set(), []
    for f in bm.faces:
        if f.index in seen:
            continue
        stack, piece = [f], []
        seen.add(f.index)
        while stack:
            g = stack.pop()
            piece.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen:
                        seen.add(h.index)
                        stack.append(h)
        pieces.append(piece)
    pieces.sort(key=len, reverse=True)
    small = [f for p in pieces[1:] for f in p]
    print(f'shell: cut {int(cut.sum())} faces, {len(pieces)} pieces, dropped {len(small)} faces outside the largest')
    bmesh.ops.delete(bm, geom=small, context='FACES')
    rump = np.array([v.co[:] for v in bm.verts])
    for v, p in zip(bm.verts, taper(rump)):
        v.co = p
    bm.to_mesh(mesh)
    bm.free()

    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    mesh = obj.data
    before = sum(len(f.vertices) - 2 for f in mesh.polygons)
    # The beak keeps finer triangles than the rest: its edges and hook are what a player looks at.
    fine = obj.vertex_groups.new(name='beak')
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get('co', co)
    bx, by, bz = co.reshape(-1, 3).T
    weight = BEAK_FINE * np.clip((BEAK_FROM - by) / .08, 0, 1) * (bz > .7) * (np.abs(bx) < .3)
    for i in range(len(weight)):
        fine.add([i], float(weight[i]), 'REPLACE')
    mod = obj.modifiers.new('reduce', 'DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = TARGET / before
    mod.vertex_group = fine.name
    mod.invert_vertex_group = True
    mod.use_symmetry = True
    mod.symmetry_axis = 'X'
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    # Close the cuts the flight feathers left: the caps lie under the cards.
    bpy.ops.mesh.remove_doubles(threshold=.006)
    bpy.ops.object.mode_set(mode='OBJECT')
    close(mesh)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.quads_convert_to_tris(quad_method='BEAUTY', ngon_method='BEAUTY')
    bpy.ops.object.mode_set(mode='OBJECT')
    obj.name = mesh.name = 'shell'
    for face in mesh.polygons:
        face.use_smooth = True
    print(f'shell: {before} faces to {len(mesh.polygons)} triangles, {len(mesh.vertices)} vertices')
    OUT.mkdir(parents=True, exist_ok=True)
    pos = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get('co', pos)
    tri = np.empty(len(mesh.polygons) * 3, np.int64)
    mesh.polygons.foreach_get('vertices', tri)
    np.savez(OUT / 'shell.npz', pos=pos.reshape(-1, 3), tri=tri.reshape(-1, 3))
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'shell.blend'))


main()
