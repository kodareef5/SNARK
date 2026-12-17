"""Author contact, compression, passing and push-off in the dog's facing frame."""

import json
import math
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

DATA = json.loads(Path(__file__).with_name('gaits.json').read_text())
FEET = [('Left', True), ('Right', True), ('Left', False), ('Right', False)]


def rotation(pitch=0, roll=0, yaw=0):
    return Euler(tuple(math.radians(v) for v in (pitch, roll, yaw))).to_quaternion()


def ease(t):
    return t * t * (3 - 2 * t)


def curve(t, *keys):
    """The handles at each change of direction lie flat."""
    t %= 1
    for (a, lo), (b, hi) in zip(keys, keys[1:]):
        if t <= b:
            return lo + (hi - lo) * ease((t - a) / (b - a))
    return keys[-1][1]


def suffix(side):
    return '_l' if side == 'Left' else '_r'


class LegSolver:
    def __init__(self, arm):
        self.arm = arm
        self.rest = {b.name: b.head_local.copy() for b in arm.data.bones}
        self.basis = {b.name: b.matrix_local.to_quaternion() for b in arm.data.bones}
        self.local = {b.name: b.parent.matrix_local.inverted() @ b.matrix_local
                      if b.parent else b.matrix_local.copy() for b in arm.data.bones}

    def sole(self, side, front):
        b = ('b_ForeToes' if front else 'b_HindToes') + suffix(side)
        return Vector((self.rest[b].x, self.rest[b].y, 0))

    def matrix(self, bone):
        local = self.local[bone.name] @ bone.matrix_basis
        return self.matrix(bone.parent) @ local if bone.parent else local

    def turn(self, name, pitch=0, roll=0, yaw=0):
        basis = self.basis[name]
        self.arm.pose.bones[name].rotation_quaternion = basis.inverted() @ rotation(pitch, roll, yaw) @ basis

    def shift(self, name, vector):
        self.arm.pose.bones[name].location = self.basis[name].inverted() @ Vector(vector)

    def solve(self, side, front, solePosition, pitch=0, bend=0, roll_pad=False, sole_fold=0,
              side_roll=0, pole_lift=0, folded_heel=-72, pole_turn=0):
        joints = ('UpperArm', 'Forearm', 'Wrist', 'ForePaw', 'ForeToes') if front else (
            'Thigh', 'Shin', 'Hock', 'HindPaw', 'HindToes')
        names = ['b_' + j + suffix(side) for j in joints]
        upper, lower, ankle, paw, toes = (self.rest[j] for j in names)
        bone = self.arm.pose.bones[names[0]]
        parent = self.matrix(bone.parent)
        hip = (parent @ self.local[bone.name]).translation
        sole = Vector(solePosition)
        # The metatarsals lean into the stroke while the pads stay on the ground.
        lean = math.degrees(math.atan2(sole.y - hip.y, max(.05, hip.z - sole.z)))
        heel_angle = bend + lean * (.92 if front else 1.02)
        pad_angle = pitch + max(0., lean) * (1.05 if front else 1.34)
        if roll_pad:
            # At full reach the heel comes off the floor while the toe stays under load.
            chord = sole + Vector((0, 0, toes.z)) - hip
            length = sum((b - a).length for a, b in zip((upper, lower, ankle, paw), (lower, ankle, paw, toes)))
            stretch = ease(max(0., min(1., (chord.length / length - .83) / .14)))
            heel_rest_pitch = math.degrees(math.atan2(paw.y - ankle.y, ankle.z - paw.z))
            pad_rest_pitch = math.degrees(math.atan2(toes.y - paw.y, paw.z - toes.z))
            heel_angle += stretch * (lean - heel_rest_pitch - heel_angle)
            pad_angle += stretch * (lean - pad_rest_pitch - pad_angle)
        heel_angle += sole_fold * (folded_heel - heel_angle)
        pad_angle += sole_fold * (-51 - pad_angle)
        roll = rotation(roll=side_roll)
        heel = roll @ rotation(heel_angle)
        toe_turn = roll @ rotation(pitch)
        pad = roll @ rotation(pad_angle)
        target = sole - heel @ (paw - ankle) - pad @ (toes - paw) - toe_turn @ (self.sole(side, front) - toes)
        direction = (target - hip).normalized()
        thigh, shin = lower - upper, ankle - lower
        reach = min(thigh.length + shin.length - .000002,
                    max(abs(thigh.length - shin.length) + .000002, (target - hip).length))
        along = (reach ** 2 + thigh.length_squared - shin.length_squared) / (2 * reach)
        # Transport the rest elbow plane to its target to preserve the joint's twist.
        axis = (ankle - upper).normalized()
        transport = axis.rotation_difference(direction)
        hinge = transport @ (thigh - axis * axis.dot(thigh)).normalized()
        if pole_turn:
            outward = Quaternion(direction, math.radians(pole_turn if side == 'Left' else -pole_turn))
            hinge = outward @ hinge
            transport = outward @ transport
        if pole_lift:
            # On its side the dog brings the stifle forward and clear of the ground.
            pole = Vector((0, 1 if front else -1, .45))
            pole -= direction * pole.dot(direction)
            twist = math.atan2(direction.dot(hinge.cross(pole)), hinge.dot(pole))
            roll_plane = Quaternion(direction, pole_lift * twist)
            hinge = roll_plane @ hinge
            transport = roll_plane @ transport
        knee = hip + direction * along + hinge * math.sqrt(max(0, thigh.length_squared - along ** 2))
        normal = direction.cross(hinge).normalized()

        def hinge_rotation(segment, goal):
            rotated = transport @ segment
            angle = math.atan2(normal.dot(rotated.cross(goal)), rotated.dot(goal))
            return Quaternion(normal, angle) @ transport

        deltas = [hinge_rotation(thigh, knee - hip),
                  hinge_rotation(shin, hip + direction * reach - knee), heel, pad, toe_turn]
        previous = parent.to_quaternion() @ self.basis[bone.parent.name].inverted()
        for name, delta in zip(names, deltas):
            basis = self.basis[name]
            self.arm.pose.bones[name].rotation_quaternion = basis.inverted() @ previous.inverted() @ delta @ basis
            previous = delta


