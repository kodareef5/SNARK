"""Sample the six delivery clips and animate the game's other states on the same rig."""
import math
import bpy
from mathutils import Quaternion, Vector
from rig import B, METRES, bone_name, source

arm = bpy.data.objects['carbonemys']
data = source()
basis = {b.name: b.matrix_local.to_quaternion() for b in arm.data.bones}
takes = {a['name']: a for a in data.doc['animations']}
tau = math.tau


def reset():
    for bone in arm.pose.bones:
        bone.location = Vector()
        bone.rotation_quaternion = Quaternion()
        bone.scale = (1, 1, 1)


def set_rotation(name, rotation):
    bone = arm.pose.bones[name]
    bone.rotation_quaternion = basis[name].inverted() @ rotation @ basis[name]


def turn(name, pitch=0, yaw=0, roll=0):
    def spin(axis, degrees):
        return Quaternion(B(axis), math.radians(degrees))
    set_rotation(name, spin((0, 1, 0), yaw) @ spin((1, 0, 0), pitch) @ spin((0, 0, 1), roll))


def delivery_tracks(take):
    channels = []
    for ch in take['channels']:
        node = data.nodes[ch['target']['node']]
        # The controller supplies the turn about the world origin.
        if node['name'] == 'Root':
            continue
        sampler = take['samplers'][ch['sampler']]
        values = data.values(sampler['output'])
        times = data.values(sampler['input']).ravel()
        channels.append((bone_name(node['name']), node['translation'], ch['target']['path'], times, values))
    return channels


delivered = {name: delivery_tracks(take) for name, take in takes.items()}


def sample(name, phase):
    for joint, rest, path, times, values in delivered[name]:
        time = phase * times[-1]
        hi = min(len(times) - 1, times.searchsorted(time))
        lo = max(hi - 1, 0)
        alpha = (time - times[lo]) / (times[hi] - times[lo]) if hi > lo else 0
        a, b = values[lo], values[hi]
        bone = arm.pose.bones[joint]
        if path == 'rotation':
            qa = Quaternion((a[3], a[0], -a[2], a[1]))
            qb = Quaternion((b[3], b[0], -b[2], b[1]))
            set_rotation(joint, qa.slerp(qb, alpha))
        elif path == 'translation':
            bone.location = basis[joint].inverted() @ (B(a + (b - a) * alpha - rest) * METRES)
        elif path == 'scale':
            bone.scale = a + (b - a) * alpha


# A longer support stroke reaches under the shell, keeping the outer reach and both segment lengths.
strides = {'walk': (1.26, .085 * 2.4 * METRES, 1.49, -1.242),
           'run': (1.80, .292 * METRES, 1.541, -1.297)}
parents = {b.name: b.parent.name if b.parent else None for b in arm.data.bones}
rest = {b.name: (b.parent.matrix_local.inverted() @ b.matrix_local if b.parent else b.matrix_local.copy())
        for b in arm.data.bones}


def joint_matrices():
    matrices = {}
    for bone in arm.pose.bones:
        local = rest[bone.name] @ bone.matrix_basis
        parent = parents[bone.name]
        matrices[bone.name] = matrices[parent] @ local if parent else local
    return matrices


def toes_at(matrices, limb, side):
    name = f'{limb}_toes_{side}'
    offset = (.04 if side == 'l' else -.04, -.08, .045 if limb == 'fore' else .09)
    return matrices[name] @ (basis[name].inverted() @ B(offset))


def planted_strokes(name, take, frames):
    points = {(limb, side): [] for limb in ('fore', 'hind') for side in ('l', 'r')}
    for frame in range(frames):
        reset()
        sample(take, frame / frames)
        matrices = joint_matrices()
        for limb, side in points:
            points[limb, side].append(toes_at(matrices, limb, side))
    stride, native, fore_limit, hind_limit = strides[name]
    gain = stride / native
    for (limb, side), track in points.items():
        forward = [-p.y for p in track]
        first, last = forward.index(max(forward)), forward.index(min(forward))
        planted = (last - first) % frames
        support = [(first + i) % frames for i in range(planted + 1)]
        limit = fore_limit if limb == 'fore' else hind_limit
        reach = [limit + gain * (z - limit) for z in forward]
        anchor = sum(reach[f] + stride * i / frames for i, f in enumerate(support)) / len(support)
        anchor += -.035 if limb == 'fore' else .035
        side_x = sum(track[f].x for f in support) / len(support)
        for frame, p in enumerate(track):
            since = (frame - first) % frames
            if since > (frames + planted) / 2:
                since -= frames
            outside = max(0, -since, since - planted)
            blend = min(1, outside / (frames * .055))
            blend *= blend * (3 - 2 * blend)
            z = (anchor - stride * since / frames) * (1 - blend) + reach[frame] * blend
            track[frame] = Vector(((side_x - p.x) * (1 - blend), -(z - forward[frame]), 0))
    return points


