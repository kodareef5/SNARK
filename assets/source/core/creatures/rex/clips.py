"""The clips the source doesn't have, made on its rig. Runs after import.py and gaits.py.

Each clip starts from one of the source's own poses (its idle, or the top of its jump) and turns bones from there in
the body's own terms: dip (a forward-pointing part's tip goes down, a hanging part's tip goes back), swing (a
forward-pointing tip turns to the Rex's left) and roll (its back turns to its left). Lying down, the whole body is
lowered until its skin meets the ground, in a pass over the written clip. The earlier Rex's clips set the lengths and
the timing; its clips.py is in the history before the swap in planning/workstreams/rex2.md.

The landing is the end of the source's Jump, and the fall holds the top of it.
"""

import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from curves import Writer, copy, cut, fcurves

TAU = 2 * math.pi
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
SIDES = ("l", "r")

rig = bpy.data.objects["rex"]
body = bpy.data.objects["rex_body"]
scene = bpy.context.scene


def update():
    bpy.context.view_layer.update()


def smooth(u):
    u = min(1.0, max(0.0, u))
    return u * u * (3 - 2 * u)


def pulse(t, a, b, c):
    """0 until a, up to 1 by b, back to 0 by c."""
    if t <= a or t >= c:
        return 0.0
    return smooth((t - a) / (b - a)) if t < b else 1 - smooth((t - b) / (c - b))


_poses = {}


def source(action_name, frame):
    """Each bone's location and rotation in a source clip at a frame."""
    key = (action_name, frame)
    if key not in _poses:
        action = bpy.data.actions[action_name]
        rig.animation_data.action = action
        rig.animation_data.action_slot = action.slots[0]
        scene.frame_set(int(frame), subframe=frame % 1)
        _poses[key] = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy()) for pb in rig.pose.bones}
        rig.animation_data.action = None
    return _poses[key]


def start(pose):
    # Scale is set too: a turn's matrix would otherwise leave rounding in it, and that grows from frame to frame.
    for pb in rig.pose.bones:
        pb.location, pb.rotation_quaternion = pose[pb.name]
        pb.scale = (1, 1, 1)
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


def shift(v):
    pb = rig.pose.bones["pelvis"]
    pb.matrix = Matrix.Translation(Vector(v)) @ pb.matrix
    update()


def lowest():
    ev = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = ev.to_mesh()
    co = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", co)
    ev.to_mesh_clear()
    return float(co[2::3].min())


def ground(action, frames):
    """Lowers the pelvis on every frame of a written clip until the skin meets the ground. A second pass, after the
    poses are written: each frame is played and measured, then all are moved together."""
    # These clips key no scale, so whatever the bones last had would stay.
    for pb in rig.pose.bones:
        pb.scale = (1, 1, 1)
    rig.animation_data.action = action
    rig.animation_data.action_slot = action.slots[0]
    unturn = rig.pose.bones["pelvis"].bone.matrix_local.to_3x3().inverted()
    moves = []
    for f in range(frames + 1):
        scene.frame_set(f)
        moves.append(unturn @ Vector((0, 0, -lowest())))
    rig.animation_data.action = None
    for fc in fcurves(action):
        if fc.data_path != 'pose.bones["pelvis"].location':
            continue
        for key in fc.keyframe_points:
            f = int(round(key.co.x))
            for point in (key.co, key.handle_left, key.handle_right):
                point.y += moves[f][fc.array_index]
        fc.update()
    return max(abs(m.z) for m in moves)


IDLE = "idle"
IDLE_FRAMES = 84


def idle_at(t, frames):
    """The source idle at the same moment it would be at, played from the clip's start."""
    start(source(IDLE, (t * frames) % IDLE_FRAMES))


def head(down=0.0, left=0.0, jaw=0.0):
    """Turns the neck and head together: down dips them, left swings them, jaw opens the mouth."""
    for bone, share in (("neck_1", 0.3), ("neck_2", 0.3), ("skull", 0.4)):
        dip(bone, down * share)
        swing(bone, left * share)
    dip("jaw", jaw)


def tail_wave(t, amount, along=0.7):
    for i in range(1, 7):
        swing(f"tail_{i}", amount * math.sin(TAU * t - i * along))


# Idle variants and the startle, over the source idle.

def idle_look(t):
    idle_at(t, 81)
    a = pulse(t, 0, 0.39, 1)
    head(-4 * a, 30 * a)


def idle_scent(t):
    idle_at(t, 88)
    a = pulse(t, 0, 0.46, 1)
    head(22 * a + 3 * a * math.sin(TAU * 2.5 * t), 10 * a, 2 * a)


def startled(t):
    idle_at(t, 36)
    a = pulse(t, 0, 0.21, 1)
    shift((0, 0.25 * a, 0))
    dip("chest", -5 * a)
    head(-16 * a, -18 * a, 16 * a)


def turn_in_place(t):
    idle_at(t, 36)
    for side, offset in (("l", 0.0), ("r", 0.5)):
        u = (t - offset) / 0.5
        lift = math.sin(math.pi * u) if 0 <= u <= 1 else 0
        dip(f"thigh_{side}", -16 * lift)
        dip(f"shank_{side}", 30 * lift)
        dip(f"metatarsus_{side}", -14 * lift)
    head(0, 8 * math.sin(TAU * t))


# Swimming: the body level, the head up, the legs paddling and the tail sweeping.

def swim(t, quiet):
    start(source(IDLE, 0))
    dip("chest", -3)
    head(-14 + 1.5 * math.sin(TAU * t))
    for side, offset in (("l", 0.0), ("r", 0.5)):
        b = math.sin(TAU * (t + offset))
        k = 0.35 if quiet else 1.0
        dip(f"thigh_{side}", -10 + 26 * k * b)
        dip(f"shank_{side}", 14 - 28 * k * b)
        dip(f"metatarsus_{side}", -10 + 22 * k * b)
        dip(f"humerus_{side}", -12)
    tail_wave(t, 3 if quiet else 7)


# In the air: the top of the source's jump, held, with the pelvis where the idle has it so the clip doesn't lift
# the body; the game moves it.

def fall(t):
    pose = dict(source("_jump", 42))
    pose["pelvis"] = (source(IDLE, 0)["pelvis"][0], pose["pelvis"][1])
    start(pose)
    tail_wave(t, 3, 0.5)
    for side, sign in (("l", 1), ("r", -1)):
        dip(f"thigh_{side}", 3 * sign * math.sin(TAU * t))


# Lying down. `a` goes from standing (0) to lying on its left side (1). The knees give first, then it rolls over.
# Rolled onto its left side, the Rex's left (+X) is down: a swing to its left lowers the head. The tail points back,
# so a swing to the right (negative) carries its tip to the left, onto the ground. The lower leg turns in under the flank, so the foot doesn't prop the body up.

