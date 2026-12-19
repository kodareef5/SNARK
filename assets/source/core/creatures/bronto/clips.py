"""Roll the weight through a four-beat walk and send the strike along the tail."""
import json
from math import cos, pi, radians, sin, sqrt, tau
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

from rig import AT, B, PARENT, PAWS

GAITS = json.loads(Path(__file__).with_name('gaits.json').read_text())
LOOPS = {'idle': 147, 'swim': 66, 'swim_idle': 122, 'fall': 53, 'torpor_idle': 125,
         **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 123, 'idle_groom': 135, 'attack': 67, 'attack_right': 67, 'land': 29,
        'turn': 56, 'call': 82, 'startled': 52, 'flinch': 31, 'torpor_in': 82,
        'torpor_eat': 65, 'torpor_out': 104, 'death': 113}


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pulse(t, a, b, c):
    return ease((t-a)/(b-a)) * ease((c-t)/(c-b))


def turn(pitch=0, yaw=0, roll=0):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((1, 0, 0), radians(-pitch))
            @ Quaternion((0, 1, 0), radians(roll)))


class Pose:
    def __init__(self):
        self.rot = {name: Quaternion() for name in AT}
        self.shift = {name: Vector() for name in AT}

    def world(self, name):
        if not name:
            return Quaternion()
        return self.world(PARENT[name]) @ self.rot[name]

    def at(self, name):
        parent = PARENT[name]
        if not parent:
            return AT[name]+self.shift[name]
        return self.at(parent)+self.world(parent) @ (AT[name]-AT[parent]+self.shift[name])

    def leg(self, end, ankle, foot):
        lower = PARENT[end]
        upper = PARENT[lower]
        hip = self.at(upper)
        thigh = AT[lower]-AT[upper]
        shin = AT[end]-AT[lower]
        reach = ankle-hip
        axis = reach.normalized()
        length = min(reach.length, thigh.length+shin.length-.002)
        along = (thigh.length_squared-shin.length_squared+length**2)/(2*length)
        pole = B((.028 if end.endswith('l') else -.028, 0, -1 if end.startswith('fore') else 1))
        knee = axis*along + (pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, thigh.length_squared-along**2))
        upper_q = thigh.rotation_difference(knee)
        lower_q = shin.rotation_difference(axis*length-knee)
        self.rot[upper] = self.world(PARENT[upper]).inverted() @ upper_q
        self.rot[lower] = upper_q.inverted() @ lower_q
        self.rot[end] = lower_q.inverted() @ foot

    def apply(self, arm, frame):
        for name in AT:
            bone = arm.pose.bones[name]
            bone.rotation_quaternion = self.rot[name]
            bone.location = self.shift[name]
            if frame is not None:
                bone.keyframe_insert('rotation_quaternion', frame=frame)
                bone.keyframe_insert('location', frame=frame)


def stride(gait, phase, i):
    p = (phase-gait['plant'][i]) % 1
    duty, span = gait['duty'], gait['stride']
    travel = (duty*.5-p)*span
    if p <= duty:
        return travel, 0, 0
    swing = (p-duty)/(1-duty)
    arc = sin(pi*swing)
    # Travel at ground speed on either side of contact, then drive the foot forward.
    return travel+span*ease(swing), (.14+.043*span)*arc, -16*arc*cos(pi*swing)


CLOSED = 12
RISE = (9, 14, 11, 4, -7, -15, -19)
BROWSE = (-22, -8, -8, -4, -3, 4, 3)


def reach(p, phase, nod=0, look=0, roll=0, bend=0, sway=1):
    # The base lifts first, then the upper curve unwinds to keep the eye level.
    for i, (high, low) in enumerate(zip(RISE, BROWSE)):
        wave = sin(phase-.51*i)
        arc = high+(low-high)*bend
        pitch = nod*(.23-.027*i)+sway*(.85*wave+.27*sin(2*phase-.76*i))
        yaw = look*(.039+.024*i)+sway*(.66*wave+.21*cos(phase+.7*i))
        p.rot[f'neck_{i+1}'] = turn(arc+pitch, yaw, -.105*roll)
    p.rot['head'] = turn(-5+9*bend+.24*nod+1.95*sway*sin(phase-.32), .24*look, -.24*roll)


