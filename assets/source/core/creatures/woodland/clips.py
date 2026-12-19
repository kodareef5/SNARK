"""Solve each planted paw independently under the moving shoulders and hips."""
import json
from math import cos, pi, radians, sin, sqrt, tau
from frame import NAME, HERE

import bpy
from mathutils import Quaternion, Vector

from rig import AT, B, PARENT, PAWS

GAITS = json.loads((HERE/'gaits.json').read_text())
LOOPS = {'idle': 81, 'swim': 26, 'swim_idle': 63, 'fall': 33, 'carried': 51, 'torpor_idle': 99,
         **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 82, 'idle_groom': 72, 'attack': 21, 'land': 15, 'turn': 24, 'call': 40,
        'startled': 27, 'flinch': 13, 'torpor_in': 32, 'torpor_eat': 34, 'torpor_out': 41, 'death': 48}


WOLF = NAME == 'direwolf'
LOW = NAME == 'dimetrodon'
CLOSE = 45 if LOW else 48 if WOLF else 44
SCALE = .30 if LOW else .78 if WOLF else 1.13
if NAME == 'direbear':
    ONCE['swipe'] = 32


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
        pole = thigh - shin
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
    # Travel at ground speed on either side of contact, then drive the paw forward.
    return travel+span*ease(swing), (.085+.048*span)*arc, -27*arc*cos(pi*swing)


