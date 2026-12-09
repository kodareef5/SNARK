"""The clips the kit lacks, made on its rig, and three of the kit's fitted to the game. Runs after import.py and gaits.py.

From the kit:
- `attack` is its middle beak strike, played over the game's bite.
- `land` is the touchdown of its alighting, with the travel that carries the body over its planted feet.
- Each idle variant is eased from the idle's first frame and back to it, so it can take a turn of the idle's place.
- `fly` is its wingbeat at the rate a griffin of the size built beats at, and `fly_fast` the same at a quicker rate,
  stretched out low.

Keyed here: flinch, startled, call, turn, the four torpor clips, death, swim, swim_idle and fall.

A keyed clip starts from one of the kit's poses and turns bones from there in the body's own terms: dip (a part that
points forward goes nose down, one that points back goes tip up), swing (a part that points forward turns to the
griffin's left) and roll (its back turns to its left). Wings are never keyed bone by bone: their pose is borrowed from
a frame of a kit clip that opens or beats them. A standing foot is held on its mark by leg IK while the body moves over
it. Lying down, each part is lowered until its skin meets the ground.
"""

import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from rig import BODY, LEG_BONES, LEGS, NECK, RIG, SCALE, TAIL, fcurves, play, smooth

# A length written here is in metres on a griffin 0.8 of the kit, the size these clips were keyed at. M brings it to
# the size built, so every clip is the same motion at any size.
M = SCALE / 0.8
# Ticks of a wingbeat, and of a fast one. The kit's 40 and 26 were kept for a griffin 0.8 of the kit. A smaller one beats
# quicker, by the square root of how much smaller, as animals of one build do. rig-spec.ts works out the same two.
BEAT = round(40 * math.sqrt(M))
FAST_BEAT = round(26 * math.sqrt(M))
TAU = 2 * math.pi
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
SIDES = (("l", 1), ("r", -1))
IDENTITY = Quaternion((1, 0, 0, 0))

rig = bpy.data.objects[RIG]
body = bpy.data.objects[BODY]
scene = bpy.context.scene


def update():
    bpy.context.view_layer.update()


# Timing. Time is in ticks.

def pulse(t, a, b, c):
    """0 until a, up to 1 by b, back to 0 by c."""
    if t <= a or t >= c:
        return 0.0
    return smooth((t - a) / (b - a)) if t < b else 1 - smooth((t - b) / (c - b))


def spring(t, period, decay=0.3):
    """A move that arrives, overshoots and settles: 0 at 0, past 1 at half a period, then 1."""
    if t <= 0:
        return 0.0
    return 1 - math.exp(-decay * t) * math.cos(TAU * t / period)


def kick(t, period, decay=0.2):
    """A knock: out, back past rest, and dying away."""
    if t <= 0:
        return 0.0
    return math.exp(-decay * t) * math.sin(TAU * t / period)


# Poses.

_poses = {}


def source(clip, frame):
    """Each bone's location and rotation in a clip at a frame. Playing the clip to read it poses the rig, so the pose
    it had is put back."""
    key = (clip, frame)
    if key not in _poses:
        kept = [(pb, pb.location.copy(), pb.rotation_quaternion.copy()) for pb in rig.pose.bones]
        play(rig, bpy.data.actions[clip], frame)
        _poses[key] = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy()) for pb in rig.pose.bones}
        rig.animation_data.action = None
        for pb, loc, rot in kept:
            pb.location, pb.rotation_quaternion = loc, rot
        update()
    return _poses[key]


def start(pose=None):
    """Puts the rig in a pose, or at rest. Scale is set too: a turn's matrix would leave rounding in it."""
    for pb in rig.pose.bones:
        pb.location, pb.rotation_quaternion = pose[pb.name] if pose else (Vector(), IDENTITY)
        pb.scale = (1, 1, 1)
    update()


def borrow(prefixes, pose, weight=1.0):
    """Moves the bones whose names start so toward their place in another pose."""
    if weight <= 0:
        return
    for pb in rig.pose.bones:
        if pb.name.startswith(prefixes):
            loc, rot = pose[pb.name]
            pb.location = pb.location.lerp(loc, weight)
            pb.rotation_quaternion = pb.rotation_quaternion.slerp(rot, weight)
    update()


def turn(bone, axis, degrees):
    if not degrees:
        return
    pb = rig.pose.bones[bone]
    h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ Matrix.Rotation(math.radians(degrees), 4, axis) @ Matrix.Translation(-h) @ pb.matrix
    pb.scale = (1, 1, 1)
    update()