def lie(a, jaw=2.0, breath=0.0, limp=0.0):
    start(source(IDLE, 0))
    knees = smooth(a / 0.6)
    over = smooth((a - 0.25) / 0.75)
    for side, lower in (("l", True), ("r", False)):
        dip(f"thigh_{side}", -(30 if lower else 42) * knees)
        dip(f"shank_{side}", 62 * knees)
        dip(f"metatarsus_{side}", -(40 if lower else 48) * knees)
        dip(f"toes_{side}", 22 * knees)
        dip(f"humerus_{side}", -14 * over)
        dip(f"forearm_{side}", 18 * over)
    roll("thigh_l", 20 * over)
    # The upper leg drapes down over the lower one.
    roll("thigh_r", -28 * over)
    dip("chest", breath)
    dip("spine", breath * 0.5)
    for i in range(1, 7):
        swing(f"tail_{i}", -3.5 * over)
    head((8 + 8 * limp) * over, (40 + 6 * limp) * over, jaw * over)
    roll("pelvis", 92 * over)


def torpor_in(t):
    lie(smooth(t / 0.8))


def torpor_idle(t):
    lie(1, breath=0.9 * math.sin(TAU * t))


def torpor_eat(t):
    lie(1, jaw=3 + 9 * abs(math.sin(TAU * 2 * t)))


def torpor_out(t):
    # Gets up a little faster than it went down.
    lie(1 - smooth(t / 0.85))


def death(t):
    a = smooth(t / 0.7)
    lie(a, jaw=12 * a, limp=a)


# The greatsword, held across the jaws by its grip (the grip socket in asset.ts). It is fixed to the jaw: its blade
# points along the jaw's left (+X) and its edge along the jaw (+Y). So these clips aim the jaw, and the sword goes with
# it. The game plays sword_hold over the jaw while the sword is held.

# Degrees the jaw opens past the idle so the upper teeth come down onto the grip. Closed, they overlap the lower ones.
HOLD = 14.0


def sword_hold(t):
    for pb in rig.pose.bones:
        pb.location, pb.rotation_quaternion, pb.scale = (0, 0, 0), (1, 0, 0, 0), (1, 1, 1)
    update()
    dip("jaw", HOLD)


def turn_by(bone, q):
    pb = rig.pose.bones[bone]
    h = pb.head.copy()
    pb.matrix = Matrix.Translation(h) @ q.to_matrix().to_4x4() @ Matrix.Translation(-h) @ pb.matrix
    pb.scale = (1, 1, 1)
    update()


def jaw_frame(right, up, down):
    """The jaw's turn when it is turned `right` degrees, its left side raised `up` degrees and its tip dipped `down`
    degrees, in that order from level and straight ahead."""
    level = Matrix(((1, 0, 0), (0, -1, 0), (0, 0, -1))).transposed()
    return (Matrix.Rotation(math.radians(-right), 3, Z) @ Matrix.Rotation(math.radians(up), 3, -Y)
            @ Matrix.Rotation(math.radians(down), 3, X) @ level)


def aim(right, up, down, share=1.0):
    """Turns the neck and head so the jaw is turned as jaw_frame says, by `share` of the way from where it is."""
    now = rig.pose.bones["jaw"].matrix.to_3x3().normalized()
    q = (jaw_frame(right, up, down) @ now.inverted()).to_quaternion()
    if q.w < 0:
        q.negate()
    q = Quaternion().slerp(q, share)
    for bone, part in (("neck_1", 0.3), ("neck_2", 0.3), ("skull", 0.4)):
        turn_by(bone, Quaternion().slerp(q, part))


def feet():
    """Where each foot is and how it is turned, to hold it there after the body moves."""
    out = {}
    for side in SIDES:
        toes = rig.pose.bones[f"toes_{side}"]
        out[side] = (toes.head.copy(), toes.matrix.to_quaternion())
    return out


def plant(side, goal, turn, tip=0.0):
    """Leg IK: the thigh and shank turn so the toes reach `goal`. The metatarsus keeps its slope, tipped forward by `tip`
    degrees, and the toes are turned to `turn`. The knee bends the way it already does."""
    toes, meta = rig.pose.bones[f"toes_{side}"], rig.pose.bones[f"metatarsus_{side}"]
    down = toes.head - meta.head
    down.rotate(Quaternion(X, math.radians(-tip)))
    reach(side, goal, turn, down)


def reach(side, goal, turn, down, pole=None):
    """The leg IK of plant, with the metatarsus given: `down` is from its top to the toes. The knee bends toward `pole`,
    or the way it already does."""
    thigh, shank, meta, toes = (rig.pose.bones[f"{b}_{side}"] for b in ("thigh", "shank", "metatarsus", "toes"))
    ankle = goal - down
    hip, knee = thigh.head.copy(), shank.head.copy()
    a, b = (knee - hip).length, (meta.head - knee).length
    reach = ankle - hip
    d = min(a + b - 1e-4, max(abs(a - b) + 1e-4, reach.length))
    u = reach.normalized()
    x = (a * a + d * d - b * b) / (2 * d)
    out = knee - hip if pole is None else pole
    out = (out - u * out.dot(u)).normalized()
    turn_by(thigh.name, (knee - hip).rotation_difference(u * x + out * math.sqrt(max(0.0, a * a - x * x))))
    turn_by(shank.name, (meta.head - shank.head).rotation_difference(ankle - shank.head))
    turn_by(meta.name, (toes.head - meta.head).rotation_difference(down))
    turn_by(toes.name, turn @ toes.matrix.to_quaternion().inverted())


def track(tick, keys):
    """The value at `tick` along keys of (tick, value, ease). Each ease shapes the way into its key."""
    if tick <= keys[0][0]:
        return keys[0][1]
    for (t0, v0, _), (t1, v1, ease) in zip(keys, keys[1:]):
        if tick <= t1:
            u = ease((tick - t0) / (t1 - t0))
            if isinstance(v0, tuple):
                return tuple(a + (b - a) * u for a, b in zip(v0, v1))
            return v0 + (v1 - v0) * u
    return keys[-1][1]


def faster(u):
    """Starts slow and ends at full speed, as a blow does."""
    return u * u


def eased_out(u):
    return 1 - (1 - u) ** 2


# Where the jaw points in the idle, about: turned 34 degrees right, its left side up 9, its tip down 2.
IDLE_AIM = (34.0, 9.0, 2.0)