def pose(name, f, t):
    p = Pose()
    phase = tau*t
    beat, sway = sin(phase), cos(phase)
    pitch = yaw = roll = dx = lift = forward = gape = tail = 0
    nod = look = 0
    legs = {end: (AT[end], Quaternion()) for end in PAWS}
    if name in GAITS:
        gait = GAITS[name]
        fast = name == 'run'
        lift = (.061 if fast else .023)*cos(2*phase+1.15) - (.095 if fast else .059)
        pitch = 2.1*sin(phase-1) if fast else .62*sin(2*phase)
        roll = (1 if fast else 2.3)*beat
        dx = .022*beat
        yaw = (6.5 if LOW else 2.2)*sway
        shoulder = sin(phase-.66)
        heave = sin(2*phase-.74)
        p.rot['chest'] = turn((1.8 if fast else 1.1)*heave, (-10 if LOW else -3.2)*shoulder, -1.6*beat)
        nod = -pitch*.84-1.2*heave+.85*sin(2*phase-1.2)
        look = (6 if LOW else 1.7)*sin(phase-1.2)
        gape = (9 if fast else 2)*(1+.37*heave)
        tail = 4
        for i, end in enumerate(PAWS):
            z, y, tip = stride(gait, t, i)
            legs[end] = (AT[end]+B((0, y*SCALE, z+.033*SCALE)), turn(tip))
    elif name in ('swim', 'swim_idle'):
        fast = name == 'swim'
        lift, pitch, yaw = .02*beat, 2.4, (3.5 if fast else 1.6)*beat
        tail = 11
        p.rot['chest'] = turn(.9*sway, -yaw*1.4)
        nod, look = 3.5-1.1*sin(phase-.7), 2*sin(phase-1)
        gape = .8*(1+sway)
        for i, end in enumerate(PAWS):
            sign = 1 if i%2 == 0 else -1
            stroke = phase+(pi if i < 2 else 0)
            drive = sign*sin(stroke)*(.95 if fast else .093)
            pull = sign*cos(stroke)*(.95 if fast else .28)
            at = AT[end]+B((.055*sign, .47+.24*pull, .45*drive-.21))
            legs[end] = at, turn(-53+drive*32, sign*8)
    elif name == 'swipe':
        gather = pulse(t, 0, .26, .49)
        strike = pulse(t, .24, .48, 1)
        dx, lift, forward = -.13*gather, -.11*strike, .21*strike
        pitch, yaw, roll = 6*gather-4*strike, 9*gather-12*strike, 8*gather
        nod, gape = 10*gather, 34*pulse(t, .09, .4, .7)
        paw = PAWS[0]
        legs[paw] = AT[paw]+B((.46*gather-.39*strike, 1.42*gather+.56*strike, .29*gather+1.02*strike)), turn(-43*gather, -36*strike)
    elif name == 'attack':
        wind, hit = pulse(f, 0, 5, 9), pulse(f, 5, 9, 20)
        lift, forward = .025*wind-.06*hit, -.058*wind+.16*hit
        pitch, nod = 1.6*wind-2.9*hit, 9*wind-(22 if LOW else 16)*hit
        gape = (50 if WOLF else 44)*pulse(f, 1, 6, 9) + 5*pulse(f, 10, 12, 17)
        look = -4.5*wind+3*hit
        roll = 2*wind-3*hit
        tail = 6*hit+3*wind
    elif name in ('torpor_in', 'torpor_idle', 'torpor_out', 'death'):
        down = {'death': ease(t*1.55), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
        p.rot['pelvis'] = turn(-6*down, 0, 81*down)
        p.rot['neck'] = turn(-8*down, 17*down)
        p.rot['jaw'] = turn(CLOSE-14*down)
        if name == 'torpor_idle':
            p.rot['chest'] = turn(1.1*beat)
        for i, end in enumerate(PAWS):
            p.rot[PARENT[PARENT[end]]] = turn((15 if i < 2 else -22)*down)
            p.rot[end] = turn(-28*down)
        return p
    elif name in ('torpor_eat', 'flinch'):
        p.rot['jaw'] = turn(CLOSE-14*pulse(t, 0, .3, 1))
        if name == 'torpor_eat':
            p.rot['jaw'] = turn(CLOSE-14*beat*beat)
            p.rot['head'] = turn(2.5*beat)
        else:
            p.rot['neck'] = turn(7*pulse(t, 0, .25, 1), -9*pulse(t, 0, .3, 1))
        return p
    elif name in ('fall', 'carried'):
        pitch = -4+beat*2
        tail = -3
        for i, end in enumerate(PAWS):
            legs[end] = AT[end]+B((0, .15, .045*beat)), turn(-40+6*beat)
    elif name == 'land':
        lift = -.115*pulse(t, 0, .28, 1)
        pitch = 17*lift
        tail = -38*lift
    elif name == 'turn':
        look, yaw = 18*beat, 3.5*beat
        for i, end in enumerate(PAWS):
            legs[end] = AT[end]+B((0, .09*max(0, beat if i in (0, 3) else -beat), 0)), Quaternion()
    elif name == 'idle_groom':
        curl = pulse(t, 0, .38, 1)
        gape = 11*curl*beat*beat
        pitch, nod, look = -2*curl, (-29+4*sin(phase*3))*curl, 13*curl
        legs[PAWS[0]] = AT[PAWS[0]]+B((.07*curl, .17*curl, .25*curl)), turn(-34*curl)
    elif name == 'idle_look':
        look, nod = 36*beat*ease(t*5)*ease((1-t)*5), 9*(1-sway)/2
    elif name in ('call', 'startled'):
        alert = pulse(t, 0, .24, 1)
        nod, gape = (60 if WOLF and name == 'call' else 21)*alert, (32+4*sin(3*phase))*alert
        tail = 21*pulse(t, 0, .26, .52)
    else:
        breath = beat*(1+.23*sway)
        dx = .015*(1-sway)
        p.rot['chest'] = turn(1.08*breath, .68*beat, -.76*beat)
        nod = 1.9*sin(phase-.84)+.5*sin(phase*2)
        look = (6 if LOW else 3.6)*sin(phase-.62)
        gape = (5 if WOLF else 2.5)*pulse(t, .16, .49, .93)*(1+.52*sin(phase*3))
    p.shift['pelvis'] = B((dx, lift, forward))*SCALE
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['neck'] = turn(nod*.58, look*.54-yaw*.7)
    settle = (sin(phase-.7)-beat)*(.8 if name in LOOPS else 0)
    p.rot['head'] = turn(nod*.42+settle, look*.46, -.72*roll-.12*look)
    p.rot['jaw'] = turn(CLOSE-gape)
    for i in range(2 if NAME == "direbear" else 4):
        travel = phase-i*.72
        wave = sin(travel)+.23*sin(2*travel-.6)
        swing = (8 if LOW else 6) if name in GAITS else (3 if LOW else 5)
        flick = swing*(.46+.29*i)*wave if name in LOOPS else -look*.18+tail*.42
        drop = tail*.4+(1.35*cos(travel-.46) if name in LOOPS else 0)
        p.rot[f'tail_{i+1}'] = turn(-drop/(i+1), flick)
    for end, (ankle, foot) in legs.items():
        if name not in GAITS and name != 'swipe':
            ankle = AT[end]+(ankle-AT[end])*SCALE
        p.leg(end, ankle, foot)
    return p


def animate():
    arm = bpy.data.objects[NAME]
    body = bpy.data.objects[NAME+'_body']
    arm.animation_data_create()
    for name, frames in {**LOOPS, **ONCE}.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        loop = name in LOOPS
        for frame in range(frames+int(loop)):
            f = frame % frames
            p = pose(name, f, f/(frames if loop else frames-1))
            if name in ('torpor_in', 'torpor_out', 'torpor_idle', 'death'):
                p.apply(arm, None)
                bpy.context.view_layer.update()
                skin = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
                p.shift['pelvis'].z -= min(v.co.z for v in skin.data.vertices)
            p.apply(arm, frame)
        arm.animation_data.action = None
    Pose().apply(arm, None)
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    animate()