def dip(bone, degrees):
    turn(bone, X, degrees)


def swing(bone, degrees):
    turn(bone, Z, degrees)


def roll(bone, degrees):
    turn(bone, Y, degrees)


def shift(v, bone="pelvis"):
    pb = rig.pose.bones[bone]
    pb.matrix = Matrix.Translation(Vector(v)) @ pb.matrix
    pb.scale = (1, 1, 1)
    update()


def along(bones, fn):
    """Turns a chain bone by bone: fn(i) gives the dip, swing and roll of the i-th."""
    for i, bone in enumerate(bones):
        d, s, r = fn(i)
        dip(bone, d)
        swing(bone, s)
        roll(bone, r)


def head(down=0.0, left=0.0, tilt=0.0, jaw=0.0):
    """Turns the neck and head together. The skull takes less of a dip than the neck, so the gaze stays near level."""
    for bone, share in (("neck_1", 0.3), ("neck_2", 0.3), ("neck_3", 0.25), ("skull", 0.15)):
        dip(bone, down * share)
        swing(bone, left * share)
    roll("skull", tilt)
    dip("jaw", jaw)


# Feet. Each foot has a target it reaches for by leg IK and takes its turn from, by a weight.

class Feet:
    def __init__(self):
        self.targets = {}
        for foot in LEGS:
            target = bpy.data.objects.new(f"hold_{foot}", None)
            target.rotation_mode = "QUATERNION"
            scene.collection.objects.link(target)
            pb = rig.pose.bones[foot]
            ik = pb.constraints.new("IK")
            # The foot's own joint goes to the target: the three bones above it reach.
            ik.target, ik.chain_count, ik.use_tail = target, 3, False
            keep = pb.constraints.new("COPY_ROTATION")
            keep.target = target
            self.targets[foot] = (target, ik, keep)
        self.free()

    def hold(self, foot, place, weight=1.0):
        target, ik, keep = self.targets[foot]
        target.location, target.rotation_quaternion = place
        ik.influence = keep.influence = weight

    def plant(self, marks, weight=1.0):
        for foot, place in marks.items():
            self.hold(foot, place, weight)

    def free(self):
        for _, ik, keep in self.targets.values():
            ik.influence = keep.influence = 0.0

    def remove(self):
        for foot, (target, ik, keep) in self.targets.items():
            pb = rig.pose.bones[foot]
            pb.constraints.remove(ik)
            pb.constraints.remove(keep)
            bpy.data.objects.remove(target)


def marks():
    """Where each foot is now, and how it is turned."""
    update()
    return {foot: (rig.pose.bones[foot].head.copy(), rig.pose.bones[foot].matrix.to_quaternion()) for foot in LEGS}


def moved(mark, offset=(0, 0, 0), turn_by=None):
    place, rot = mark
    return (place + Vector(offset), turn_by @ rot if turn_by else rot)


def between(a, b, w, lift=0.0):
    """A foot's place part way from one mark to another, lifted in the middle of the way."""
    return (a[0].lerp(b[0], w) + Vector((0, 0, lift * math.sin(math.pi * w))), a[1].slerp(b[1], w))


# Writing.

class Writer:
    """Writes every bone's location and rotation into a new action, frame by frame, without the action being played.
    A leg's bones are written as IK left them."""

    def __init__(self, name):
        self.action = bpy.data.actions.new(name)
        slot = self.action.slots.new(id_type="OBJECT", name=rig.name)
        bag = self.action.layers.new("Layer").strips.new(type="KEYFRAME").channelbag(slot, ensure=True)
        self.curves = {}
        self.last = {}
        for pb in rig.pose.bones:
            for path, count in (("location", 3), ("rotation_quaternion", 4)):
                for i in range(count):
                    self.curves[(pb.name, path, i)] = bag.fcurves.new(f'pose.bones["{pb.name}"].{path}', index=i, group_name=pb.name)

    def key(self, frame):
        for pb in rig.pose.bones:
            if pb.name in LEG_BONES:
                m = rig.convert_space(pose_bone=pb, matrix=pb.matrix, from_space="POSE", to_space="LOCAL")
                loc, rot = m.to_translation(), m.to_quaternion()
            else:
                loc, rot = pb.location, pb.rotation_quaternion.copy()
            # A quaternion and its negative are one turn. Keep to one, so a frame between two keys is between their turns.
            if pb.name in self.last and self.last[pb.name].dot(rot) < 0:
                rot.negate()
            self.last[pb.name] = rot
            for i, v in enumerate(loc):
                self.curves[(pb.name, "location", i)].keyframe_points.insert(frame, v, options={"FAST"})
            for i, v in enumerate(rot):
                self.curves[(pb.name, "rotation_quaternion", i)].keyframe_points.insert(frame, v, options={"FAST"})

    def done(self, frames):
        for fc in self.curves.values():
            fc.update()
        self.action.frame_range = (0, frames)
        return self.action


