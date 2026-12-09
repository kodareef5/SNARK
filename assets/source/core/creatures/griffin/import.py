"""Opens the kit's griffin and gives it the game's size, names and clips. Its shape, weights and motion are kept.

- The model, its rig and the joint travel in its clips are scaled by SCALE.
- Bones get the game's names (bone_name), and the vertex groups and clips follow them.
- The glTF importer reads clips at the scene's 30 frames a second, the game's tick. The kit was keyed at 24, so half
  its clips end between ticks: each is rounded to whole ticks so a loop closes, which changes its speed by under 2%.
- The kit's root carries the body along in five clips. That travel is taken off, because the game moves the body.
- Clips get the game's names (CLIPS). The build writes every action it finds, so there is one action a clip. A name
  starting "_" is a source for clips.py, which removes it.
- The mesh goes through hand_over, the skin lane's hook.
"""

import hashlib
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

from rig import BODY, MATERIAL, RIG, fcurves

FOLDER = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(FOLDER, "source.glb")
SHA256 = "943bfe5336804084f42de48c8fa78569163e17609fe050632eb0fd2e8bb5b2d8"
# The kit stands 2.72 m at the back. The game's griffin is this share of it (ref/DESIGN.md).
SCALE = 0.8

AXIAL = {
    "Root": "root", "Pelvis": "pelvis", "Loin": "loin", "Chest": "chest", "Withers": "withers",
    "Neck.Base": "neck_1", "Neck.Nape": "neck_2", "Neck.Crown": "neck_3", "Skull": "skull", "Beak.Lower": "jaw",
    "Carry.Socket": "carry",
}
# A talon's two bones, and a wing station's feather bones.
PARTS = {"Base": "1", "Hook": "2", "CovertsAft": "coverts_aft", "CovertsFore": "coverts_fore"}


def bone_name(kit):
    """The game's name for a kit bone: `Hind.Paw.L` is `hind_paw_l`, `Tail.03` is `tail_3`, `Wing.02.CovertsAft.R` is
    `wing_2_coverts_aft_r`, `Talon.Inner.Hook.L` is `talon_inner_2_l`."""
    if kit in AXIAL:
        return AXIAL[kit]
    words = [PARTS.get(w, str(int(w)) if w.isdigit() else w.lower()) for w in kit.split(".")]
    return "_".join(words)


# Kit clip to game clip. The first block is the names the engine looks up (shared/anim/rigs.ts RIG_CLIPS, and every
# `idle_` clip); the second is kept for the later stages under names of its own.
CLIPS = {
    "Idle.Breathe": "idle", "Idle.HeadTilt": "idle_tilt", "Idle.Scent": "idle_scent", "Idle.Sentry": "idle_sentry",
    "Idle.Mantle": "idle_mantle", "Groom.Preen.L": "idle_preen_l", "Groom.Preen.R": "idle_preen_r", "Tail.Sway": "idle_sway",
    # At the game's walking speed a body this size trots, so the kit's trot is the walk and its walk is `amble`.
    "Ground.Trot": "walk", "Ground.Gallop": "run",
    "Air.Takeoff": "take_off", "Air.Hover": "hover", "Air.Wingbeat": "fly", "Air.Glide": "glide", "Air.Stoop": "dive",
    "Attack.Rake": "attack_air", "Carry.Seize": "grab", "Carry.LoadedFlight": "carry", "Carry.Release": "release",

    "Ground.Walk": "amble", "Ground.Stalk": "stalk", "Ground.Strut": "strut",
    "Attack.Beak.High": "beak_high", "Attack.Beak.Mid": "beak_mid", "Attack.Beak.Low": "beak_low",
    "Attack.Foretalon.L": "talon_l", "Attack.Foretalon.R": "talon_r", "Attack.Pounce": "pounce",
    "Air.Land": "alight", "Air.Bank.L": "bank_l", "Air.Bank.R": "bank_r", "Air.Strafe.L": "strafe_l", "Air.Strafe.R": "strafe_r",
}


