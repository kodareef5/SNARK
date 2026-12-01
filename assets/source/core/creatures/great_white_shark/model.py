"""Refit the supplied FBX at adult scale, retaining its skin, tooth surfaces and UV islands."""
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix
from plan import BONES, ORIGINAL, blender, game

ROOT = Path(__file__).resolve().parent


def fade(lo, hi, value):
    t = max(0., min(1., (value - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)


def secondary(weights, bone, strength):
    for name in weights:
        weights[name] *= 1 - strength
    weights[bone] = weights.get(bone, 0) + strength


def retune(weights, p):
    x, y, z = p
    if z < -1.78:
        secondary(weights, 'caudal', fade(1.78, 2.32, -z))
        sweep = fade(2.12, 2.48, -z)
        if y >= 1.24:
            secondary(weights, 'caudal_upper', sweep * fade(1.24, 1.62, y))
        else:
            secondary(weights, 'caudal_lower', sweep * fade(1.18, .82, y))
    if -.03 < z < .72 and y > 1.63:
        secondary(weights, 'dorsal', fade(1.63, 1.96, y))
    if -.83 < z < -.44 and y < .96:
        fin = fade(.17,.30,abs(x)) * fade(.96,.73,y)
        secondary(weights, 'pelvic_l' if x > 0 else 'pelvic_r', fin)
    ordered = sorted(weights.items(), key=lambda pair: -pair[1])[:4]
    total = sum(w for _,w in ordered)
    return [(name, w / total) for name,w in ordered if w > .00001]


def build():
    kit = bpy.data.objects['great_white_shark']
    old_actions = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=str(ROOT / 'source/model.fbx'), use_anim=False)
    # The FBX scene runs at 24 fps. Restore game ticks before the new actions are authored.
    bpy.context.scene.render.fps, bpy.context.scene.render.fps_base = 30, 1.
    imported = [o for o in bpy.context.scene.objects if o != kit]
    obj, = (o for o in imported if o.type == 'MESH')
    transform = obj.matrix_world.copy()
    weights = []
    for v in obj.data.vertices:
        p = game(transform @ v.co)
        source = {ORIGINAL[obj.vertex_groups[g.group].name]: g.weight for g in v.groups if g.weight > 0}
        weights.append(retune(source,p))
        v.co = blender(p)
    obj.name = 'great_white_body'
    obj.parent = None
    obj.modifiers.clear()
    obj.vertex_groups.clear()
    obj.matrix_world = Matrix.Identity(4)
    obj.data.materials.clear()
    obj.data.materials.append(bpy.data.materials.new('white_shark_skin'))
    groups = {name:obj.vertex_groups.new(name=name) for name,*_ in BONES}
    for i, sample in enumerate(weights):
        for name, influence in sample:
            groups[name].add([i],influence,'REPLACE')
    for o in imported:
        if o != obj:
            bpy.data.objects.remove(o,do_unlink=True)
    for a in set(bpy.data.actions) - old_actions:
        bpy.data.actions.remove(a)
    obj.parent = kit
    obj.matrix_parent_inverse = Matrix.Identity(4)
    # Thin fin tips have open authoring rings. Cap their original perimeters before smoothing.
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    oblique = obj.data.attributes.new('crease_edge','FLOAT','EDGE')
    for edge in obj.data.edges:
        p, q = [obj.data.vertices[i].co for i in edge.vertices]
        # Keep individual teeth and the sharp ends of both caudal lobes and pectoral fins.
        if max(p.y,q.y) < -1.9 and max(p.z,q.z)<1.06:
            oblique.data[edge.index].value = .62
        elif min(abs(p.x),abs(q.x))>1.06 or max(p.z,q.z)>2.0 or (min(p.y,q.y)>2.32 and abs(p.z-1.23)>.35):
            oblique.data[edge.index].value = .44
    for face in obj.data.polygons:
        face.use_smooth = True
    subdiv = obj.modifiers.new('Smooth skin and fin leading edges','SUBSURF')
    subdiv.levels = subdiv.render_levels = 2
    subdiv.uv_smooth = 'NONE'
    rig = obj.modifiers.new('Great white joint kit','ARMATURE')
    rig.object = kit
    obj.data.update()
    return obj


if __name__ == '__main__':
    build()