def foot_path(u, duty, stride, height, gallop=False):
    span = stride * duty
    if u <= duty:
        return stride * (u - duty / 2), 0, 0
    t = (u - duty) / (1 - duty)
    # The toe rolls off and settles at the same surface velocity as the planted pad.
    velocity = stride * (1 - duty)
    sweep = span * (.5 - ease(t)) + velocity * t * (1 - t) * (1 - 2 * t) * math.exp(-14 * t * (1 - t))
    # The gallop snaps the toe free on release and lands at the end of the reach.
    edge = .023 if gallop else .034
    clearance = .21 if gallop else .19
    land = 1-edge if gallop else .965
    lift = height * curve(t, (0, 0), (edge, clearance), (.34, 1), (.66, .7), (land, clearance), (1, 0))
    pitch = curve(t, (0, 0), (.22, 28), (.49, 20), (.77, -12), (1, 0))
    return sweep, lift, pitch


def carriage(s, name, t, gain):
    run = name == 'run'
    walk = name in ('walk', 'walk_fast', 'backup')
    # Hips crest after toe-off and sink as the diagonal takes the dog's weight.
    roll = curve(t, (0, 1), (.19, -1), (.5, -1), (.69, 1), (1, 1))
    spring = curve(t * 2, (0, .55), (.34, -1), (.78, 1), (1, .55))
    arch = curve(t, (0, .93), (.16, .2), (.34, -1), (.52, -.82), (.74, -.12), (.93, 1), (1, .93))
    if run:
        up = curve(t, (0, -.041), (.18, -.046), (.36, -.053), (.54, -.049), (.75, -.041),
                   (.88, .064), (1, -.041))
        up += .011 * ease(max(0., min(1., (-up - .025) / .015)))
        spine = arch * (.26 if arch < 0 else 1)
        drive = curve(t, (0, -6), (.18, 7), (.36, -7), (.58, 0), (.86, 0), (1, -6))
        s.turn('b_Pelvis', -24 * spine, yaw=drive)
        s.turn('b_Lumbar1', 11 * spine, yaw=-drive)
        s.turn('b_Lumbar2', 29 * spine)
        s.turn('b_Thoracic', 6 * spine)
        lift_chest = 3.3 * max(0., spine)
        s.turn('b_Withers', -9 * spine + lift_chest)
        # The muzzle reaches over the loaded forefeet, then rises as the hinds pass under.
        load = curve(t, (0, -.88), (.20, -.48), (.36, .58), (.47, 1), (.59, .82),
                     (.72, .10), (.91, -1), (1, -.88))
        s.turn('b_Neck1', 3 + 13 * load - 13 * spine - lift_chest)
        s.turn('b_Neck2', 7 * load)
        s.turn('b_Head', -2 - 13 * load)
    elif name == 'canter':
        # The trailing hind lifts the front; the leading fore takes its weight.
        rock = curve(t, (0, -.68), (.15, -1), (.38, .28), (.60, 1), (.85, -.25), (1, -.68))
        up = curve(t, (0, -.026), (.19, -.024), (.35, -.019), (.57, -.025),
                   (.72, -.015), (.85, .018), (1, -.026))
        drive = curve(t, (0, 5), (.23, -8), (.51, 4), (.77, 1), (1, 5))
        s.turn('b_Pelvis', 4.4 * rock, yaw=drive)
        s.turn('b_Lumbar1', -.8 * rock, yaw=-.55 * drive)
        s.turn('b_Lumbar2', -.7 * rock)
        s.turn('b_Thoracic', 1.1 * rock, yaw=-.45 * drive)
        s.turn('b_Neck1', 3 * rock - 2)
        s.turn('b_Neck2', 2.2 * rock)
        s.turn('b_Head', -3 * rock)
    else:
        up = (-.016 if name == 'walk_fast' else -.013 if walk else -.0155) + spring * .002
        sway = roll * (3.8 if walk else 1.3)
        hind_plant = DATA['clips'][name]['plants'][2]
        lag = 0 if name == 'walk_fast' else .075 if walk else -.075
        hip_swing = curve(t - hind_plant - lag,
                          (0, -1), (.5, 1), (1, -1))
        hip_swing *= -11 if name == 'backup' else (11 if walk else 14)
        if name == 'walk_fast':
            hip_swing *= 2.25
            sway *= .9
        s.turn('b_Pelvis', .9 * spring, sway * .6, hip_swing)
        s.turn('b_Lumbar1', .7 * spring, -sway * .3, -hip_swing * .65)
        chest_pitch = -.8 * spring - (1.8 if name == 'walk_fast' else 0)
        s.turn('b_Thoracic', chest_pitch, -sway * .5, -hip_swing * .35)
        dip = curve((t - .21) * 2, (0, 0), (.3, 1), (.82, -1), (1, 0))
        s.turn('b_Neck1', (3.4 if walk else .7) * dip - (9 if name == 'carry' else 1))
        s.turn('b_Head', 1.7 * dip if walk else -spring)
        if name == 'walk_fast':
            s.turn('b_Neck1', -11 + 2.8 * dip)
            s.turn('b_Neck2', 5.0 + 1.4 * dip)
            s.turn('b_Head', 3.0 + 1.2 * dip)
            s.shift('b_Neck1', (0, -.032, .006))
    s.shift('b_Root', ((.004 if walk else .002) * roll * gain, 0, up * gain))
    if run:
        gape = curve(t, (0, 16), (.27, 17), (.49, 21), (.64, 19), (.81, 15), (1, 16))
        s.turn('b_Jaw', gape)
        drag = curve(t, (0, -.5), (.27, -.2), (.55, 1), (.70, .42), (.89, -.85), (1, -.5))
        advance = .009 if gain < 1 else .012
        s.shift('b_Tongue1', (0, -advance*(.68+.32*drag), .0025+.0005*drag))
        s.turn('b_Tongue1', (-12 if gain < 1 else -10) + 1.5*drag, yaw=drag)
        s.turn('b_Tongue2', 12 + 4*curve(t-.045, (0,-.5), (.53,1), (.88,-1), (1,-.5)))
    else:
        s.turn('b_Jaw', 2 if name == 'carry' else (6 + 1.5 * spring if walk else 10 + 2 * spring))
        s.turn('b_Tongue2', 0 if name == 'carry' else 3 * spring)
    for n in range(1, 7):
        lag = t - n * .029
        wag = curve(lag, (0, -1), (.38, 1), (.55, .8), (.93, -1), (1, -1))
        tail = (21 if n == 1 else 8 - n * .6) if run else 1.8
        if name == 'walk_fast':
            tail = (13 if n == 1 else 3.5) + .9 * wag
            wag *= 1.55
        if name == 'canter':
            tail = (14 if n == 1 else 4) + 1.8 * curve(lag, (0, .8), (.56, -1), (.88, 1), (1, .8))
        s.turn('b_Tail' + str(n), tail, 0, wag * (1.8 if run else 3.2))
    for side in ('Left', 'Right'):
        end = suffix(side)
        sign = 1 if side == 'Left' else -1
        lag = t - (.038 if side == 'Right' else 0)
        if run:
            flap = curve(lag, (0, -.42), (.24, -.75), (.47, 1), (.62, -.68),
                         (.73, -.30), (.90, .85), (1, -.42))
            s.turn('b_Ear' + end, -17 + 6 * flap, roll=-sign * (5 + 4 * flap))
            s.turn('b_EarFlap' + end, 53 + 20 * flap, roll=-sign * (8 + 9 * flap))
            lip = curve(lag - .05, (0, -.4), (.33, -.32), (.53, 1), (.83, -.8), (1, -.4))
            s.shift('b_Lip' + end, (sign * (.001 + .001 * lip), .003 + .003 * lip, -.0025 * lip))
            s.turn('b_Lip' + end, 8 * lip)
        elif name == 'canter':
            tip = curve(lag, (0, -.4), (.21, .7), (.43, -.6), (.64, 1), (.85, -.8), (1, -.4))
            s.turn('b_Ear' + end, -8 + 4 * tip)
            s.turn('b_EarFlap' + end, 28 + 12 * tip, roll=-sign * (4 + 7 * tip))
        elif walk:
            tip = curve(lag * 2, (0, -.3), (.25, 1), (.61, -1), (1, -.3))
            s.turn('b_Ear' + end, 2.5 * tip)
            s.turn('b_EarFlap' + end, 3 + 4 * tip)
        else:
            # Each diagonal cushions the skull while the loose ear tip finishes its bounce.
            tip = curve(lag * 2, (0, .65), (.17, 1), (.48, -1), (.70, -.32), (.88, .52), (1, .65))
            s.turn('b_Ear' + end, -4 + 5 * tip, roll=-sign * (4 + 4 * tip))
            s.turn('b_EarFlap' + end, 18 + 13 * tip, roll=-sign * (9 + 12 * tip))