def check_source():
    with open(SOURCE, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    if digest != SHA256:
        raise SystemExit(f"griffin: {SOURCE} is not the kit's file (sha256 {digest})")


def resize(rig, body):
    """Scales the bones, the skin and every clip's joint travel."""
    grow = Matrix.Scale(SCALE, 4)
    rig.data.transform(grow)
    body.data.transform(grow)
    for action in bpy.data.actions:
        for fc in fcurves(action):
            if not fc.data_path.endswith(".location"):
                continue
            for key in fc.keyframe_points:
                for point in (key.co, key.handle_left, key.handle_right):
                    point.y *= SCALE
            fc.update()


def rename_bones(rig, body):
    names = {b.name: bone_name(b.name) for b in rig.data.bones}
    if len(set(names.values())) != len(names):
        raise SystemExit("griffin: two kit bones take one game name")
    for old, new in names.items():
        rig.data.bones[old].name = new
    # Blender renames a bound mesh's vertex groups with the bone, and the paths of the clips it knows of. Make sure.
    for old, new in names.items():
        group = body.vertex_groups.get(old)
        if group:
            group.name = new
    for action in bpy.data.actions:
        for fc in fcurves(action):
            for old, new in names.items():
                prefix = f'pose.bones["{old}"]'
                if fc.data_path.startswith(prefix):
                    fc.data_path = f'pose.bones["{new}"]' + fc.data_path[len(prefix):]
                    break


def retime(action):
    """Stretches a clip to a whole number of ticks, starting at 0."""
    start, end = action.frame_range
    ticks = math.floor(end - start + 0.5)
    k = ticks / (end - start)
    for fc in fcurves(action):
        for key in fc.keyframe_points:
            for point in (key.co, key.handle_left, key.handle_right):
                point.x = (point.x - start) * k
        fc.update()
    action.frame_range = (0, ticks)
    return ticks


def travel_off(rig, action):
    """Removes the travel the kit's root gives the body. Returns the farthest it went and where it ended, in metres:
    x to the griffin's left, y up, z forward."""
    curves = {fc.array_index: fc for fc in fcurves(action) if fc.data_path == 'pose.bones["root"].location'}
    start, end = action.frame_range
    to_model = rig.data.bones["root"].matrix_local.to_3x3()

    def at(frame):
        v = to_model @ Vector([curves[i].evaluate(frame) if i in curves else 0.0 for i in range(3)])
        # Blender's -Y is the game's forward, and its Z the game's up.
        return (v.x, v.z, -v.y)

    span = [at(start + (end - start) * i / 64) for i in range(65)]
    far = max(span, key=lambda v: v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    last = at(end)
    for fc in curves.values():
        for key in fc.keyframe_points:
            for point in (key.co, key.handle_left, key.handle_right):
                point.y = 0.0
        fc.update()
    return far, last


def cut_down(body):
    """The kit's mesh as one level can hold it: under 65,535 vertices once the exporter splits its texture seams.
    A stand-in until the skin lane's mesh lands. Its 14,915 islands stay, so it is welded first to collapse across them."""
    import bmesh

    # The kit's own normals are split along every seam. The cut makes smooth ones.
    with bpy.context.temp_override(object=body, active_object=body, selected_objects=[body]):
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(body.data)
    bm.free()
    cut = body.modifiers.new("cut", "DECIMATE")
    cut.ratio = 42000 / len(body.data.polygons)
    cut.use_collapse_triangulate = True
    # The armature modifier is first. A modifier is applied on the rest pose, so the order does not change the result.
    with bpy.context.temp_override(object=body, active_object=body, selected_objects=[body]):
        bpy.ops.object.modifier_apply(modifier=cut.name)
    for polygon in body.data.polygons:
        polygon.use_smooth = True
    # A vertex has one tangent. Where the cut left one between triangles that lay the picture both ways round, the
    # mirrored triangles take vertices of their own.
    bm = bmesh.new()
    bm.from_mesh(body.data)
    uv = bm.loops.layers.uv.active

    def area(face):
        a, b, c = (loop[uv].uv for loop in face.loops)
        return (b - a).cross(c - a)

    # A triangle under a tenth of a texel across can turn over when the pack rounds its coordinates. It gets one point.
    for face in bm.faces:
        if abs(area(face)) < 1e-7:
            for loop in face.loops:
                loop[uv].uv = face.loops[0][uv].uv
    bmesh.ops.split(bm, geom=[face for face in bm.faces if area(face) < 0], use_only_faces=True)
    bm.to_mesh(body.data)
    bm.free()
    return body


def hand_over(body):
    """The skin lane's hook. Its mesh.py gives `skin(body)`: it takes the kit's mesh at the game's size, with the game's
    vertex groups and the kit's own texture layout, and returns the mesh object the game draws, skinned to the same
    groups. Until that file lands the kit's mesh is cut down and drawn with the kit's maps (asset.ts)."""
    if os.path.exists(os.path.join(FOLDER, "mesh.py")):
        from mesh import skin
        return skin(body)
    return cut_down(body)


def build():
    check_source()
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    rig = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    body = next(o for o in bpy.context.scene.objects if o.type == "MESH" and o.parent == rig)
    # The importer leaves a shape it draws bones with.
    for o in list(bpy.context.scene.objects):
        if o not in (rig, body):
            bpy.data.objects.remove(o)
    rig.name, rig.data.name = RIG, RIG
    body.name, body.data.name = BODY, BODY
    if rig.animation_data:
        rig.animation_data.action = None
        # The importer lays each clip on an NLA track. They would play under every pose made later, and the build lays its own.
        for track in list(rig.animation_data.nla_tracks):
            rig.animation_data.nla_tracks.remove(track)

    resize(rig, body)
    rename_bones(rig, body)

    material = body.data.materials[0]
    material.name = MATERIAL
    for image in list(bpy.data.images):
        bpy.data.images.remove(image)

    for action in list(bpy.data.actions):
        name = CLIPS.get(action.name)
        if name is None:
            raise SystemExit(f"griffin: the kit has a clip {action.name} that CLIPS does not name")
        ticks = retime(action)
        if name == "alight":
            # clips.py cuts the landing from the touchdown, with the travel that carries the body over its planted feet.
            action.copy().name = "_alight"
        far, last = travel_off(rig, action)
        kit, action.name = action.name, name
        moved = ""
        if any(abs(v) > 1e-4 for v in far):
            moved = f", root travel taken off: farthest {far[0]:.2f} {far[1]:.2f} {far[2]:.2f} m, last {last[0]:.2f} {last[1]:.2f} {last[2]:.2f} m"
        print(f"griffin: clip {name} from {kit}, {ticks} ticks{moved}")
    missing = sorted(set(CLIPS.values()) - {a.name for a in bpy.data.actions})
    if missing:
        raise SystemExit(f"griffin: the kit lacks {missing}")

    body = hand_over(body)
    body.name, body.data.name = BODY, BODY
    print(f"griffin: {len(rig.data.bones)} bones, {len(body.data.polygons)} faces, {len(body.data.vertices)} vertices")


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    build()