def make(name, frames, pose, loop=False):
    """Keys a clip: pose(tick) poses the rig for each tick. A loop's last key repeats its first."""
    writer = Writer(name)
    for f in range(frames + 1):
        feet.free()
        pose(0 if loop and f == frames else f)
        update()
        writer.key(f)
    feet.free()
    print(f"griffin: clip {name} keyed, {frames} ticks")
    return writer.done(frames)


# The skin, to rest things on the ground.

def parts_of_skin():
    """Which part of the body each vertex belongs to, by the bone that moves it most."""
    names = [g.name for g in body.vertex_groups]

    def part(bone):
        # The outer half of a wing is a part of its own: its root is under the body however the wing lies.
        if bone.startswith(("wing_4", "wing_5", "wing_6", "wing_7")):
            return "tip" + bone[-2:]
        for prefix, name in (("wing_", "wing"), ("fore_", "fore"), ("talon_", "fore"), ("hind_", "hind"), ("tail_", "tail"), ("neck_", "head"), ("skull", "head"), ("jaw", "head")):
            if bone.startswith(prefix):
                return name + (bone[-2:] if name in ("wing", "fore", "hind") else "")
        return "trunk"

    out = []
    for v in body.data.vertices:
        heaviest = max(v.groups, key=lambda g: g.weight, default=None)
        out.append(part(names[heaviest.group]) if heaviest else "trunk")
    return np.array(out)


def skin():
    ev = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = ev.to_mesh()
    co = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", co)
    ev.to_mesh_clear()
    return co.reshape(-1, 3)


def lowest(*parts):
    """The height of the lowest skin, of the whole body or of the parts named."""
    update()
    z = skin()[:, 2]
    return float(z.min() if not parts else z[np.isin(PARTS, parts)].min())


def settle(change, measure, low, high, want=0.0, steps=10):
    """The amount between low and high at which measure() is `want`, where change(amount) is made from the pose as it
    stands and measure() falls as the amount grows. The pose is left with that amount made."""
    kept = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy()) for pb in rig.pose.bones}

    def at(amount):
        start(kept)
        change(amount)
        return measure()

    for _ in range(steps):
        mid = (low + high) / 2
        if at(mid) > want:
            low = mid
        else:
            high = mid
    at(low)
    return low


def ground(action, frames):
    """Moves the pelvis up or down on every frame of a written clip so the lowest skin is where a standing griffin's is.
    A second pass, after the poses are written: each frame is played and measured, then all are moved together. The
    wings are left out: a wing that brushes the ground as the body goes over must not lift the body."""
    for pb in rig.pose.bones:
        pb.scale = (1, 1, 1)
    unturn = rig.pose.bones["pelvis"].bone.matrix_local.to_3x3().inverted()
    moves = []
    for f in range(frames + 1):
        play(rig, action, f)
        moves.append(unturn @ Vector((0, 0, STOOD - lowest(*BODY_PARTS))))
    rig.animation_data.action = None
    for fc in fcurves(action):
        if fc.data_path != 'pose.bones["pelvis"].location':
            continue
        for key in fc.keyframe_points:
            f = int(round(key.co.x))
            for point in (key.co, key.handle_left, key.handle_right):
                point.y += moves[f][fc.array_index]
        fc.update()
    return max(m.length for m in moves)


# From the kit.

def retimed(name, source_name, first, last, ticks):
    """A copy of frames first..last of a clip, played over `ticks`, starting at frame 0."""
    made = bpy.data.actions[source_name].copy()
    made.name = name
    k = ticks / (last - first)
    for fc in fcurves(made):
        a, b = fc.evaluate(first), fc.evaluate(last)
        for key in reversed(list(fc.keyframe_points)):
            if key.co.x < first - 1e-3 or key.co.x > last + 1e-3:
                fc.keyframe_points.remove(key)
        # Pin the ends, so the cut starts and ends on the clip's own poses.
        fc.keyframe_points.insert(first, a)
        fc.keyframe_points.insert(last, b)
        for key in fc.keyframe_points:
            key.interpolation = "LINEAR"
            for point in (key.co, key.handle_left, key.handle_right):
                point.x = (point.x - first) * k
        fc.update()
    made.frame_range = (0, ticks)
    print(f"griffin: clip {name} from {source_name} frames {first} to {last}, {ticks} ticks")
    return made