def ground(s, name, t, size):
    cfg = DATA['clips'][name]
    stride = cfg['stride'] * size * (-1 if name == 'backup' else 1)
    carriage(s, name, t, size)
    for i, (side, front) in enumerate(FEET):
        duty = cfg.get('foreDuty', cfg['duty']) if front else cfg['duty']
        u = (t - cfg['plants'][i]) % 1
        height = {'walk': .075, 'walk_fast': .087, 'backup': .048, 'canter': .10 if front else .12, 'run': (.096 if front else .145)}.get(name, .12)
        sweep, up, pitch = foot_path(u, duty, stride, height * size * (1 if front else .92), name=='run')
        if name not in ('run', 'canter') and u > duty:
            passing = (u - duty) / (1 - duty)
            if front:
                toe_off, reach = (.086, .037) if name in ('walk', 'walk_fast', 'backup') else (.139, .070)
            else:
                toe_off, reach = (.010, .020) if name in ('walk', 'walk_fast', 'backup') else (.053, .065)
            # The pup lifts its larger paws through the same swing angle on shorter legs.
            toe_off += (1 - size) * (.40 if front else .16)
            reach += (1 - size) * (.16 if front else .13)
            if name == 'backup':
                toe_off, reach = reach, toe_off
            extension = curve(passing, (0, 0), (.18, toe_off), (.48, 0), (.79, -reach), (1, 0))
            sweep += extension * size * (-1 if name == 'backup' else 1)
        tuck = ease(max(0., min(1., (sweep / size - .08) / .13)))
        sign = 1 if side == 'Left' else -1
        if front:
            # Both the blade's rotation and its glide over the ribs carry the reach.
            rotation_gain = 65 if name == 'run' else 76
            glide = .245
            if name == 'walk_fast':
                # The blade pivots on push-off and glides forward under the saddle on reach.
                rotation_gain = 150 if sweep > 0 else 40
                glide = .08 if sweep > 0 else .29
            s.turn('b_Scapula' + suffix(side), sweep * rotation_gain / size)
            slide = sign * (.205 if name == 'walk_fast' else .073) * (1 - size) * tuck
            rise = sweep * (.075 if name == 'walk_fast' and sweep > 0 else .19) + .004 * (up / height) - (.015 * size if name == 'run' else 0)
            if name == 'walk_fast':
                rise -= .005 * ease(min(1., max(0., -sweep / (.25 * size))))
            s.shift('b_Scapula' + suffix(side), (slide, sweep * glide, rise))
        target = s.sole(side, front)
        if not front:
            target.y = s.rest['b_Thigh' + suffix(side)].y
        target.y += sweep
        if name == 'walk_fast' and front:
            target.x += sign * .14 * (1 - size)
        if name == 'walk_fast' and not front:
            target.y -= .006 * size
        if name == 'canter' and front:
            target.y -= .013 * sign * size
        if front and u > duty and name != 'run':
            # A pup carries its larger forepaw around the girth before reaching forward.
            passing = (u - duty) / (1 - duty)
            outward = curve(passing, (0, 0), (.17, 1), (.30, .6), (.54, 0), (1, 0))
            target.x += sign * .282 * (1 - size) * outward
        if name == 'run':
            # The hind pads pass outside the tucked forefeet after the lead forefoot leaves.
            lane = -.012 if front else .015 + .10*(1-size)
            if u > duty:
                passing = (u - duty) / (1 - duty)
                if front:
                    lane -= curve(passing, (0, 0), (.12, .034), (.34, .032), (.62, 0), (1, 0))
                else:
                    lane += curve(passing, (0, 0), (.52, 0), (.77, .029 + .10 * (1 - size)), (.89, .027 + .10 * (1 - size)), (1, 0))
            target.x += lane * size * sign
        target.z += up
        # The elbow clears the girth as the forearm folds behind the ribs.
        pole_turn = 0
        if front:
            pole_turn = (36 - 24 * (1 - size)) * tuck
        elif name == 'run':
            pole_turn = -(12 + 155 * (1 - size)) * ease(max(0., min(1., (-sweep / size - .10) / .18)))
        s.solve(side, front, target, pitch, roll_pad=True, pole_turn=pole_turn)