def stride_pose(offsets, frame):
    matrices = joint_matrices()
    for limb in ('fore', 'hind'):
        for side in ('l', 'r'):
            upper, lower, foot = [f'{limb}_{joint}_{side}' for joint in ('upper', 'lower', 'foot')]
            hip, knee, ankle = [matrices[j].translation.copy() for j in (upper, lower, foot)]
            target = ankle + offsets[limb, side][frame % len(offsets[limb, side])]
            chord = ankle - hip
            axis = (target - hip).normalized()
            shin, thigh = (ankle - knee).length, (knee - hip).length
            # Swing into full extension at the outer reach without stretching either segment.
            reach = max(abs(shin - thigh) + .00001, min(shin + thigh - .00001, (target - hip).length))
            target = hip + axis * reach
            along = (reach * reach + thigh * thigh - shin * shin) / (2 * reach)
            normal = chord.normalized()
            bend = ((knee - hip) - normal * (knee - hip).dot(normal)).normalized()
            bend = normal.rotation_difference(axis) @ bend
            joint = hip + axis * along + bend * math.sqrt(max(0, thigh * thigh - along * along))
            thigh_turn = (knee - hip).rotation_difference(joint - hip)
            shin_turn = (ankle - knee).rotation_difference(target - joint)
            for j, delta in [(upper, thigh_turn), (lower, thigh_turn.inverted() @ shin_turn),
                             (foot, shin_turn.inverted())]:
                global_rot = matrices[j].to_quaternion()
                pose = arm.pose.bones[j]
                pose.rotation_quaternion = pose.rotation_quaternion @ global_rot.inverted() @ delta @ global_rot


def paddle(phase, quiet):
    gain = .34 if quiet else 1
    for side, sign in [('l', 1), ('r', -1)]:
        for limb, lag in [('fore', 0), ('hind', .35)]:
            clock = tau * (phase + lag + (.5 if side == 'r' else 0))
            sweep, fold = math.sin(clock) * gain, math.cos(clock) * gain
            turn(f'{limb}_upper_{side}', 3 + 27 * sweep, sign * (14 - 12 * fold))
            turn(f'{limb}_lower_{side}', -10 - 24 * sweep, sign * 6 * fold)
            turn(f'{limb}_foot_{side}', 8 + 16 * fold, sign * 15 * sweep)
    turn('neck_1', -5 + 2 * math.sin(tau * phase))
    turn('tail_1', yaw=7 * math.sin(tau * phase) * gain)
    turn('tail_2', yaw=10 * math.sin(tau * phase - .68) * gain)


def extra(name, phase):
    cycle = math.sin(tau * phase)
    arch = math.sin(math.pi * phase)
    if name in ('swim', 'swim_idle'):
        paddle(phase, name == 'swim_idle')
    elif name in ('idle', 'idle_look'):
        turn('neck_1', 1.7 * cycle, 2 * cycle)
        turn('neck_2', 1.2 * cycle, (8 if name == 'idle_look' else 1) * cycle)
        turn('skull', yaw=(8 if name == 'idle_look' else 1) * cycle)
        turn('tail_2', yaw=3 * cycle)
    elif name in ('torpor_in', 'torpor_out', 'death'):
        sample('Retract', 1 - phase if name == 'torpor_out' else phase)
    elif name == 'torpor_idle':
        sample('Retract', 1 - .006 * arch * arch)
    elif name == 'torpor_eat':
        turn('neck_2', -4 * arch * arch)
        turn('jaw', 12 * arch * arch)
    elif name == 'call':
        turn('neck_1', -9 * arch)
        turn('skull', -7 * arch)
        turn('jaw', 23 * arch)
    elif name in ('flinch', 'startled'):
        sample('Retract', (.32 if name == 'flinch' else .52) * arch * arch)
    elif name in ('fall', 'land'):
        sample('Retract', .22 + .025 * cycle if name == 'fall' else .22 * (1 - phase))


def make(name, frames, take=None):
    arm.animation_data_create()
    action = bpy.data.actions.new(name)
    arm.animation_data.action = action
    offsets = planted_strokes(name, take, frames) if name in strides else None
    for frame in range(frames + 1):
        reset()
        if name == 'attack':
            # The beak closes at source tick 32. The server lands the bite at tick 12.
            tick = frame * 32 / 12 if frame <= 12 else 32 + (frame - 12) * 22 / 12
            sample(take, tick / 54)
        elif take:
            sample(take, frame / frames)
            if offsets:
                stride_pose(offsets, frame)
        else:
            extra(name, frame / frames)
        for bone in arm.pose.bones:
            for prop in ('rotation_quaternion', 'location', 'scale'):
                bone.keyframe_insert(data_path=prop, frame=frame)
    arm.animation_data.action = None
    reset()


for key, take in [('walk', 'Walk'), ('run', 'Run'), ('turn', 'Turn'), ('attack', 'Bite'),
                  ('backup', 'Backup'), ('retract', 'Retract')]:
    frames = 24 if key == 'attack' else round(delivered[take][0][3][-1] * 30)
    make(key, frames, take)
for key, frames in [('idle', 90), ('idle_look', 75), ('swim', 36), ('swim_idle', 84),
                    ('call', 45), ('flinch', 18), ('startled', 30), ('fall', 30), ('land', 24),
                    ('torpor_in', 84), ('torpor_out', 84), ('torpor_idle', 84), ('torpor_eat', 60),
                    ('death', 84)]:
    make(key, frames)