def landing():
    """The kit's alighting from its touchdown on. Its root goes on carrying the body forward over the planted feet for
    a third of a second: that travel stays, measured back from where it ends, so the clip ends on the standing pose."""
    made = retimed("land", "_alight", TOUCHDOWN, 83, 83 - TOUCHDOWN)
    for fc in fcurves(made):
        if fc.data_path == 'pose.bones["root"].location':
            end = fc.keyframe_points[-1].co.y
            for key in fc.keyframe_points:
                for point in (key.co, key.handle_left, key.handle_right):
                    point.y -= end
            fc.update()
    bpy.data.actions.remove(bpy.data.actions["_alight"])


def wingbeat():
    """The kit's wingbeat over BEAT ticks. The kit's own is kept as `_fly` for `fly_fast` to read."""
    bpy.data.actions["fly"].name = "_fly"
    retimed("fly", "_fly", 0, 40, BEAT)


def meet_idle(name, ease_in, ease_out):
    """Eases the start of a clip from the idle's first frame, and its end back to it. The kit's idle variants are loops
    that hold the head and tail a little off the idle's own."""
    action = bpy.data.actions[name]
    end = int(round(action.frame_range[1]))
    idle = {(fc.data_path, fc.array_index): fc.evaluate(0) for fc in fcurves(bpy.data.actions["idle"])}
    paths = {}
    for fc in fcurves(action):
        paths.setdefault(fc.data_path, []).append(fc)
    window = [*range(ease_in + 1), *range(end - ease_out, end + 1)]
    for path, curves in paths.items():
        curves.sort(key=lambda fc: fc.array_index)
        rest = [idle[(path, fc.array_index)] for fc in curves]
        own = {f: [fc.evaluate(f) for fc in curves] for f in window}
        if max(abs(v - r) for f in (0, end) for v, r in zip(own[f], rest)) < 1e-6:
            continue
        for fc in curves:
            for key in reversed(list(fc.keyframe_points)):
                if key.co.x < ease_in + 1e-3 or key.co.x > end - ease_out - 1e-3:
                    fc.keyframe_points.remove(key)
        for f in window:
            w = smooth(f / ease_in) if f <= ease_in else smooth((end - f) / ease_out)
            # A quaternion and its negative are one turn: ease from the one on the clip's side.
            sign = -1.0 if path.endswith("rotation_quaternion") and sum(v * r for v, r in zip(own[f], rest)) < 0 else 1.0
            for fc, v, r in zip(curves, own[f], rest):
                fc.keyframe_points.insert(f, sign * r + (v - sign * r) * w).interpolation = "LINEAR"
        for fc in curves:
            fc.update()


# Standing clips. STAND is the idle's first frame, and MARKS where its feet are.

def stand():
    """The idle's first frame, its feet held on their marks. Every clip made over it starts and ends there, as the kit's
    own strikes do: the game fades a clip from the idle and back wherever the idle's sway then is."""
    start(STAND)
    feet.plant(MARKS)


def wings(pose, weight, sides=("_l", "_r")):
    for side in sides:
        for pb in rig.pose.bones:
            if pb.name.startswith("wing_") and pb.name.endswith(side):
                loc, rot = pose[pb.name]
                pb.location = pb.location.lerp(loc, weight)
                pb.rotation_quaternion = pb.rotation_quaternion.slerp(rot, weight)
    update()


def mantle(amount):
    """Opens the wings up over the back by the kit's own mantling, 0 folded to 1 spread."""
    # The kit's mantling starts with its hidden leading feathers far from where the idle keeps them, so the first third
    # of the opening eases over to its pose.
    if amount > 0:
        wings(source("idle_mantle", 25 + 22 * min(1.0, amount)), smooth(amount / 0.3))


def tail_wave(f, period, amount, lag=0.9, lift=0.0):
    """A wave down the tail, side to side, each bone a little behind the one before."""
    along(TAIL, lambda i: (lift * (i + 1) / 10, amount * (0.35 + 0.65 * i / 9) * math.sin(TAU * f / period - i * lag), 0))