CHOP = 72
# The overhead chop. It crouches a little with the head low; rears with the head turned right and rolled so the blade
# stands up over it; hangs there; then drives the chest down and dips the head so the blade comes down in front, its
# edge turned down to lead. The rest is the recovery. Ticks, then the jaw's turn: right, left side up, tip down.
CHOP_AIM = [(0, IDLE_AIM, smooth), (12, (46.0, -12.0, 16.0), smooth), (34, (78.0, 80.0, -12.0), smooth),
            (39, (80.0, 84.0, -14.0), smooth), (46, (84.0, -17.5, 38.0), faster), (51, (84.0, -16.0, 42.0), eased_out),
            (72, IDLE_AIM, smooth)]
# The pelvis: lifted and tipped back (negative) as it rears, dropped and tipped forward in the slam.
CHOP_HIPS = [(0, (0.0, 0.0), smooth), (12, (-0.12, 2.0), smooth), (36, (0.08, -6.0), smooth), (40, (0.1, -6.5), smooth),
             (46, (-0.3, 5.0), faster), (51, (-0.34, 5.5), eased_out), (72, (0.0, 0.0), smooth)]
# The chest's dip (rearing is negative) and the tail's dip at each bone (positive lifts it).
CHOP_CHEST = [(0, (0.0, 0.0), smooth), (12, (6.0, 1.0), smooth), (36, (-16.0, -4.0), smooth), (40, (-17.0, -4.5), smooth),
              (46, (14.0, 4.0), faster), (51, (15.0, 4.5), eased_out), (72, (0.0, 0.0), smooth)]


def sword_chop(t):
    tick = t * CHOP
    idle_at(t, CHOP)
    held = feet()
    drop, pitch = track(tick, CHOP_HIPS)
    chest, tail = track(tick, CHOP_CHEST)
    shift((0, 0, drop))
    dip("pelvis", pitch)
    dip("spine", chest * 0.3)
    dip("chest", chest * 0.7)
    for i in range(1, 7):
        dip(f"tail_{i}", tail)
    share = smooth(tick / 4) * smooth((CHOP - tick) / 6)
    aim(*track(tick, CHOP_AIM), share=share)
    for side in SIDES:
        plant(side, *held[side], tip=-40 * min(0.0, drop))


SPIN = 90
# The spin: two hops of half a turn each, to the right. It crouches with the chest and head turned left, so the blade
# points back along its left; leaps and turns half round in the air while the head swings through to the right; lands
# facing back and the head keeps turning; leaps again for the second half; lands facing ahead with the head past the
# front, and turns it back. The tail lags each turn and then whips through.
# The ticks each hop leaves the ground and lands. The body turns only in the air, so the feet don't slide.
SPIN_HOPS = ((31, 46), (52, 67))
SPIN_AIM = [(0, IDLE_AIM, smooth), (26, (-62.0, -8.0, 8.0), smooth), (31, (-64.0, -10.0, 9.0), smooth),
            (46, (0.0, -24.0, 6.0), lambda u: u), (52, (56.0, -24.0, 6.0), lambda u: u),
            (67, (44.0, -24.0, 6.0), lambda u: u), (74, (62.0, -14.0, 4.0), eased_out), (90, IDLE_AIM, smooth)]
SPIN_CHEST = [(0, 0.0, smooth), (26, 14.0, smooth), (31, 15.0, smooth), (46, -6.0, lambda u: u),
              (52, -12.0, lambda u: u), (67, -4.0, lambda u: u), (74, -10.0, eased_out), (90, 0.0, smooth)]
# The pelvis's height (crouched, negative) when the feet are down.
SPIN_CROUCH = [(0, 0.0, smooth), (26, -0.42, smooth), (31, -0.1, faster), (46, -0.1, smooth), (49, -0.34, eased_out),
               (52, -0.12, faster), (67, -0.1, smooth), (71, -0.38, eased_out), (90, 0.0, smooth)]
SPIN_TAIL = [(0, 0.0, smooth), (26, 5.0, smooth), (34, 9.0, smooth), (44, 2.0, smooth), (50, -7.0, smooth),
             (56, 7.0, smooth), (66, 2.0, smooth), (72, -9.0, smooth), (79, 4.0, smooth), (85, -1.5, smooth),
             (90, 0.0, smooth)]
# Metres the pelvis rises at the top of a hop.
HOP = 0.55


def sword_spin(t):
    tick = t * SPIN
    idle_at(t, SPIN)
    held = feet()
    lift, turned = 0.0, 0.0
    for n, (a, b) in enumerate(SPIN_HOPS):
        if a < tick < b:
            u = (tick - a) / (b - a)
            lift = 4 * u * (1 - u)
            turned = 180 * n + 180 * (u - math.sin(TAU * u) / TAU * 0.4)
        elif tick >= b:
            turned = 180 * (n + 1)
    shift((0, 0, track(tick, SPIN_CROUCH) + HOP * lift))
    chest = track(tick, SPIN_CHEST)
    swing("spine", chest * 0.4)
    swing("chest", chest * 0.6)
    for i in range(1, 7):
        swing(f"tail_{i}", track(tick - 1.2 * i, SPIN_TAIL))
        dip(f"tail_{i}", 2.5 * lift)
    share = smooth(tick / 4) * smooth((SPIN - tick) / 6)
    aim(*track(tick, SPIN_AIM), share=share)
    for side in SIDES:
        goal, turn = held[side]
        plant(side, goal + Vector((0, 0, (HOP + 0.35) * lift)), turn, tip=-40 * min(0.0, track(tick, SPIN_CROUCH)))
    swing("pelvis", -turned)


# Sword play (planning/workstreams/greatsword.md, second pass). The timings are in content/creatures/rex-sword.ts.
# Each clip is keyed twice by a sign: `m` is 1 for the clip that starts with the blade out the Rex's left ("_l") and
# -1 for its mirror ("_r"). The keys below are for "_l": a shift, a turn and a lean are to the right, and the near
# foot is the left one. The game moves the sword from one side of the jaws to the other (wieldIn,
# shared/anim/wielded.ts), so a clip that crosses only swings the head back under it.

TRUNK = ("pelvis", "spine", "chest", "neck_1", "neck_2", "skull")
# Ticks each tail bone lags the one before it.
TAIL_LAG = 0.7
_bases = {}
_shut = []


def turn_of(bone):
    """A bone's turn from rest, in the Rex's own axes."""
    pb = rig.pose.bones[bone]
    return pb.matrix.to_3x3().normalized() @ pb.bone.matrix_local.to_3x3().inverted()


def pitch_of(turned):
    """Radians a turn from rest tips a forward-pointing part up."""
    f = turned @ -Y
    return math.atan2(f.z, -f.y)