def swipe(p, f, sign):
    wind = pulse(f, 0, 16, 31)
    strike = pulse(f, 14, 29, 51)
    follow = pulse(f, 29, 44, 66)
    load = ease(f/15)*ease((66-f)/17)
    p.shift['pelvis'] = B((.114*sign*(wind-follow), -.155*load, -.083*wind))
    p.rot['pelvis'] = turn(1.2*load, 2*sign*(wind-follow), 2.6*sign*(wind-follow))
    p.rot['chest'] = turn(-1.5*load, -2*sign*(wind-follow))
    reach(p, tau*f/66, -7*strike, sign*13*(follow-wind), sway=.68)
    p.rot['head'] @= turn(6*strike, -5*sign*follow)
    p.rot['jaw'] = turn(CLOSED-17*strike)
    for i in range(9):
        # The tip follows the hip through the middle of the blow.
        delay = i*.74
        left = pulse(f, 0, 14+delay, 29+delay)
        right = pulse(f, 29+delay, 42+delay, 66)
        yaw = sign*(left-right)*(17-1.24*i)
        pitch = load*(13.1 if i == 0 else 1.3 if i < 5 else -4.2)+.31*strike
        p.rot[f'tail_{i+1}'] = turn(pitch, yaw)
    for end in PAWS:
        p.leg(end, AT[end], Quaternion())
    return p