def tail_knock(f, amount, side=0.0, period=16.0):
    """The tail thrown up by a knock at tick 0: each bone starts a tick and a half after the one before, and swings back."""
    along(TAIL, lambda i: (amount * (0.4 + 0.6 * i / 9) * kick(f - 1.5 * i, period), side * (0.4 + 0.6 * i / 9) * kick(f - 1.5 * i, period * 1.2), 0))


def crouch(depth, back=0.0):
    """Lowers the body over its planted feet by `depth` metres, its weight `back` metres toward the haunches, both as
    keyed. The legs are bent a little first, to tell the IK which way each joint folds."""
    c = depth / 0.5
    for side, _ in SIDES:
        dip(f"hind_thigh_{side}", -14 * c)
        dip(f"hind_tibia_{side}", 20 * c)
        dip(f"hind_hock_{side}", -12 * c)
        dip(f"fore_scapula_{side}", 10 * c)
        dip(f"fore_radius_{side}", -16 * c)
    shift((0, back * M, -depth * M))


def startled(f):
    stand()
    # The start: in four ticks, with an overshoot. Then held a third of a second, and eased out.
    a = spring(f, 9, 0.32) * (1 - smooth((f - 13) / 20))
    crouch(0.16 * a, 0.14 * a)
    dip("pelvis", -3.0 * a)
    dip("chest", -6.0 * a)
    # The head goes up and back first and looks to its left a few ticks later.
    head(-20 * a, 16 * spring(f - 2, 10, 0.3) * (1 - smooth((f - 15) / 18)), jaw=10 * pulse(f, 0, 4, 14))
    # The wings follow the head's start: they come half open over a third of a second, as fast as the kit opens them.
    mantle(0.4 * spring(f - 1, 26, 0.16) * (1 - smooth((f - 16) / 16)))
    # The tail's swing is eased out over the last third of a second, so the clip ends on the standing pose.
    still = 1 - smooth((f - 22) / 11)
    tail_knock(f, 16 * still, 10 * still)


def call(f):
    stand()
    # Draws back and down, then throws the head up and forward and screams, then settles.
    draw = pulse(f, 0, 9, 16)
    out = smooth((f - 9) / 7) * (1 - smooth((f - 40) / 13))
    crouch(0.07 * draw + 0.03 * out, 0.06 * draw - 0.05 * out)
    dip("chest", 3 * draw - 7 * out)
    dip("withers", -4 * out)
    shake = math.sin(TAU * f / 5.0) * out * (1 - smooth((f - 32) / 8))
    head(10 * draw - 24 * out + 1.5 * shake, 2.0 * shake, jaw=3 * draw + 30 * smooth((f - 10) / 5) * (1 - smooth((f - 37) / 7)))
    # The skull tips back at the top of the scream.
    dip("skull", -10 * out)
    mantle(0.75 * smooth((f - 5) / 22) * (1 - smooth((f - 33) / 20)))
    tail_wave(f, 14, 10 * out, lift=-1.5 * out)


TURN_STEPS = (("fore_palm_l", 1, 13), ("hind_paw_r", 8, 20), ("fore_palm_r", 17, 29), ("hind_paw_l", 23, 35))


def turn_in_place(f):
    # It ends where it starts, so a turn can follow a turn.
    stand()
    t = f / 36
    lead = math.sin(math.pi * t) ** 2
    # The head leads into the turn and the chest follows it; the hips trail.
    head(0, 24 * lead * (1 - 0.5 * t), tilt=-4 * lead)
    swing("chest", 5 * math.sin(TAU * t) * (1 - t))
    roll("chest", -2.5 * math.sin(TAU * t))
    # Each foot steps once, the fore foot on the inside of the turn first.
    for foot, up, down in TURN_STEPS:
        lift = pulse(f, up, (up + down) / 2, down)
        feet.hold(foot, moved(MARKS[foot], (0, 0, 0.16 * M * lift)))
    shift((0.03 * M * math.sin(TAU * t), 0, -0.02 * M * math.sin(2 * TAU * t) ** 2))
    # The tail swings out the other way and comes round late.
    along(TAIL, lambda i: (0, -14 * (0.3 + 0.7 * i / 9) * math.sin(math.pi * min(1.0, max(0.0, t * 1.27 - 0.03 * i))) ** 2, 0))
    wings(source("idle_mantle", 31), 0.22 * lead, ("_r",))


# Swimming: the body level and awash, the head held up, the four legs paddling under it and the tail trailing.