def sword_base(frame):
    """The idle at `frame` with the trunk, neck and head square: pitched as the idle has them, with no turn or lean to
    a side. So a clip and its mirror differ only by their keys. The jaw is shut as in the idle's first frame. Returns
    where the idle has each foot, to plant it there: its toes, their turn, and the metatarsus from its top to the toes;
    and the hips' turn with the way each knee bends from the line of its hip and ankle, in the hips' own frame."""
    frame = int(round(frame)) % IDLE_FRAMES
    if not _shut:
        start(source(IDLE, 0))
        _shut.append(pitch_of(turn_of("skull").inverted() @ turn_of("jaw")))
    if frame not in _bases:
        start(source(IDLE, frame))
        stance = {}
        for side in SIDES:
            toes, meta = rig.pose.bones[f"toes_{side}"], rig.pose.bones[f"metatarsus_{side}"]
            stance[side] = (toes.head.copy(), toes.matrix.to_quaternion(), toes.head - meta.head)
        shift((-rig.pose.bones["pelvis"].head.x, 0, 0))
        for bone in TRUNK:
            turn_by(bone, (Matrix.Rotation(-pitch_of(turn_of(bone)), 3, "X") @ turn_of(bone).inverted()).to_quaternion())
        shut = turn_of("skull") @ Matrix.Rotation(-_shut[0], 3, "X")
        turn_by("jaw", (shut @ turn_of("jaw").inverted()).to_quaternion())
        stance["pivot"] = rig.pose.bones["pelvis"].head.copy()
        stance["hips"] = rig.pose.bones["pelvis"].matrix.to_3x3().normalized()
        for side in SIDES:
            thigh, shank, meta = (rig.pose.bones[f"{b}_{side}"] for b in ("thigh", "shank", "metatarsus"))
            along, bent = (meta.head - thigh.head).normalized(), shank.head - thigh.head
            stance["knee", side] = stance["hips"].inverted() @ (bent - along * bent.dot(along)).normalized()
        _bases[frame] = ({pb.name: (pb.location.copy(), pb.rotation_quaternion.copy()) for pb in rig.pose.bones}, stance)
    pose, stance = _bases[frame]
    start(pose)
    return stance


def step(side, stance, m, right=0.0, ahead=0.0, lift=0.0, tip=0.0, around=0.0, turned=0.0):
    """Puts a foot `right` and `ahead` of where the idle has it and `lift` over the ground, its heel raised `tip`
    degrees, then carries it `around` degrees to the right about the hips, turned with them, and turns it `turned`
    degrees more on its ball. The knee bends midway between the way the hips face and the way the foot does."""
    goal, turn, down = stance[side]
    spin = Matrix.Rotation(math.radians(-m * around), 3, "Z")
    faced = Matrix.Rotation(math.radians(-m * (around + turned)), 3, "Z")
    pivot = Vector((stance["pivot"].x, stance["pivot"].y, 0))
    down = faced @ down
    down.rotate(Quaternion(faced @ X, math.radians(tip)))
    knee = stance["knee", side]
    pole = rig.pose.bones["pelvis"].matrix.to_3x3().normalized() @ knee + faced @ (stance["hips"] @ knee)
    reach(side, spin @ (goal + Vector((-m * right, -ahead, 0)) - pivot) + pivot + Vector((0, 0, lift)), faced.to_quaternion() @ turn, down, pole)


def at(tick, keys):
    """A track's value on a tick. A track is keys as `track` takes them, a function of the tick, or one value throughout."""
    if isinstance(keys, (int, float, tuple)):
        return keys
    return keys(tick) if callable(keys) else track(tick, keys)


# A track a clip does not key stays at this.
UNKEYED = {"neck": 0.0, "jaw": 0.0, "near": (0.0, 0.0, 0.0, 0.0, 0.0), "far": (0.0, 0.0, 0.0, 0.0, 0.0)}


def wield(tick, m, k, base=0):
    """Poses tick `tick` of a sword clip from its tracks `k`:
    hips: metres right, ahead and up, then degrees pitched down, turned right and leaned right;
    chest: degrees pitched down, turned right and leaned right, shared by the spine and chest;
    tail: degrees each bone swings its tip right and lifts it, each bone a little after the one before;
    neck: degrees the base of the neck is raised before the head is aimed;
    jaw: degrees the jaws open; aim: the jaw's turn as jaw_frame takes it;
    near, far: each foot as step takes it.
    `base` is the idle's frame at the clip's start."""
    stance = sword_base(tick + base)
    right, ahead, up, pitch, yaw, lean = at(tick, k["hips"])
    shift((-m * right, -ahead, up))
    dip("pelvis", pitch)
    roll("pelvis", -m * lean)
    pitch, turned, lean = at(tick, k["chest"])
    for bone, share in (("spine", 0.35), ("chest", 0.65)):
        dip(bone, pitch * share)
        roll(bone, -m * lean * share)
        swing(bone, -m * turned * share)
    for i in range(1, 7):
        to_right, lift = at(tick - TAIL_LAG * i, k["tail"])
        swing(f"tail_{i}", m * to_right)
        dip(f"tail_{i}", lift)
    dip("neck_1", -at(tick, k.get("neck", UNKEYED["neck"])))
    # The hips turn last, about the upright through them, and carry all the rest round.
    swing("pelvis", -m * yaw)
    turn("jaw", rig.pose.bones["jaw"].matrix.to_3x3() @ X, at(tick, k.get("jaw", UNKEYED["jaw"])))
    right, up, down = at(tick, k["aim"])
    aim(m * right, m * up, down)
    for foot, side in (("near", "l" if m > 0 else "r"), ("far", "r" if m > 0 else "l")):
        step(side, stance, m, *at(tick, k.get(foot, UNKEYED[foot])))


# Which values of each track change sign in the mirror.
FLIP = {"hips": (-1, 1, 1, 1, -1, -1), "chest": (1, -1, -1), "tail": (-1, 1), "aim": (-1, -1, 1), "near": (-1, 1, 1, 1, -1, -1),
        "far": (-1, 1, 1, 1, -1, -1)}


def carried(prev, join, keys):
    """The tracks of a clip that starts in the mirror of the pose a clip with tracks `prev` has on tick `join`, and
    goes on by `keys`, which start after tick 0. The near and far feet change places."""
    out = {}
    for name in set(prev) | set(keys) | set(UNKEYED):
        before = prev.get({"near": "far", "far": "near"}.get(name, name), UNKEYED.get(name))
        flip = FLIP.get(name)

        def was(tick, before=before, flip=flip):
            v = at(tick + join, before)
            return tuple(a * s for a, s in zip(v, flip)) if flip else v

        def track_on(tick, was=was, rest=[(0, was(0), smooth)] + keys.get(name, [])):
            return was(tick) if tick <= 0 else track(tick, rest)

        out[name] = track_on
    return out