def pose(name, f, t):
    p = Pose()
    phase = tau*t
    beat, sway = sin(phase), cos(phase)
    pitch = yaw = roll = dx = lift = forward = tail = 0
    nod = look = bend = gape = 0
    motion = .68
    legs = {end: (AT[end], Quaternion()) for end in PAWS}
    if name in ('attack', 'attack_right'):
        return swipe(p, f, 1 if name == 'attack' else -1)
    if name in GAITS:
        gait = GAITS[name]
        fast = name == 'run'
        lift = (.058 if fast else .037)*cos(2*phase+1.15) - (.244 if fast else .177)
        pitch = 1.38*sin(phase-1) if fast else .62*sin(2*phase)
        roll = (1 if fast else 2.3)*beat
        dx = .07*beat
        yaw = 2.2*sway
        motion = .95 if fast else .79
        nod = -pitch*1.46-2.5*fast
        look = -yaw+.97*beat
        p.rot['chest'] = turn(-.32*pitch, -.31*yaw, -.28*roll)
        gape = (3 if fast else 1.65)*(1-sway)
        tail = 4
        for i, end in enumerate(PAWS):
            z, y, tip = stride(gait, t, i)
            legs[end] = (AT[end]+B((0, y, z+(.052 if i < 2 else -.036))), turn(tip))
    elif name in ('swim', 'swim_idle'):
        fast = name == 'swim'
        lift, pitch, yaw = .02*beat, 2.4, (3.5 if fast else 1.6)*beat
        tail = 8
        nod, look, motion = 3.5, -yaw, .81
        for i, end in enumerate(PAWS):
            sign = 1 if i%2 == 0 else -1
            stroke = phase+(pi if i < 2 else 0)
            drive = sign*sin(stroke)*(.95 if fast else .093)
            pull = sign*cos(stroke)*(.95 if fast else .28)
            at = AT[end]+B((.055*sign, .95+.48*pull, .76*drive-.53))
            legs[end] = at, turn(-53+drive*32, sign*8)
    elif name in ('torpor_in', 'torpor_idle', 'torpor_out', 'torpor_eat', 'death'):
        down = {'death': ease(t*1.55), 'torpor_in': ease(t), 'torpor_idle': 1,
                'torpor_eat': 1, 'torpor_out': ease(1-t)}[name]
        buckle = ease(down*2.5)
        roll = ease((down-.16)/.84)
        p.rot['pelvis'] = turn(-1.6*down, 0, 78*roll)
        for i, angle in enumerate(RISE):
            fold = ease((down-.043*i)/(1-.043*i))
            p.rot[f'neck_{i+1}'] = turn(angle-(angle+3.1)*fold, 1.32*roll)
        chew = beat*beat if name == 'torpor_eat' else 0
        p.rot['jaw'] = turn(CLOSED-5*down-15*chew)
        breath = beat if name == 'torpor_idle' else 0
        p.rot['chest'] = turn(1.46*breath)
        p.rot['head'] = turn(-5*(1-down)+1.3*breath+3*chew, 2*roll)
        for i in range(9):
            p.rot[f'tail_{i+1}'] = turn(3.7*down/(i+1), (-2.4+.37*i)*roll)
        for i, end in enumerate(PAWS):
            front = i < 2
            lower = PARENT[end]
            collapse = buckle*(1 if i%2 == 0 else .68)
            p.rot[PARENT[lower]] = turn((-29 if front else 33)*collapse, 0, 11*roll)
            p.rot[lower] = turn((61 if front else -64)*collapse)
            p.rot[end] = turn((-48 if front else 16)*collapse)
        return p
    elif name == 'flinch':
        jolt = pulse(t, 0, .23, 1)
        nod, look, gape = 8*jolt, -13*jolt, 13*jolt
    elif name == 'fall':
        pitch = -4+beat*2
        tail = -3
        for i, end in enumerate(PAWS):
            legs[end] = AT[end]+B((0, .15, .045*beat)), turn(-40+6*beat)
    elif name == 'land':
        lift = -.25*pulse(t, 0, .28, 1)
        pitch = 17*lift
        tail = -38*lift
    elif name == 'turn':
        look, yaw = 15*beat, 3*beat
        for i, end in enumerate(PAWS):
            legs[end] = AT[end]+B((0, .09*max(0, beat if i in (0, 3) else -beat), 0)), Quaternion()
    elif name == 'idle_groom':
        bend = ease(t/.38)*ease((1-t)/.41)
        pitch, nod, look = -1.2*bend, 1.7*sin(phase*3)*bend, 16*bend
        gape = 24*pulse(t, .27, .37, .44)+14*pulse(t, .44, .52, .61)+9*pulse(t, .61, .68, .78)
        motion *= 1-.57*bend
        legs[PAWS[0]] = AT[PAWS[0]]+B((.07*bend, .276*bend, .25*bend)), turn(-18*bend)
    elif name == 'idle_look':
        look, nod = 36*beat*ease(t*5)*ease((1-t)*5), 9*(1-sway)/2
    elif name in ('call', 'startled'):
        alert = pulse(t, 0, .13 if name == 'startled' else .33, 1)
        if name == 'startled':
            lift, look = -.126*alert, -14*alert
            legs[PAWS[1]] = AT[PAWS[1]]+B((-.06*alert, .2*alert, -.35*alert)), turn(-9*alert)
        nod, gape = 14*alert, (27+4*sin(3*phase))*alert
        tail = 6*pulse(t, 0, .26, .52)
    else:
        p.rot['chest'] = turn(.85*beat)
        motion = 1.32
        nod, look = 1.7*beat, 3.7*sin(phase+.26)
        gape = 10*pulse(t, .13, .22, .31)+7*pulse(t, .32, .39, .46)+4*pulse(t, .61, .72, .82)
    p.shift['pelvis'] = B((dx, lift, forward))
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    reach(p, phase, nod, look, roll, bend, motion)
    p.rot['jaw'] = turn(CLOSED-gape)
    for i in range(9):
        wave = sin(phase-i*.58)
        strength = 2.06 if name in GAITS else 3.4 if name == 'swim' else 1.73
        p.rot[f'tail_{i+1}'] = turn((.31*tail+1.42*wave)/(i+1), strength*wave, .6*wave)
    for end, (ankle, foot) in legs.items():
        p.leg(end, ankle, foot)
    return p


def animate():
    arm = bpy.data.objects['bronto']
    body = bpy.data.objects['bronto_body']
    arm.animation_data_create()
    for name, frames in {**LOOPS, **ONCE}.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        loop = name in LOOPS
        for frame in range(frames+int(loop)):
            f = frame % frames
            p = pose(name, f, f/(frames if loop else frames-1))
            if name in ('torpor_in', 'torpor_out', 'torpor_idle', 'torpor_eat', 'death'):
                p.apply(arm, None)
                bpy.context.view_layer.update()
                skin = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
                p.shift['pelvis'].z += .005-min(v.co.z for v in skin.data.vertices)
            else:
                # The cradle takes up each stride so the deck stays level while the hips roll.
                offset = AT['deck']-AT['pelvis']
                p.rot['deck'] = p.rot['pelvis'].inverted()
                p.shift['deck'] = p.rot['deck'] @ (offset-p.shift['pelvis'])-offset
            p.apply(arm, frame)
        arm.animation_data.action = None
    Pose().apply(arm, None)
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    animate()