def swim(f, frames, quiet):
    start(STAND)
    k = 0.45 if quiet else 1.0
    t = f / frames
    bob = math.sin(2 * TAU * t)
    shift((0, 0, (0.18 + 0.025 * k * bob) * M))
    roll("pelvis", 2.2 * k * math.sin(TAU * t))
    dip("pelvis", 1.2 * k * math.sin(2 * TAU * t + 1.0))
    # The neck is drawn up, and gives against the body's roll so the head stays level.
    head(-8 + 1.5 * k * bob, 0)
    roll("neck_1", -2.2 * k * math.sin(TAU * t))
    for side, sign in SIDES:
        # A fore foot reaches forward folded and pulls back spread; the hind foot of the other side goes with it.
        fore = TAU * (t + (0.0 if side == "l" else 0.5))
        hind = TAU * (t + (0.5 if side == "l" else 0.0) + 0.12)
        dip(f"fore_scapula_{side}", -8 + 22 * k * math.sin(fore))
        dip(f"fore_radius_{side}", 6 - 30 * k * math.sin(fore - 1.1))
        dip(f"fore_pastern_{side}", -10 + 26 * k * math.sin(fore - 1.9))
        dip(f"fore_palm_{side}", 20 * k * math.sin(fore - 2.4))
        dip(f"hind_thigh_{side}", -14 + 20 * k * math.sin(hind))
        dip(f"hind_tibia_{side}", 16 - 26 * k * math.sin(hind - 1.0))
        dip(f"hind_hock_{side}", -12 + 24 * k * math.sin(hind - 1.8))
        dip(f"hind_paw_{side}", -25 + 22 * k * math.sin(hind - 2.4))
    borrow(("tail_",), source("fly", 0), 0.8)
    dip("tail_1", 6)
    tail_wave(f, frames, 5 + 7 * k, 0.75)


# Falling: the kit's flare before it touches down, held, with the wings beating short against the air.

def fall(f):
    start(FLARE)
    t = f / 40
    shift((0, 0, FLARE_LIFT + 0.03 * M * math.sin(TAU * t)))
    dip("pelvis", 2.5 * math.sin(TAU * t + 0.6))
    wings(source("hover", (t * 45 * 2) % 45), 0.32)
    for side, sign in SIDES:
        reach = TAU * t + (0 if side == "l" else math.pi)
        dip(f"fore_scapula_{side}", 5 * math.sin(reach))
        dip(f"fore_radius_{side}", -7 * math.sin(reach - 0.8))
        dip(f"hind_thigh_{side}", 4 * math.sin(reach + 1.6))
        dip(f"hind_tibia_{side}", -6 * math.sin(reach + 0.8))
    head(3 * math.sin(TAU * t + 2.0), 0)
    tail_wave(f, 40, 7, 0.7, lift=-2)


# Lying. `a` goes from standing (0) to lying on its left side (1): its legs give, fore end first, then it rolls over.
# The neck and tail stretch out along the ground, the left wing is left spread behind its back as the body rolls over,
# and the legs slide out to its right. LIE holds what `lying()` found to rest each part on the ground.

LIE = {"head": 0.0, "tail": 0.0, "wing": 0.0}
LIE_FEET = {"fore_palm_l": (-1.0, -0.78, 0.13), "fore_palm_r": (-0.86, -0.42, 0.36), "hind_paw_l": (-1.06, 1.82, 0.13), "hind_paw_r": (-0.96, 1.5, 0.38)}
LIE_FEET = {foot: tuple(v * M for v in place) for foot, place in LIE_FEET.items()}