def linear(u):
    return u


# The idle's aim for the blade out the other side.
OTHER_AIM = (-IDLE_AIM[0], -IDLE_AIM[1], IDLE_AIM[2])
REST6, REST3, REST2 = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (0.0, 0.0)
FOOT = (0.0, 0.0, 0.0, 0.0, 0.0)


def sword_idle(tick, m):
    """The idle with the sword: the weight sways from foot to foot once a loop, the tail after it, and the head drifts."""
    phase = TAU * tick / IDLE_FRAMES
    sway, drift = math.sin(phase), math.sin(2 * phase)
    wield(tick, m, {"hips": (0.035 * sway, 0.0, 0.0, 0.0, 0.8 * sway, 0.6 * sway), "chest": (0.0, -0.8 * sway, 0.4 * sway),
                    "tail": lambda t: (2.0 * math.sin(TAU * t / IDLE_FRAMES), 0.0),
                    "aim": (IDLE_AIM[0] + 1.5 * drift, IDLE_AIM[1] + 0.8 * sway, IDLE_AIM[2] + 0.6 * drift)})


# The first slice: a diagonal cut from high on the near side to low on the far side. It coils with the blade raised out
# the near side and the chest wound back; whips the head across as the hips turn and the far foot steps through; and
# holds low. Then the head swings back under the sword as it turns over, and the body settles.
SLICE_1 = {
    "aim": [(0, IDLE_AIM, smooth), (3, (24.0, 13.0, 4.0), smooth), (6.5, (-12.0, 38.0, -6.0), smooth),
            (12, (108.0, -16.0, 20.0), smooth), (14, (110.0, -17.0, 20.0), eased_out), (16, (110.0, -17.0, 20.0), smooth),
            (22, OTHER_AIM, smooth)],
    "hips": [(0, REST6, smooth), (3, (-0.1, -0.05, -0.04, 0, -3, 0), smooth), (7, (-0.3, -0.3, -0.1, -4, -14, -4), smooth),
             (12, (0.3, 0.68, -0.24, 4, 24, 4), smooth), (14, (0.32, 0.71, -0.26, 4.5, 25, 4), eased_out),
             (16, (0.32, 0.71, -0.26, 4.5, 25, 4), smooth), (22, (0.14, 0.4, -0.18, 3, 8, 1), smooth), (39, REST6, smooth)],
    "chest": [(0, REST3, smooth), (7, (-7, -16, -6), smooth), (12, (3, 26, 6), smooth), (14, (3.5, 27, 6), eased_out),
              (16, (3.5, 27, 6), smooth), (22, (3, -6, 0), smooth), (39, REST3, smooth)],
    "tail": [(0, REST2, smooth), (7, (4, 1), smooth), (11, (9, 3), smooth), (16, (-10, 5), smooth), (22, (3, 1), smooth),
             (28, (-1.5, 0), smooth), (39, REST2, smooth)],
    "neck": [(7, 4, smooth), (12, 6, smooth), (16, 6, smooth), (22, 0, smooth)],
    "jaw": [(15, 0, smooth), (18, 22, smooth), (20, 22, smooth), (22, 0, smooth)],
    "far": [(7, FOOT, smooth), (9, (0.15, 0.4, 0.35, 10, 0), smooth), (11, (0.3, 0.8, 0, 0, 0), faster),
            (24, (0.3, 0.8, 0, 0, 0), smooth), (28, (0.15, 0.4, 0.3, 8, 0), smooth), (32, FOOT, smooth)],
    "near": [(7, FOOT, smooth), (12, (0, 0, 0, 32, 0), smooth), (22, FOOT, smooth)],
}


def sword_slice_1(tick, m):
    wield(tick, m, SLICE_1)


# The back cut. It starts where the first slice is on its join tick, the blade just caught out the other side. A short
# coil, then a shallower and faster cut at chest height as the far foot passes the near one.
SLICE_2 = carried(SLICE_1, 22, {
    "aim": [(3.5, (6.0, 16.0, -6.0), smooth), (8, (114.0, -9.0, 14.0), smooth), (10, (116.0, -10.0, 14.0), eased_out),
            (11, (116.0, -10.0, 14.0), smooth), (17, OTHER_AIM, smooth)],
    "hips": [(4, (-0.25, 0.3, -0.2, 0, -14, -3), smooth), (8, (0.2, 0.95, -0.3, 5, 24, 3), smooth),
             (10, (0.21, 0.98, -0.31, 5, 25, 3), eased_out), (18, (0.1, 0.7, -0.2, 3, 8, 1), smooth), (35, REST6, smooth)],
    "chest": [(4, (-4, -12, -4), smooth), (8, (6, 28, 6), smooth), (10, (6, 29, 6), eased_out), (18, (3, -4, 0), smooth),
              (35, REST3, smooth)],
    "tail": [(4, (3, 1), smooth), (7, (8, 3), smooth), (12, (-9, 4), smooth), (18, (3, 1), smooth), (24, (-1, 0), smooth),
             (35, REST2, smooth)],
    "jaw": [(10, 0, smooth), (13, 22, smooth), (15, 22, smooth), (17, 0, smooth)],
    "far": [(4, (0, 0, 0, 12, 0), smooth), (6, (0.15, 0.7, 0.3, 10, 0), smooth), (8, (0.3, 1.3, 0, 0, 0), faster),
            (26, (0.3, 1.3, 0, 0, 0), smooth), (30, (0.15, 0.6, 0.3, 8, 0), smooth), (34, FOOT, smooth)],
    "near": [(4, (-0.3, 0.8, 0, 0, 0), smooth), (8, (-0.3, 0.8, 0, 16, 0), smooth), (18, (-0.3, 0.8, 0, 0, 0), smooth),
             (22, (-0.15, 0.4, 0.3, 8, 0), smooth), (26, FOOT, smooth)],
})


def sword_slice_2(tick, m):
    wield(tick, m, SLICE_2, base=22)


