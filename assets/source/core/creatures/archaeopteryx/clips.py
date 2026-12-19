"""Fold the primaries for a dash, then drive both feet forward under a braking wingbeat."""
import json
from math import cos, pi, radians, sin, sqrt, tau
from pathlib import Path

import bpy
from mathutils import Quaternion

from rig import AT, B, PARENT

GAITS = json.loads(Path(__file__).with_name('gaits.json').read_text())
LOOPS = {'idle': 71, 'swim': 23, 'swim_idle': 45, 'fall': 17, 'carried': 36,
         **{k: v['frames'] for k, v in GAITS.items()}}
ONCE = {'idle_look': 56, 'idle_groom': 62, 'attack': 36, 'land': 14, 'turn': 17, 'call': 28,
        'startled': 18, 'flinch': 12, 'death': 38}


def ease(x):
    x = min(1, max(0, x))
    return x*x*(3-2*x)


def pulse(t, a, b, c):
    return ease((t-a)/(b-a)) * ease((c-t)/(c-b))


def turn(pitch=0, yaw=0, roll=0):
    return (Quaternion((0, 0, 1), radians(yaw)) @ Quaternion((0, 1, 0), radians(roll))
            @ Quaternion((1, 0, 0), radians(-pitch)))


def footpath(gait, t):
    duty = gait['duty']
    span = gait['stride']*duty
    if t <= duty:
        return 0, span*(.5-t/duty), 0
    p = (t-duty)/(1-duty)
    arc = sin(pi*p)
    return .136*arc, -.5*span*cos(pi*p)-.043*sin(tau*p), -47*arc*cos(pi*p)


def leg(rot, side, hip, goal, pitch):
    upper, lower, foot = 'leg_'+side, 'hock_'+side, 'toes_'+side
    a, b = AT[lower]-AT[upper], AT[foot]-AT[lower]
    reach = goal-hip
    axis = reach.normalized()
    length = min(reach.length, a.length+b.length-.001)
    along = (a.length_squared-b.length_squared+length**2)/(2*length)
    pole = B((.09 if side == 'l' else -.09, 0, -1))
    knee = axis*along + (pole-axis*pole.dot(axis)).normalized()*sqrt(max(0, a.length_squared-along**2))
    q = a.rotation_difference(knee)
    r = b.rotation_difference(axis*length-knee)
    rot[upper] = rot['pelvis'].inverted() @ q
    rot[lower] = q.inverted() @ r
    rot[foot] = r.inverted() @ turn(pitch)


def wing(rot, sizes, side, s, spread, beat, lag, shrug):
    parent = rot['pelvis'] @ rot['chest']
    closed = 1-spread
    for i, (name, yaw, rise, twist) in enumerate([
        ('arm', 66, -23, -48), ('elbow', 82, -11, -54), ('wrist', 96, -4, -52), ('tips', 99, -9, -51),
    ]):
        lift = rise*closed + beat + (i/3)*lag + shrug
        sweep = yaw*closed + spread*(9+2*i)
        tilt = twist*closed + (6-i*2)*spread
        q = turn(tilt, s*sweep, -s*lift)
        bone = name+'_'+side
        rot[bone] = parent.inverted() @ q
        parent = q
    sizes['arm_'+side] = 1-.24*closed