def lie(a, breath=0.0, jaw=0.0, settled=True):
    start(STAND)
    front = smooth(a / 0.42)
    rear = smooth((a - 0.1) / 0.45)
    over = smooth((a - 0.34) / 0.66)
    # The legs reach for marks that go from where they stood to where they lie.
    turned = Quaternion(Y, math.radians(90 * over))
    for foot, mark in MARKS.items():
        low = foot.endswith("_l")
        lain = (Vector(LIE_FEET[foot]), turned @ mark[1])
        feet.hold(foot, between(mark, lain, over, 0.0 if low else 0.25 * M))
    for side, _ in SIDES:
        dip(f"hind_thigh_{side}", -30 * rear)
        dip(f"hind_tibia_{side}", 42 * rear)
        dip(f"hind_hock_{side}", -26 * rear)
        dip(f"fore_scapula_{side}", 22 * front)
        dip(f"fore_radius_{side}", -34 * front)
    shift((0.1 * M * over, 0, (-1.0 * (0.5 * front + 0.5 * rear) * (1 - over) - 1.27 * over) * M))
    dip("pelvis", 7 * (front - rear))
    roll("pelvis", 90 * over)
    dip("chest", breath)
    dip("loin", breath * 0.5)
    for side, sign in SIDES:
        shift((sign * 0.012 * M * breath, 0, 0), f"ribs_{side}")
    # The neck and tail come out of their standing curves and lie along the ground.
    out = smooth((a - 0.25) / 0.6)
    borrow(("withers", "neck_", "skull"), source("fly", 0), 0.85 * out)
    borrow(("tail_",), source("fly", 0), 0.7 * out)
    # The lower wing spreads as the body goes over, and is turned up against the body as far as the body rolls, so it
    # stays level and ends flat on the ground behind the back.
    wings(source("glide", 0), 0.85 * smooth((a - 0.26) / 0.5), ("_l",))
    dip("jaw", jaw)
    if settled:
        dip("neck_1", LIE["head"] * over)
        dip("tail_1", -LIE["tail"] * over)
        roll("wing_1_spar_l", LIE["wing"] * over)
        roll("wing_1_spar_r", -12 * over)
        # The tail lies in a slack curve, not a line.
        along(TAIL, lambda i: (0, (7.0 if i > 1 else 0.0) * over, 0))
        swing("neck_2", -8 * over)


def lying():
    """Finds how far the neck, the tail and the lower wing turn to lie on the ground, once the body does."""
    lie(1.0, settled=False)
    update()
    shift((0, 0, STOOD - lowest("trunk", "hind_l", "fore_l")))
    LIE["wing"] = settle(lambda v: roll("wing_1_spar_l", v), lambda: lowest("tip_l"), -140, -40, STOOD + 0.03 * M)
    LIE["head"] = settle(lambda v: dip("neck_1", v), lambda: lowest("head"), -20, 70, STOOD + 0.01 * M)
    LIE["tail"] = settle(lambda v: dip("tail_1", -v), lambda: lowest("tail"), -30, 60, STOOD + 0.01 * M)
    print(f"griffin: lying, the lower wing turns {LIE['wing']:.1f} degrees to the ground, the neck {LIE['head']:.1f}, the tail {LIE['tail']:.1f}")


def torpor_in(f):
    # It sways, its fore legs give, and it goes over. The head is the last thing down and bounces once.
    a = smooth(f / 52) * 1.0
    lie(a)
    late = smooth((f - 30) / 20)
    dip("neck_1", -14 * (1 - late) * smooth((f - 8) / 18) - 5 * kick(f - 50, 9, 0.3))
    roll("chest", 3 * math.sin(TAU * f / 22) * (1 - smooth((f - 10) / 20)))
    tail_knock(f - 34, 9, 6)


def torpor_idle(f):
    lie(1.0, breath=0.9 * math.sin(TAU * f / 96))
    swing("tail_8", 3 * pulse(f, 30, 38, 52))


def torpor_out(f):
    # The head lifts and looks about first. Then it rolls onto its chest, gathers itself for a fifth of a second, pushes
    # up and stands. It shakes out its wings.
    a = 1 - 0.64 * smooth((f - 12) / 24) if f < 40 else 0.36 * (1 - smooth((f - 42) / 22))
    lie(a)
    dip("neck_1", -24 * pulse(f, 2, 14, 46))
    swing("skull", 12 * math.sin(TAU * (f - 8) / 22) * pulse(f, 8, 18, 34))
    mantle(0.3 * pulse(f, 60, 70, 81))
    dip("chest", 1.5 * kick(f - 64, 7, 0.25))
    tail_knock(f - 58, 6, 5)


def death(f):
    # Struck: the head is thrown back and the wings fly open, it staggers a step and goes down hard.
    a = smooth((f - 8) / 38)
    lie(a, jaw=14 * smooth(f / 6))
    hit = pulse(f, 0, 5, 26)
    dip("chest", -7 * hit)
    head(-26 * hit, -12 * hit)
    wings(source("idle_mantle", 40), 0.6 * pulse(f, 1, 9, 34), ("_r",))
    tail_knock(f - 2, 20, 14)
    dip("neck_1", -6 * kick(f - 44, 8, 0.3))


# Layers: turns added to whatever plays. They are keyed from rest, each turn about the axis that, with the body posed
# as the layer is meant to be seen, is the axis named: so over that pose it looks as it was keyed.

def layer_turn(seen, bone, axis, degrees):
    turn(bone, seen[bone].inverted() @ axis, degrees)