def paddle(s, t, quiet, size):
    s.turn('b_Thoracic', -5)
    s.turn('b_Neck1', -10)
    s.turn('b_Neck2', -5)
    s.turn('b_Head', 10)
    motion = .51 if quiet else 1
    for i, (side, front) in enumerate(FEET):
        u = (t + (0, .5, .61, .11)[i]) % 1
        y = curve(u, (0, -.105), (.28, .015), (.48, .116), (.63, .09), (.83, -.089), (1, -.105))
        z = curve(u, (0, .102), (.21, .045), (.46, .082), (.7, .198), (.89, .163), (1, .102))
        p = s.sole(side, front)
        p.y += size * ((.32 if quiet else 1) * y * (1 if front else .78) + (.025 if front else .085))
        p.z += size * (.038 + z * motion)
        s.solve(side, front, p, curve(u, (0, -8), (.45, 25), (.74, 44), (1, -8)) * motion)
    for n in range(1, 7):
        steer = curve(t - n * .039, (0, -.9), (.35, 1), (.6, .65), (.91, -1), (1, -.9))
        s.turn('b_Tail' + str(n), 7, 0, steer * 4.4 * motion)


def pivot(s, t, size):
    # The engine eases through a quarter turn; the planted leg unwinds that yaw.
    s.turn('b_Neck1', yaw=9)
    s.turn('b_Neck2', yaw=7)
    s.shift('b_Root', (0, .004 * size, -.056 * size))
    for i, (side, front) in enumerate(FEET):
        u = (t - (.05, .55, .3, .8)[i]) % 1
        stance = .60
        travel = u - stance / 2
        lift = 0
        if u > stance:
            flight = (u - stance) / (1 - stance)
            travel -= ease(flight)
            lift = curve(flight, (0, 0), (.44, .075), (1, 0)) * size
        anchor = (t - travel) % 1
        theta = ease(t) - ease(anchor) + round(anchor + travel - t)
        p = rotation(yaw=-90 * theta) @ s.sole(side, front)
        p.z += lift
        s.solve(side, front, p)


def make(arm, puppy):
    s = LegSolver(arm)
    size = DATA['pupScale'] if puppy else 1
    lengths = {k: v['frames'] for k, v in DATA['clips'].items()}
    lengths.update(turn=20, swim_idle=34)
    arm.animation_data_create()
    for name, frames in lengths.items():
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        arm.animation_data.action = action
        for f in range(frames + 1):
            t = f / frames
            for b in arm.pose.bones:
                b.matrix_basis = Matrix.Identity(4)
            if name in ('swim', 'swim_idle'):
                paddle(s, t, name == 'swim_idle', size)
            elif name == 'turn':
                pivot(s, t, size)
            else:
                ground(s, name, t, size)
            for b in arm.pose.bones:
                b.keyframe_insert('rotation_quaternion', frame=f)
                if b.name in ('b_Root', 'b_Scapula_l', 'b_Scapula_r', 'b_Tongue1', 'b_Lip_l', 'b_Lip_r', 'b_Neck1'):
                    b.keyframe_insert('location', frame=f)
        arm.animation_data.action = None
    for b in arm.pose.bones:
        b.matrix_basis = Matrix.Identity(4)