# The finisher. It starts where the back cut is on its join tick. It rears with its feet wide and the blade standing over
# it, hangs there a beat, then drops and lunges: the blade comes down and across into the ground as the far foot stamps.
# It holds with the tip in the ground, wrenches it free as the sword turns over, and rises slowly.
FINISH = carried(SLICE_2, 18, {
    "aim": [(5, (30.0, 40.0, 10.0), smooth), (11, (14.0, 80.0, 20.0), smooth), (14, (15.0, 83.0, 22.0), smooth),
            (20, (96.0, -10.0, 40.0), faster), (22, (97.0, -10.5, 41.0), eased_out), (27, (97.0, -10.5, 41.0), smooth),
            (34, OTHER_AIM, smooth)],
    "hips": [(5, (-0.1, 0.5, 0.0, -4, -6, -1), smooth), (11, (-0.1, 0.35, 0.16, -11, -4, 0), smooth),
             (15, (-0.1, 0.3, 0.19, -12, -4, 0), smooth), (20, (0.15, 1.0, -0.38, 8, 14, 2), faster),
             (22, (0.15, 1.03, -0.41, 8.5, 14, 2), eased_out), (27, (0.15, 1.03, -0.41, 8.5, 14, 2), smooth),
             (34, (0.1, 0.8, -0.3, 5, 5, 0), smooth), (55, REST6, smooth)],
    "chest": [(5, (-6, 0, 0), smooth), (11, (-16, -4, 0), smooth), (15, (-18, -4, 0), smooth), (20, (14, 16, 4), faster),
              (22, (15, 16, 4), eased_out), (27, (15, 16, 4), smooth), (34, (6, -2, 0), smooth), (55, REST3, smooth)],
    "tail": [(5, (0, -2), smooth), (12, (2, -5), smooth), (21, (-6, 6), smooth), (26, (2, 3), smooth), (55, REST2, smooth)],
    "neck": [(11, 6, smooth), (15, 8, smooth), (20, 0, smooth)],
    "jaw": [(27, 0, smooth), (30, 22, smooth), (32, 22, smooth), (34, 0, smooth)],
    "far": [(2, (0.4, 0.8, 0.2, 0, 0), smooth), (5, (0.5, 0.7, 0, 0, 0), smooth), (15, (0.5, 0.7, 0, 0, 0), smooth),
            (17, (0.5, 1.0, 0.45, 0, 0), smooth), (18, (0.5, 1.3, 0, 0, 0), faster), (37, (0.5, 1.3, 0, 0, 0), smooth),
            (41, (0.25, 0.65, 0.3, 8, 0), smooth), (45, FOOT, smooth)],
    "near": [(5, (-0.3, 1.3, 0, 0, 0), smooth), (7, (-0.4, 1.1, 0.2, 0, 0), smooth), (9, (-0.5, 0.9, 0, 0, 0), smooth),
             (20, (-0.5, 0.9, 0, 18, 0), smooth), (45, (-0.5, 0.9, 0, 0, 0), smooth), (49, (-0.25, 0.45, 0.3, 8, 0), smooth),
             (53, FOOT, smooth)],
})


def sword_finish(tick, m):
    wield(tick, m, FINISH, base=40)


# The wind-up for the sweep. The far foot goes back and the hips sink; the chest twists away so the blade lies back
# and low out the near side; the tail curls round against it.
WOUND_HIPS, WOUND_CHEST, WOUND_AIM, WOUND_TAIL = (-0.1, -0.26, -0.36, 2, -17, -3), (3, -30, -4), (-22.0, -5.0, 6.0), (6, 2)
WOUND_FAR = (0.1, -0.6, 0, 0, 0)
WIND = {
    "aim": [(0, IDLE_AIM, smooth), (5, (30.0, 6.0, 3.0), smooth), (13, (-20.0, -4.0, 6.0), smooth), (17, WOUND_AIM, smooth)],
    "hips": [(0, REST6, smooth), (5, (0, -0.15, -0.2, 0, -4, 0), smooth), (13, (-0.1, -0.25, -0.34, 2, -16, -3), smooth),
             (17, WOUND_HIPS, smooth)],
    "chest": [(0, REST3, smooth), (5, (0, -4, 0), smooth), (13, (3, -28, -4), smooth), (17, WOUND_CHEST, smooth)],
    "tail": [(0, REST2, smooth), (5, (1, 0), smooth), (13, (5, 2), smooth), (17, WOUND_TAIL, smooth)],
    "far": [(0, FOOT, smooth), (2, (0, -0.3, 0.25, 6, 0), smooth), (5, WOUND_FAR, smooth)],
}


def sword_wind(tick, m):
    wield(tick, m, WIND)


def sword_wound(tick, m):
    """The coiled pose, held: it breathes once a turn and trembles five times a second."""
    breath, tremble = math.sin(TAU * tick / 30), math.sin(TAU * tick / 6)
    hips, chest, aimed = list(WOUND_HIPS), list(WOUND_CHEST), list(WOUND_AIM)
    hips[2] += 0.02 * breath
    chest[0] += 0.8 * breath
    chest[1] += 0.5 * tremble
    aimed[0] += 0.4 * tremble
    wield(tick, m, {"hips": [(0, tuple(hips), smooth)], "chest": [(0, tuple(chest), smooth)], "aim": [(0, tuple(aimed), smooth)],
                    "tail": [(0, WOUND_TAIL, smooth)], "far": [(0, WOUND_FAR, smooth)]}, base=17 - tick)


# The sweep. It drives off the back foot and turns a whole round to the right on two pivot steps, the blade level out
# ahead of the turn. Then the body brakes facing front, and the head and chest carry the blade across the front once
# more. It holds wide and low, the sword turns over, and it settles.
# Degrees the body has turned: 20 a tick from tick 4 to 20.
SWEEP_TURN = [(0, WOUND_HIPS[4], smooth), (2, -14.0, smooth), (4, 16.0, faster), (20, 336.0, linear), (24, 378.0, eased_out),
              (31, 378.0, smooth), (39, 366.0, smooth), (53, 360.0, smooth)]
# Degrees the jaw is turned right of the body.
SWEEP_HEAD = [(0, WOUND_AIM[0] - WOUND_HIPS[4], smooth), (4, 50.0, smooth), (8, 68.0, smooth), (21, 68.0, smooth),
              (28, 90.0, smooth), (30, 92.0, eased_out), (32, 92.0, smooth), (39, OTHER_AIM[0] - 366.0 + 360.0, smooth),
              (53, OTHER_AIM[0], smooth)]
SWEEP_ROLL = [(0, (WOUND_AIM[1], WOUND_AIM[2]), smooth), (4, (0.0, -10.0), smooth), (21, (0.0, -10.0), smooth),
              (28, (-2.5, -6.0), smooth), (32, (-2.5, -6.0), smooth), (39, (OTHER_AIM[1], OTHER_AIM[2]), smooth)]
