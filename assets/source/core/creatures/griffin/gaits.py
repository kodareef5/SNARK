"""Lengthens the steps of the walk and the run. Runs after import.py.

The kit's gaits cover little ground a turn: its trot 2.54 m and its gallop 4.39 m at the kit's own size, and less at
the game's. At the speeds the game moves the body they would turn over too fast for an animal this big. Each foot's path is stretched fore and aft
by GAIN, so a turn of the clip covers that much more ground. Height, sideways place and timing stay the kit's.

- The kit's fore feet work ahead of the shoulder and are nearly straight at their farthest forward. They keep that
  reach and stroke farther back under the chest.
- Its hind feet work behind the hip. They keep their farthest back and reach farther forward under the belly.
- Leg IK reaches for the stretched path, and each foot keeps the angle to the ground it had. The kit holds a planted
  foot to a line already, so a stretched one holds too.
"""

import json
import os

import bpy
from mathutils import Vector

from rig import LEGS, SCALE, play

# Clip to how much longer its steps are, and the kit's stride at the kit's own size (ref/DESIGN.md). rig-spec.ts reads
# the same file for the strides the game plays them at.
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ref", "gaits.json")) as f:
    STRETCHED = json.load(f)
GAIN = {name: gait["gain"] for name, gait in STRETCHED.items()}
KIT_STRIDE = {name: gait["kit"] for name, gait in STRETCHED.items()}
# The share of its full length a leg may reach: the kit's own gallop reaches 0.994. Past straight the foot falls short.
REACH = 0.997


def sample(rig, action):
    """Each foot's place and turn in the rig's space on every frame, and the top of its leg."""
    scene = bpy.context.scene
    play(rig, action)
    end = int(round(action.frame_range[1]))
    out = {foot: [] for foot in LEGS}
    for f in range(end + 1):
        scene.frame_set(f)
        for foot, (top, _, _) in LEGS.items():
            pb = rig.pose.bones[foot]
            out[foot].append((pb.head.copy(), pb.matrix.to_quaternion(), rig.pose.bones[top].head.copy()))
    return end, out


def held(foot, track):
    """The end of a foot's path that stays where the kit put it. Forward is -Y: a fore foot's farthest forward, a hind
    foot's farthest back."""
    ys = [p.y for p, _, _ in track]
    return min(ys) if foot.startswith("fore") else max(ys)


def stretch(rig, action, gain):
    scene = bpy.context.scene
    end, tracks = sample(rig, action)
    targets = {}
    for foot, (top, mid, low) in LEGS.items():
        track = tracks[foot]
        joints = [rig.data.bones[b].head_local for b in (top, mid, low, foot)]
        reach = sum((b - a).length for a, b in zip(joints, joints[1:]))
        centre = held(foot, track[:end])
        far = 0.0
        target = bpy.data.objects.new(f"reach_{foot}", None)
        target.rotation_mode = "QUATERNION"
        scene.collection.objects.link(target)
        for f, (p, q, hip) in enumerate(track):
            goal = Vector((p.x, centre + (p.y - centre) * gain, p.z))
            far = max(far, (goal - hip).length / reach)
            target.location = goal
            target.rotation_quaternion = q
            target.keyframe_insert("location", frame=f)
            target.keyframe_insert("rotation_quaternion", frame=f)
        if far > REACH:
            raise SystemExit(f"griffin: {action.name} asks {foot} to reach {far:.3f} of its leg's length at gain {gain}")
        pb = rig.pose.bones[foot]
        ik = pb.constraints.new("IK")
        # The foot's own joint goes to the target: the three bones above it reach, and the foot keeps its turn.
        ik.target, ik.chain_count, ik.use_tail = target, 3, False
        turn = pb.constraints.new("COPY_ROTATION")
        turn.target = target
        targets[foot] = (target, far)
    bones = [b for foot, chain in LEGS.items() for b in (foot, *chain)]
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    for b in rig.pose.bones:
        b.select = b.name in bones
    bpy.ops.nla.bake(frame_start=0, frame_end=end, only_selected=True, visual_keying=True,
                     clear_constraints=True, use_current_action=True, bake_types={"POSE"})
    bpy.ops.object.mode_set(mode="OBJECT")
    # The bake keys every whole frame. The kit's own keys between frames still hold the old pose, so they go.
    prefixes = tuple(f'pose.bones["{b}"]' for b in bones)
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for fc in bag.fcurves:
                    if not fc.data_path.startswith(prefixes):
                        continue
                    for key in reversed(list(fc.keyframe_points)):
                        if abs(key.co.x - round(key.co.x)) > 1e-3:
                            fc.keyframe_points.remove(key)
                    fc.update()
    # How far each foot ends from the path asked of it, as a check.
    _, after = sample(rig, action)
    for foot, (target, far) in targets.items():
        centre = held(foot, tracks[foot][:end])
        worst = max((after[foot][f][0] - Vector((p.x, centre + (p.y - centre) * gain, p.z))).length for f, (p, _, _) in enumerate(tracks[foot]))
        print(f"griffin: {action.name} {foot} follows its stretched path within {worst * 1000:.1f} mm, reaching {far:.3f} of its leg")
        made = target.animation_data.action
        bpy.data.objects.remove(target)
        # The build writes every action in the file, so the targets' own go too.
        bpy.data.actions.remove(made)
    stride = KIT_STRIDE[action.name] * SCALE
    print(f"griffin: {action.name} stride {stride:.3f} m stretched to {stride * gain:.3f} m")


def build():
    rig = bpy.data.objects["griffin"]
    for name, gain in GAIN.items():
        stretch(rig, bpy.data.actions[name], gain)
    rig.animation_data.action = None


if __name__ == "__main__":
    build()