def pose(arm, name, f, t, frame):
    phi = t*tau
    beat = sin(phi)
    gait = GAITS.get(name)
    dive = name == 'attack'
    swim = name.startswith('swim')
    airborne = name in ('carried', 'fall')
    drop = ease((f-2)/24) if name == 'death' else 0
    shout = pulse(t, 0, .37, 1) if name in ('startled', 'call') else 0
    recoil = pulse(t, 0, .28, 1) if name == 'flinch' else 0
    preen = pulse(t, 0, .41, 1) if name == 'idle_groom' else 0
    glance = sin(phi)*ease(7*t)*ease(6*(1-t)) if name in ('idle_look', 'turn') else 0
    load = pulse(f, 0, 3, 5) if dive else 0
    landing = pulse(f, 22, 25, 34) if dive else pulse(f, 0, 4, 13) if name == 'land' else 0
    lift = ease((f-4)/4)*ease((24-f)/4) if dive else 0
    thrust = ease((f-9)/5)*ease((23-f)/4) if dive else 0
    reach = ease((f-8)/6)*ease((23-f)/4) if dive else 0
    dip = -.004+.004*beat
    lean = 2.3+1.4*beat
    bank = 0
    spread = .025+.013*beat+.3*shout+.52*drop
    stroke, lag = 0, 0
    focus = 10*beat
    if name == 'idle':
        focus = 19*pulse(f, 9, 13, 27)-21*pulse(f, 38, 43, 56)
    if gait:
        dip = .003-.027*cos(2*phi-.79)
        lean, bank = -4+2.4*cos(2*phi), 3.6*beat
        spread = (.21 if name == 'run' else .105)+.034*cos(2*phi)
    if dive:
        spread = ease((f-.6)/5)*ease((33-f)/10)
        stroke = (53*pulse(f, 0, 4, 7)-32*pulse(f, 4, 7, 11)+45*pulse(f, 7, 11, 16)
                  -23*pulse(f, 11, 16, 20)+51*pulse(f, 16, 21, 24)-4*pulse(f, 21, 26, 30))
        lag = 25*cos((f-2)*pi/4.5)*spread*ease((23-f)/3)
        lean += 17*lift-23*thrust
    if airborne:
        spread = .85+.1*beat
        stroke = 30*beat
        lag = -24*cos(phi)
    if swim:
        dip = .013*beat
        lean = 6
        spread = .22+.06*beat
    dip -= .092*load+.113*landing+.242*drop+.038*recoil
    lean += -10*load-6*landing+9*shout+5*drop
    shift = B((0, dip, .037*thrust))
    rot = {'pelvis': turn(lean, 0, bank+12*recoil+73*drop),
           'chest': turn(-4*thrust+4*shout, 2*beat, -2*beat),
           'neck': turn(2*beat+5*shout-12*load+9*recoil-12*drop, 22*glance+67*preen, -12*preen),
           'head': turn(-.64*lean-8*thrust+14*shout+7*recoil, focus+43*glance+76*preen, 7*glance),
           'jaw': turn(36-2*beat-33*shout-35*lift-8*preen)}
    sizes = {}
    for i in range(1, 5):
        rot[f'tail_{i}'] = turn(2.1*sin(phi-.68*i)-1.8*thrust-4*load-3*drop,
                                (3.8 if gait else 2.5)*sin(phi-.87*i)+6*glance+5*preen)
    for i, (s, side) in enumerate([(1, 'l'), (-1, 'r')]):
        wing(rot, sizes, side, s, spread, stroke, lag, .8*beat+s*4*preen)
        rise, z, pitch = 0, -.034, 0
        if gait:
            rise, z, pitch = footpath(gait, (t+i*.5) % 1)
        if swim or airborne:
            rise, z, pitch = .134+.04*beat*s, -.164+.097*cos(phi)*s, -26+20*beat*s
        if dive:
            rise = .08*lift+.014*reach
            z += -.108*lift+.478*reach
            pitch = -42*lift+26*reach
        if drop:
            rise, z, pitch = .02*drop, .18*drop, -6*drop
        hip = AT['pelvis']+shift + rot['pelvis'] @ (AT['leg_'+side]-AT['pelvis'])
        leg(rot, side, hip, B((s*(.077+.091*drop), .032+rise, z)), pitch)
    for bone, q in rot.items():
        pose_bone = arm.pose.bones[bone]
        pose_bone.rotation_quaternion = q
        if bone == 'pelvis':
            pose_bone.location = shift
        if bone in sizes:
            pose_bone.scale = (sizes[bone],)*3
        if frame is not None:
            pose_bone.keyframe_insert('rotation_quaternion', frame=frame)
            if bone == 'pelvis':
                pose_bone.keyframe_insert('location', frame=frame)
            if bone in sizes:
                pose_bone.keyframe_insert('scale', frame=frame)


def animate():
    arm = bpy.data.objects['archaeopteryx']
    arm.animation_data_create()
    for name, frames in {**LOOPS, **ONCE}.items():
        arm.animation_data.action = bpy.data.actions.new(name)
        arm.animation_data.action.use_fake_user = True
        loop = name in LOOPS
        for frame in range(frames+int(loop)):
            f = frame % frames
            pose(arm, name, f, f/(frames if loop else frames-1), frame)
        arm.animation_data.action = None
    bpy.context.scene.frame_set(0)


if __name__ == '__main__':
    animate()