SWEEP = {
    "aim": lambda tick: (track(tick, SWEEP_TURN) + track(tick, SWEEP_HEAD), *track(tick, SWEEP_ROLL)),
    "hips": lambda tick: (*track(tick, [(0, WOUND_HIPS[:4], smooth), (4, (0, 0, -0.42, 7), smooth), (21, (0, 0, -0.42, 7), smooth),
                                         (28, (0.1, 0.45, -0.46, 7), smooth), (31, (0.1, 0.45, -0.46, 7), smooth),
                                         (39, (0.05, 0.2, -0.2, 3), smooth), (53, (0, 0, 0, 0), smooth)]),
                          track(tick, SWEEP_TURN),
                          track(tick, [(0, WOUND_HIPS[5], smooth), (5, 10.0, smooth), (20, 10.0, smooth), (26, 3.0, smooth),
                                       (40, 0.0, smooth)])),
    "chest": [(0, WOUND_CHEST, smooth), (4, (6, 6, 4), smooth), (21, (6, 10, 4), smooth), (28, (7, 24, 6), smooth),
              (31, (7, 24, 6), smooth), (39, (3, -4, 0), smooth), (53, REST3, smooth)],
    "tail": [(0, WOUND_TAIL, smooth), (5, (9, 3), smooth), (21, (8, 3), smooth), (27, (-11, 4), smooth), (33, (4, 2), smooth),
             (40, (-2, 0), smooth), (53, REST2, smooth)],
    "jaw": [(32, 0, smooth), (34, 22, smooth), (37, 22, smooth), (39, 0, smooth)],
    "neck": [(21, 0, smooth), (28, 9, smooth), (32, 9, smooth), (39, 0, smooth)],
    # The near foot plants a step ahead of the turn at tick 7 and sets at 19. The far foot drives, plants at 13 and sets
    # at 25. A planted foot turns on its ball as the body comes round over it: the sixth number.
    "near": [(0, FOOT + (0,), smooth), (3, FOOT + (0,), smooth), (5, (0, 0, 0.45, 10, 70, 0), smooth),
             (7, (0, 0, 0, 0, 140, 0), smooth), (13, (0, 0, 0, 12, 140, 50), smooth), (16, (0, 0, 0.45, 10, 250, 10), smooth),
             (19, (-0.3, 0, 0, 0, 360, 0), smooth), (40, (-0.3, 0, 0, 0, 360, 0), smooth),
             (44, (-0.15, 0, 0.25, 0, 360, 0), smooth), (47, (0, 0, 0, 0, 360, 0), smooth)],
    "far": [(0, WOUND_FAR + (0,), smooth), (3, (0.1, -0.6, 0, 20, 0, 15), smooth), (7, (0.1, -0.6, 0, 28, 0, 60), smooth),
            (10, (0, -0.2, 0.45, 10, 160, 0), smooth), (13, (0, 0, 0, 0, 260, 0), smooth), (20, (0, 0, 0, 12, 260, 60), smooth),
            (23, (0.2, 0.25, 0.4, 0, 335, 15), smooth), (25, (0.4, 0.5, 0, 0, 360, 0), smooth),
            (46, (0.4, 0.5, 0, 0, 360, 0), smooth), (49, (0.2, 0.25, 0.25, 0, 360, 0), smooth), (52, (0, 0, 0, 0, 360, 0), smooth)],
}


def sword_sweep(tick, m):
    wield(tick, m, SWEEP, base=17)


# The toss. It dips, flicks the head up and lets go; the sword turns over in the air while the head swings across
# beneath it; it catches the sword blade out the other side and dips under its weight.
TOSS = {
    "aim": [(0, IDLE_AIM, smooth), (6, (38.0, 2.0, 10.0), smooth), (9, (28.0, 24.0, -8.0), faster), (12, (10.0, 10.0, -14.0), smooth),
            (16, (-10.0, -4.0, -12.0), smooth), (22, OTHER_AIM, smooth)],
    "hips": [(0, REST6, smooth), (6, (0, 0, -0.22, 3, 0, 0), smooth), (9, (0, 0.05, 0.1, -3, 0, 0), faster),
             (16, (0, 0, 0.04, -2, 0, 0), smooth), (22, (0, 0, -0.05, 0, 0, 0), smooth), (24, (0, 0, -0.3, 3, 0, 0), eased_out),
             (29, REST6, smooth)],
    "chest": [(0, REST3, smooth), (6, (5, 2, 0), smooth), (9, (-8, 0, 0), faster), (16, (-4, 0, 0), smooth), (22, REST3, smooth),
              (24, (6, 0, 0), eased_out), (29, REST3, smooth)],
    "tail": [(0, REST2, smooth), (6, (0, 3), smooth), (10, (0, -4), smooth), (24, (0, 3), smooth), (29, REST2, smooth)],
    "jaw": [(7, 0, smooth), (9, 25, smooth), (20, 25, smooth), (22, 0, smooth)],
}


def sword_toss(tick, m):
    wield(tick, m, TOSS)


# The guard: bowed and braced, the head tucked to the far side, the blade a level bar across the front with its flat forward.
GUARD_HIPS, GUARD_CHEST, GUARD_AIM, GUARD_NECK = (0.1, 0.0, -0.28, 0, 10, 0), (3, 14, 0), (6.0, 0.0, 62.0), 16.0


def sword_guard(tick, m):
    hips = list(GUARD_HIPS)
    hips[2] += 0.015 * math.sin(TAU * tick / 30)
    wield(tick, m, {"hips": [(0, tuple(hips), smooth)], "chest": [(0, GUARD_CHEST, smooth)], "aim": [(0, GUARD_AIM, smooth)],
                    "tail": [(0, (0, 2), smooth)], "neck": GUARD_NECK}, base=-tick)


# The parry: from the guard, a sharp flick of the bar up and out, held, then back to the guard.
PARRY = {
    "aim": [(0, GUARD_AIM, smooth), (2, (0.0, 8.0, 46.0), eased_out), (6, (0.0, 8.0, 46.0), smooth), (19, GUARD_AIM, smooth)],
    "hips": [(0, GUARD_HIPS, smooth), (2, (0.1, 0.45, -0.12, -2, 10, 0), eased_out), (6, (0.1, 0.45, -0.12, -2, 10, 0), smooth),
             (19, GUARD_HIPS, smooth)],
    "chest": [(0, GUARD_CHEST, smooth), (2, (-4, 14, 0), eased_out), (6, (-4, 14, 0), smooth), (19, GUARD_CHEST, smooth)],
    "tail": [(0, (0, 2), smooth), (3, (0, 6), smooth), (8, (0, 0), smooth), (19, (0, 2), smooth)],
    "neck": [(0, GUARD_NECK, smooth), (2, 24.0, eased_out), (6, 24.0, smooth), (19, GUARD_NECK, smooth)],
}


def sword_parry(tick, m):
    wield(tick, m, PARRY, base=-tick)


