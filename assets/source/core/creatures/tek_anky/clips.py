"""Wind the hips into a pivot and let the six tail joints sling the club through the strike."""
import json
from math import cos, pi, radians, sin, sqrt, tau
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

from rig import AT, B, PARENT, PAWS

GAITS = json.loads(Path(__file__).with_name('gaits.json').read_text())
LOOPS = {'idle': 81, 'swim': 38, 'swim_idle': 63, 'fall': 33, 'carried': 51, 'torpor_idle': 99,
         **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 82, 'idle_groom': 72, 'attack': 24, 'club': 60, 'cannon': 70, 'land': 15, 'turn': 24, 'call': 40,
        'startled': 27, 'flinch': 13, 'torpor_in': 32, 'torpor_eat': 34, 'torpor_out': 41, 'death': 48}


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
    return travel+span*ease(swing), (.088+.046*span)*arc, -13*arc*cos(pi*swing)


def pivot(f):
    return -22*ease(f/7) + 404*ease((f-7)/32) - 22*ease((f-39)/5)


def spin(p, f):
    coil = pulse(f, 0, 8, 18)
    drive = pulse(f, 7, 23, 39)
    brake = pulse(f, 30, 38, 44)
    lean = coil-brake
    p.shift['pelvis'] = B((0, -.085*drive-.128*(coil+brake), 0))
    p.rot['pelvis'] = turn(-1.7*lean, 0, 4*lean)
    p.rot['neck'] = turn(-6*drive, 17*coil+9*drive-7*brake)
    p.rot['head'] = turn(6*coil-5*brake, 6*drive, -6*lean)
    p.rot['jaw'] = turn(21-13*drive)
    for i in range(6):
        # The club trails the pivot, straightens at contact and swings past the hips on the exit.
        drag = pulse(f, 1+i, 10+i, 23)
        follow = pulse(f, 23, 31+i, 44)
        swing = -11*drag+10*follow
        p.rot[f'tail_{i+1}'] = turn((6.6*drive-6*drag-4*follow)/(1+i), swing*(1-.09*i))
    yaw = pivot(f)
    load = ease(f/7)*ease((44-f)/6)
    for i, end in enumerate(PAWS):
        # The two diagonal pairs take turns planting in world space.
        beat = (f/5.5 + (.5 if i in (0, 3) else 0)) % 1
        start = f-5.5*beat
        planted = pivot(start+1.0)
        swing = (beat-.36)/.64
        delta = (planted+(pivot(start+6.5)-planted)*ease(swing)-yaw)*load
        height = .218*sin(pi*max(0, swing))*load
        ankle = turn(0, delta) @ AT[end]+B((0, height, 0))
        p.leg(end, ankle, turn(-94*height, delta))
    p.rot['pelvis'] = turn(0, yaw) @ p.rot['pelvis']
    return p


