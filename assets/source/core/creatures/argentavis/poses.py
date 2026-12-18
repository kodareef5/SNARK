"""Posing the Argentavis in the body's own frame (+x its left, -y forward, +z up).

A pose is a turn for each bone about its own joint, written in that frame, a shift, and a size. A bone the pose does not
name turns with its parent. A size multiplies the bone and all below it, as the game's joint scale does; a shift is
where the joint moves to in metres, whatever the sizes above it. `apply` turns that into Blender's pose channels. The wing's fold is written as frames: where
each bone of the folded wing points and which way its upper face looks.
"""

import math

from mathutils import Matrix, Quaternion, Vector

from rig import FEATHERS, all_bones

BONES = all_bones()
PARENT = {name: parent for name, parent, *_ in BONES}
HEAD = {name: Vector(head) for name, _, head, _ in BONES}
TAIL = {name: Vector(tail) for name, _, _, tail in BONES}
IDENTITY = Quaternion()
SIDES = (('l', 1), ('r', -1))


def turn(axis, degrees):
    return Quaternion(Vector(axis).normalized(), math.radians(degrees))


def mirror(q):
    """The same turn on the other side of the body."""
    return Quaternion((q.w, q.x, -q.y, -q.z))


def basis(direction, up):
    d = Vector(direction).normalized()
    u = (Vector(up) - d * d.dot(Vector(up))).normalized()
    return Matrix((d, u, d.cross(u))).transposed()


def aim(name, direction, up, rest_up=(0, 0, 1)):
    """The turn that points `name` along `direction` with its rest upper face looking along `up`."""
    rest = basis(TAIL[name] - HEAD[name], rest_up)
    return (basis(direction, up) @ rest.transposed()).to_quaternion()


def arc(a, b, t):
    """Slerp that keeps the way the signs of `a` and `b` give: mathutils' own takes the short way, which flips."""
    dot = max(-1., min(1., sum(x * y for x, y in zip(a, b))))
    angle = math.acos(dot)
    if math.sin(angle) < 1e-6:
        return a.copy()
    wa, wb = math.sin((1 - t) * angle) / math.sin(angle), math.sin(t * angle) / math.sin(angle)
    return Quaternion([wa * x + wb * y for x, y in zip(a, b)]).normalized()


def lerp(a, b, t):
    return a.slerp(b, t) if isinstance(a, Quaternion) else a + (b - a) * t


class Pose:
    """Turns by bone in the body's frame, shifts in metres, and the body's own shift."""

    def __init__(self):
        self.turns, self.shifts, self.sizes = {}, {}, {}

    def set(self, name, q):
        self.turns[name] = q
        return self

    def both(self, base, q):
        """`q` on the left bone and its mirror on the right."""
        self.turns[f'{base}_l'] = q
        self.turns[f'{base}_r'] = mirror(q)
        return self

    def both_shift(self, base, offset):
        self.shifts[f'{base}_l'] = Vector(offset)
        self.shifts[f'{base}_r'] = Vector(offset) * Vector((-1, 1, 1))
        return self

    def shift(self, name, offset):
        self.shifts[name] = Vector(offset)
        return self

    def both_size(self, base, size):
        self.sizes[f'{base}_l'] = self.sizes[f'{base}_r'] = size
        return self

    def stretch(self):
        """Each bone's whole size: its own times its parent's."""
        out = {}
        for name, parent, *_ in BONES:
            out[name] = self.sizes.get(name, 1.) * (out[parent] if parent else 1.)
        return out

    def world(self):
        """Each bone's whole turn, its parent's where the pose leaves it out."""
        out = {}
        for name, parent, *_ in BONES:
            out[name] = self.turns.get(name, out[parent] if parent else IDENTITY)
        return out

    def blend(self, other, t):
        """The pose t of the way to `other`, each bone eased against its parent as a joint turns.

        Eased against the body instead, a feather's two turns lie near opposite when the arm is raised, and the short
        way between them flips from frame to frame. Against its parent they are nearly fixed, and each joint takes the
        way it would turn from rest."""
        a, b = self.world(), other.world()
        out = Pose()
        for name, parent, *_ in BONES:
            pa, pb = (a[parent], b[parent]) if parent else (IDENTITY, IDENTITY)
            ra, rb = pa.inverted() @ a[name], pb.inverted() @ b[name]
            above = out.turns[parent] if parent else IDENTITY
            # Each joint folds the way it would from the straight wing at rest: decided once, so it never flips.
            ra, rb = (ra if ra.w >= 0 else -ra), (rb if rb.w >= 0 else -rb)
            out.turns[name] = above @ arc(ra, rb, t)
            if name in self.sizes or name in other.sizes:
                out.sizes[name] = lerp(self.sizes.get(name, 1.), other.sizes.get(name, 1.), t)
            if name in self.shifts or name in other.shifts:
                sa = pa.inverted() @ self.shifts.get(name, Vector())
                sb = pb.inverted() @ other.shifts.get(name, Vector())
                out.shifts[name] = above @ lerp(sa, sb, t)
        return out