# The recoil from a clash: the blade is knocked back the way it came, the Rex takes a step back and recovers.
RECOIL = {
    "aim": [(0, (80.0, -6.0, 20.0), smooth), (3, (4.0, 28.0, 2.0), eased_out), (7, (12.0, 20.0, 4.0), smooth), (19, IDLE_AIM, smooth)],
    "hips": [(0, (0.15, 0.4, -0.3, 5, 12, 2), smooth), (3, (-0.2, -0.3, -0.05, -6, -8, -3), eased_out),
             (8, (-0.15, -0.35, -0.15, -2, -5, 0), smooth), (19, REST6, smooth)],
    "chest": [(0, (6, 18, 0), smooth), (3, (-10, -14, 0), eased_out), (8, (-3, -6, 0), smooth), (19, REST3, smooth)],
    "tail": [(0, REST2, smooth), (3, (-4, 4), smooth), (8, (3, -2), smooth), (19, REST2, smooth)],
    "far": [(0, FOOT, smooth), (2, (0, -0.25, 0.25, 0, 0), smooth), (5, (0, -0.5, 0, 0, 0), smooth), (12, (0, -0.5, 0, 0, 0), smooth),
            (15, (0, -0.25, 0.2, 0, 0), smooth), (18, FOOT, smooth)],
}


def sword_recoil(tick, m):
    wield(tick, m, RECOIL)


# The stagger: the head is thrown back and aside, the near foot slips and plants again, and the Rex hangs low and off
# balance before it recovers. The rules play its first 30 ticks for a reel, and hold its low pose for a throw.
STAGGER = {
    "aim": [(0, IDLE_AIM, smooth), (3, (-6.0, 34.0, -18.0), eased_out), (9, (10.0, 26.0, -8.0), smooth),
            (15, (52.0, -9.0, 18.0), smooth), (22, (58.0, -10.0, 20.0), smooth), (30, (50.0, -8.0, 16.0), smooth),
            (44, IDLE_AIM, smooth)],
    "hips": [(0, REST6, smooth), (3, (0.25, -0.45, 0.05, -10, 8, 6), eased_out), (9, (0.3, -0.6, -0.15, -4, 10, 8), smooth),
             (15, (0.2, -0.3, -0.5, 8, 6, 4), smooth), (22, (0.15, -0.25, -0.55, 10, 4, -3), smooth),
             (30, (0.1, -0.2, -0.45, 8, 2, 2), smooth), (44, REST6, smooth)],
    "chest": [(0, REST3, smooth), (3, (-14, 6, 4), eased_out), (9, (-6, 8, 6), smooth), (15, (12, 6, 3), smooth),
              (22, (14, 2, -3), smooth), (30, (10, 0, 2), smooth), (44, REST3, smooth)],
    "tail": [(0, REST2, smooth), (3, (6, -6), smooth), (9, (-8, 4), smooth), (15, (5, 6), smooth), (22, (-4, 3), smooth),
             (30, (2, 2), smooth), (44, REST2, smooth)],
    "near": [(4, FOOT, smooth), (7, (-0.5, -0.5, 0.04, 25, 0), smooth), (10, (-0.4, -0.7, 0.3, 0, 0), smooth),
             (14, (-0.25, -0.45, 0, 0, 0), smooth), (34, (-0.25, -0.45, 0, 0, 0), smooth), (38, (-0.12, -0.2, 0.25, 0, 0), smooth),
             (42, FOOT, smooth)],
}


def sword_stagger(tick, m):
    wield(tick, m, STAGGER)


def sided(name, last, pose, loop=False):
    """Lists a sword clip for both sides. `pose` takes the tick and the sign."""
    for side, m in (("l", 1), ("r", -1)):
        (LOOPS if loop else SINGLES)[f"{name}_{side}"] = (last, lambda t, m=m: pose(t * last, m))


# Clips whose body rests on the ground: lowered after they are written until the skin meets it.
GROUNDED = {"torpor_in", "torpor_idle", "torpor_eat", "torpor_out", "death"}
LOOPS = {"swim": (38, lambda t: swim(t, False)), "swim_idle": (72, lambda t: swim(t, True)), "fall": (40, fall),
         "torpor_idle": (78, torpor_idle)}
SINGLES = {"idle_look": (81, idle_look), "idle_scent": (88, idle_scent), "startled": (36, startled),
           "turn": (36, turn_in_place), "torpor_in": (58, torpor_in), "torpor_eat": (38, torpor_eat),
           "torpor_out": (72, torpor_out), "death": (66, death),
           "sword_hold": (2, sword_hold), "sword_chop": (CHOP, sword_chop), "sword_spin": (SPIN, sword_spin)}
# Each sword clip's last tick: one less than its frames in content/creatures/rex-sword.ts. A loop is listed by its frames.
sided("sword_idle", IDLE_FRAMES, sword_idle, loop=True)
sided("sword_slice_1", 39, sword_slice_1)
sided("sword_slice_2", 35, sword_slice_2)
sided("sword_finish", 55, sword_finish)
sided("sword_wind", 17, sword_wind)
sided("sword_wound", 30, sword_wound, loop=True)
sided("sword_sweep", 53, sword_sweep)
sided("sword_toss", 29, sword_toss)
sided("sword_guard", 30, sword_guard, loop=True)
sided("sword_parry", 19, sword_parry)
sided("sword_recoil", 19, sword_recoil)
sided("sword_stagger", 44, sword_stagger)


def build():
    assert rig.matrix_world == Matrix.Identity(4) and body.matrix_world == Matrix.Identity(4), "the Rex must stand at the origin"
    rig.animation_data_create()
    rig.animation_data.action = None
    for name, (frames, pose) in {**LOOPS, **SINGLES}.items():
        writer = Writer(rig, name)
        last = {}
        for f in range(frames + 1):
            pose(f / frames)
            # A turn past half round flips its quaternion's sign; keep each on the side of the one before.
            for pb in rig.pose.bones:
                q = pb.rotation_quaternion
                if pb.name in last and q.dot(last[pb.name]) < 0:
                    pb.rotation_quaternion = -q
                last[pb.name] = pb.rotation_quaternion.copy()
            writer.key(f)
        action = writer.done(frames)
        if name in GROUNDED:
            ground(action, frames)
        print(f"rex: clip {name}, {frames} ticks")
    land = copy(bpy.data.actions["_jump"], "land")
    cut(land, 57, 93, 24)
    print("rex: clip land from the end of Jump, 24 ticks")
    for action in list(bpy.data.actions):
        if action.name.startswith("_"):
            bpy.data.actions.remove(action)
    for pb in rig.pose.bones:
        pb.location, pb.rotation_quaternion = (0, 0, 0), (1, 0, 0, 0)
    update()


if __name__ == "__main__":
    build()