def pose(name, f, t):
    p = Pose()
    phase = tau*t
    beat, sway = sin(phase), cos(phase)
    pitch = yaw = roll = dx = lift = forward = tail = 0
    nod = look = 0
    gape = -26+2.5*beat
    legs = {end: (AT[end], Quaternion()) for end in PAWS}
    if name == 'club':
        return spin(p, 23*f/30 if f<=30 else 23+21*(f-30)/29)
    if name == 'cannon':
        brace = pulse(f, 0, 23, 69)
        kick = pulse(f, 28, 32, 51)
        settle = pulse(f, 35, 48, 68)
        pitch = 3.1*kick-.75*settle
        lift, forward = -.13*brace-.063*kick, -.158*kick+.028*settle
        nod, gape, tail = -3*brace-5*kick, -22+9*kick, -3*kick
        for side in ('l', 'r'):
            p.shift['gun_'+side] = B((0, 0, -.218*pulse(f, 28, 31, 62)))
    elif name in GAITS:
        gait = GAITS[name]
        fast = name == 'run'
        lift = (.044 if fast else .022)*cos(2*phase+1.15) - (.109 if fast else .073)
        pitch = 1.38*sin(phase-1) if fast else .62*sin(2*phase)
        roll = (1 if fast else 2.3)*beat
        dx = .022*beat
        yaw = 2.2*sway
        nod = -pitch*.84
        tail = 4
        for i, end in enumerate(PAWS):
            z, y, tip = stride(gait, t, i)
            legs[end] = (AT[end]+B((0, y, z+(.024 if i < 2 else -.023))), turn(tip))
    elif name in ('swim', 'swim_idle'):
        fast = name == 'swim'
        lift, pitch, yaw = .02*beat, 2.4, (3.5 if fast else 1.6)*beat
        tail = 8
        nod = 3.5
        for i, end in enumerate(PAWS):
            sign = 1 if i%2 == 0 else -1
            stroke = phase+(pi if i < 2 else 0)
            drive = sign*sin(stroke)*(.95 if fast else .093)
            pull = sign*cos(stroke)*(.95 if fast else .28)
            at = AT[end]+B((.055*sign, .47+.24*pull, .36*drive-.21))
            legs[end] = at, turn(-53+drive*32, sign*8)
    elif name == 'attack':
        wind, hit = pulse(f, 0, 7, 12), pulse(f, 7, 12, 23)
        lift, forward = .024*wind-.078*hit, -.046*wind+.162*hit
        pitch, nod = 1.8*wind-3.6*hit, 11*wind-14*hit
        gape = -26+34*pulse(f, 0, 9, 12)-15*pulse(f, 9, 12, 21)
        tail = 2*hit+4*wind
    elif name in ('torpor_in', 'torpor_idle', 'torpor_out', 'death'):
        down = {'death': ease(t*1.55), 'torpor_in': ease(t), 'torpor_idle': 1, 'torpor_out': ease(1-t)}[name]
        buckle = ease(down*2.5)
        roll = ease((down-.16)/.84)
        p.rot['pelvis'] = turn(-1.6*down, 0, 78*roll)
        p.rot['neck'] = turn(-10*down, 19*roll)
        p.rot['jaw'] = turn(9*down)
        breath = beat if name == 'torpor_idle' else 0
        p.rot['chest'] = turn(1.46*breath)
        p.rot['head'] = turn(1.3*breath, 7*roll)
        for i in range(6):
            p.rot[f'tail_{i+1}'] = turn(3.7*down/(i+1), (-8.2+.97*i)*roll)
        for i, end in enumerate(PAWS):
            front = i < 2
            lower = PARENT[end]
            collapse = buckle*(1 if i%2 == 0 else .68)
            p.rot[PARENT[lower]] = turn((-29 if front else 33)*collapse, 0, 11*roll)
            p.rot[lower] = turn((61 if front else -64)*collapse)
            p.rot[end] = turn((-48 if front else 16)*collapse)
        return p
    elif name in ('torpor_eat', 'flinch'):
        if name == 'torpor_eat':
            p.rot['jaw'] = turn(18*beat*beat)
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
        pitch, nod, look = -2*curl, (-29+4*sin(phase*3))*curl, 13*curl
        legs[PAWS[0]] = AT[PAWS[0]]+B((.07*curl, .17*curl, .25*curl)), turn(-34*curl)
    elif name == 'idle_look':
        look, nod = 36*beat*ease(t*5)*ease((1-t)*5), 9*(1-sway)/2
    elif name in ('call', 'startled'):
        alert = pulse(t, 0, .24, 1)
        nod, gape = 17*alert, -26+(35+4*sin(3*phase))*alert
        tail = 6*pulse(t, 0, .26, .52)
    else:
        p.rot['chest'] = turn(.85*beat)
        nod = 1.1*beat
        gape = -29+2.7*sin(phase*2)
    p.shift['pelvis'] = B((dx, lift, forward))
    p.rot['pelvis'] = turn(pitch, yaw, roll)
    p.rot['neck'] = turn(nod*.58, look*.27-yaw*.7)
    p.rot['head'] = turn(nod*.38, look*.19, -.72*roll)
    p.rot['jaw'] = turn(-gape*.80)
    for i in range(6):
        wave = sin(phase-i*.58)
        strength = 3 if name in GAITS else 5.6 if name == 'swim' else 1.35
        p.rot[f'tail_{i+1}'] = turn((.31*tail+.96*wave)/(i+1), strength*wave, .6*wave)
    for end, (ankle, foot) in legs.items():
        p.leg(end, ankle, foot)
    return p


def animate():
    arm = bpy.data.objects['tek_anky']
    body = bpy.data.objects['tek_anky_body']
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