def channels(arm, pose):
    """Each bone's rotation, location and scale channels for `pose`, in its own frame. Blender's location is in the
    parent's sized frame, as the game's joint offset is."""
    world, stretch = pose.world(), pose.stretch()
    out = {}
    for name, parent, *_ in BONES:
        rest = arm.data.bones[name].matrix_local.to_quaternion()
        above = world[parent] if parent else IDENTITY
        sized = stretch[parent] if parent else 1.
        out[name] = (rest.inverted() @ above.inverted() @ world[name] @ rest,
                     rest.inverted() @ (above.inverted() @ pose.shifts.get(name, Vector())) / sized,
                     pose.sizes.get(name, 1.))
    return out


def key(arm, values, frame=None):
    for name, (rotation, location, size) in values.items():
        pb = arm.pose.bones[name]
        pb.rotation_quaternion, pb.location, pb.scale = rotation, location, (size, size, size)
        if frame is not None:
            pb.keyframe_insert('rotation_quaternion', frame=frame)
            pb.keyframe_insert('location', frame=frame)
            pb.keyframe_insert('scale', frame=frame)


def apply(arm, pose, frame=None):
    """Set the armature's channels to `pose` and key them at `frame` when given."""
    key(arm, channels(arm, pose), frame)


def apply_layer(arm, pose, base, bones, frame):
    """Key `pose` as the game lays a layer clip over another: each of `bones` turned from its turn in `base`, in its
    own frame, and every other bone at rest, so it leaves alone what the clip beneath does with them."""
    over, under = channels(arm, pose), channels(arm, base)
    key(arm, {n: ((under[n][0].inverted() @ over[n][0], over[n][1] - under[n][1], over[n][2] / under[n][2]) if n in bones
                  else (IDENTITY.copy(), Vector(), 1.)) for n in over}, frame)


def ease(t):
    t = min(max(t, 0.), 1.)
    return t * t * (3 - 2 * t)


# The folded wing, the left one, as frames in the body's frame, as a perched eagle holds it: the arm lies back along
# the body's side, the forearm forward along it at the top of the folded wing, the hand back again. Its upper face
# looks out. The secondaries hang back and down along the flank under the coverts, the primaries lie back over the
# rump, each a little apart from the next, the inner ones outermost.
FOLD_UP = Vector((.95, 0, .3))
FOLD = {
    'humerus': ((.08, .97, -.1), FOLD_UP),
    'forearm': ((0, -1, .07), FOLD_UP),
    'hand': ((-.06, 1, -.04), FOLD_UP),
}
# Folded, the arm's skin draws in, each bone by its own share of its parent's size: a folded wing's coverts and skin
# slide together, which a skin over three bones folded in a Z cannot do.
FOLD_SIZE = {'humerus': .38, 'forearm': .9, 'hand': .9}
# Folded, the left wing's flight feathers root under the coverts, along a line from the first to the last of each
# kind, and point back: the secondaries down the flank, the primaries over the rump.
SECONDARY_ROOTS = (Vector((.45, -.12, 1.17)), Vector((.49, -.58, 1.13)))
PRIMARY_ROOTS = (Vector((.44, -.42, 1.21)), Vector((.40, -.12, 1.23)))
SECONDARY_UP = Vector((.92, 0, .38))
PRIMARY_UP = Vector((.6, 0, .8))
LAYER = .0045


def fold_order():
    """The left wing's flight feathers, innermost (nearest the body) first when folded."""
    names = [f['name'] for f in FEATHERS if f['name'].endswith('_l')]
    return [n for n in names if n.startswith('pri')][::-1] + [n for n in names if n.startswith('sec')][::-1]


def heads(pose):
    """Where each bone's joint is in `pose`."""
    world, stretch = pose.world(), pose.stretch()
    out = {}
    for name, parent, *_ in BONES:
        shift = pose.shifts.get(name, Vector())
        if parent is None:
            out[name] = HEAD[name] + shift
        else:
            out[name] = out[parent] + world[parent] @ ((HEAD[name] - HEAD[parent]) * stretch[parent]) + shift
    return out


def folded(pose=None):
    """Both wings folded against the body."""
    pose = pose or Pose()
    for base, (d, up) in FOLD.items():
        pose.both(base, aim(f'{base}_l', d, up))
        pose.both_size(base, FOLD_SIZE[base])
    stretch = pose.stretch()
    # Each feather keeps its length: its own size undoes the arm's.
    for name in fold_order():
        pose.both_size(name[:-2], 1 / stretch[PARENT[name]])
    at = heads(pose)
    world = pose.world()
    for name in fold_order():
        base = name[:-2]
        i = int(base[-2:])
        # Each kind stacks on its own, the inner feathers outermost.
        k = (10 if base.startswith('pri') else 12) - i
        if base.startswith('pri'):
            root = PRIMARY_ROOTS[0].lerp(PRIMARY_ROOTS[1], (i - 1) / 9)
            d, up = Vector((-.22 + .01 * (i - 5), 1, -.1 - .01 * (i - 5))), PRIMARY_UP
        else:
            root = SECONDARY_ROOTS[0].lerp(SECONDARY_ROOTS[1], (i - 1) / 11)
            d, up = Vector((-.22, 1, -.42 + .025 * (i - 1))), SECONDARY_UP
        root = root + up.normalized() * (LAYER * k)
        parent = PARENT[name]
        natural = at[parent] + world[parent] @ ((HEAD[name] - HEAD[parent]) * stretch[parent])
        pose.both(base, aim(name, d, up))
        pose.both_shift(base, root - natural)
    return pose