def seen_in(pose_fn):
    """Each bone's turn from rest in a pose, in the rig's space."""
    pose_fn()
    update()
    return {pb.name: pb.matrix.to_quaternion() @ pb.bone.matrix_local.to_quaternion().inverted() for pb in rig.pose.bones}


def flinch(f):
    start()
    # Hit: the head and chest recoil in three ticks, the wings shrug, and it comes back past rest once.
    a = pulse(f, 0, 3, 9) - 0.25 * pulse(f, 8, 12, 17)
    late = pulse(f, 1, 5, 12) - 0.2 * pulse(f, 10, 14, 17)
    layer_turn(STOOD_TURNS, "chest", X, -3.5 * a)
    for bone, share in (("neck_1", 5), ("neck_2", 5), ("neck_3", 4)):
        layer_turn(STOOD_TURNS, bone, X, -share * a)
        layer_turn(STOOD_TURNS, bone, Z, -share * 0.5 * a)
    layer_turn(STOOD_TURNS, "skull", X, 6 * late)
    layer_turn(STOOD_TURNS, "jaw", X, 9 * a)
    for side, sign in SIDES:
        layer_turn(STOOD_TURNS, f"wing_1_spar_{side}", Y, sign * 9 * late)
    for i, bone in enumerate(TAIL):
        t = f - 0.5 * i
        layer_turn(STOOD_TURNS, bone, X, -2.2 * (pulse(t, 0, 3.5, 9) - 0.3 * pulse(t, 8, 10.5, 12.5)))


def torpor_eat(f):
    start()
    # Lying, it lifts its head a little and swallows twice.
    up = pulse(f, 0, 12, 44)
    gulp = max(pulse(f, 8, 13, 19), pulse(f, 22, 27, 34))
    layer_turn(LAIN_TURNS, "neck_1", X, -5 * up)
    layer_turn(LAIN_TURNS, "neck_3", X, -4 * up)
    layer_turn(LAIN_TURNS, "skull", X, 3 * gulp)
    layer_turn(LAIN_TURNS, "jaw", X, 13 * gulp)


def fly_fast(f):
    # The kit's wingbeat, a turn of it in FAST_BEAT ticks, with the neck stretched out low and the legs and tail drawn in line.
    start(source("_fly", f * 40 / FAST_BEAT))
    head(7, 0)
    dip("chest", 2)
    for side, _ in SIDES:
        dip(f"fore_scapula_{side}", 9)
        dip(f"fore_radius_{side}", 12)
        dip(f"hind_thigh_{side}", 8)
        dip(f"hind_tibia_{side}", 6)
    along(TAIL, lambda i: (-0.8, 0, 0))


feet = Feet()
PARTS = parts_of_skin()
BODY_PARTS = ("trunk", "head", "tail", "fore_l", "fore_r", "hind_l", "hind_r")
STAND = source("idle", 0)
start(STAND)
MARKS = marks()
STOOD = lowest()
STOOD_TURNS = seen_in(lambda: start(STAND))
# The kit's root is on the ground from this tick of its alighting.
TOUCHDOWN = 46
FLARE = source("alight", 40)
start(FLARE)
FLARE_LIFT = STOOD - lowest()

retimed("attack", "beak_mid", 0, 55, 23)
landing()
wingbeat()
for name in ("idle_tilt", "idle_scent", "idle_sentry", "idle_mantle", "idle_sway"):
    meet_idle(name, 16, 18)

lying()
LAIN_TURNS = seen_in(lambda: lie(1.0))

make("startled", 34, startled)
make("call", 54, call)
make("turn", 36, turn_in_place)
make("swim", 40, lambda f: swim(f, 40, False), loop=True)
make("swim_idle", 84, lambda f: swim(f, 84, True), loop=True)
make("fall", 40, fall, loop=True)
make("fly_fast", FAST_BEAT, fly_fast, loop=True)
bpy.data.actions.remove(bpy.data.actions["_fly"])
make("flinch", 17, flinch)
make("torpor_eat", 44, torpor_eat)
for name, frames, pose in (("torpor_in", 62, torpor_in), ("torpor_idle", 96, torpor_idle), ("torpor_out", 82, torpor_out), ("death", 58, death)):
    action = make(name, frames, pose, loop=name == "torpor_idle")
    print(f"griffin: {name} moved up to {ground(action, frames) * 100:.1f} cm to rest on the ground")

feet.remove()
rig.animation_data.action = None
start()
